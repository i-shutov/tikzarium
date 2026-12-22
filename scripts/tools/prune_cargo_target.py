#!/usr/bin/env python3
"""Concurrency-safe garbage collector for persistent Cargo target directories.

Designed for Cargo 1.100+ unit-directory layout (`<profile>/build/<pkg>/<16-hex>/{fingerprint,out}`),
while also cleaning legacy `<profile>/deps/<crate_stem>-<16-hex>*` files if present.
Never deletes third-party dependency artifacts outside `--packages`.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

try:
    import fcntl
except ImportError:  # pragma: no cover - Windows fallback
    fcntl = None  # type: ignore[assignment]

HEX16_RE = re.compile(r"^[0-9a-f]{16}$")
LEGACY_DEP_RE = re.compile(r"^(lib)?(.+?)-([0-9a-f]{16})(\..+)?$")
LOCK_NAMES = (".cargo-build-lock", ".cargo-lock", ".cargo-artifact-lock")
DEFAULT_PACKAGES = (
    "tikzarium-studio-tauri",
    "tikzarium-core",
    "tikzarium-extensions",
    "tikzarium-cli",
    "tikzarium-app",
)
DEFAULT_PROFILES = ("debug", "release")


def _is_real_dir(path: Path) -> bool:
    return path.is_dir() and not path.is_symlink()


def _dir_size_bytes(path: Path) -> int:
    total = 0
    if not path.exists() and not path.is_symlink():
        return 0
    if path.is_file() or path.is_symlink():
        try:
            return path.lstat().st_size
        except OSError:
            return 0
    for root, _dirs, files in os.walk(path, followlinks=False):
        root_p = Path(root)
        for name in files:
            try:
                total += (root_p / name).lstat().st_size
            except OSError:
                continue
    return total


def _unit_freshness_mtime(unit_dir: Path) -> float:
    fp = unit_dir / "fingerprint"
    invoked = fp / "invoked.timestamp"
    mtimes: list[float] = []
    if invoked.is_file() and not invoked.is_symlink():
        try:
            mtimes.append(invoked.stat().st_mtime)
        except OSError:
            pass
    if _is_real_dir(fp):
        for entry in fp.iterdir():
            if entry.is_file() and not entry.is_symlink():
                try:
                    mtimes.append(entry.stat().st_mtime)
                except OSError:
                    continue
    if mtimes:
        return max(mtimes)
    try:
        return unit_dir.stat().st_mtime
    except OSError:
        return 0.0


def _norm_key_value(value: Any) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def _unit_group_key(unit_dir: Path) -> tuple[str, ...]:
    fp = unit_dir / "fingerprint"
    if not _is_real_dir(fp):
        return ("NO_FP", unit_dir.name)
    jsons = sorted(p for p in fp.glob("*.json") if p.is_file() and not p.is_symlink())
    if jsons:
        primary = jsons[0]
        try:
            data = json.loads(primary.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError, UnicodeDecodeError):
            return ("BAD_JSON", primary.name)
        if not isinstance(data, dict):
            return ("NON_DICT_JSON", primary.name)
        return (
            primary.name,
            _norm_key_value(data.get("target")),
            _norm_key_value(data.get("profile")),
            _norm_key_value(data.get("features")),
            _norm_key_value(data.get("compile_kind")),
        )
    non_json = tuple(sorted(p.name for p in fp.iterdir() if not p.is_symlink()))
    return ("NON_JSON", _norm_key_value(non_json))


def _collect_top_level_inodes(profile_dir: Path) -> set[int]:
    inodes: set[int] = set()
    if not _is_real_dir(profile_dir):
        return inodes
    for entry in profile_dir.iterdir():
        if not entry.is_file() or entry.is_symlink():
            continue
        if entry.suffix == ".d" or entry.name.startswith("."):
            continue
        try:
            st = entry.stat()
            if st.st_ino != 0 and os.access(entry, os.X_OK):
                inodes.add(st.st_ino)
        except OSError:
            continue
    return inodes


def _unit_shares_inode(unit_dir: Path, top_inodes: set[int]) -> bool:
    if not top_inodes:
        return False
    out_dir = unit_dir / "out"
    if not _is_real_dir(out_dir):
        return False
    for entry in out_dir.iterdir():
        if not entry.is_file() or entry.is_symlink():
            continue
        try:
            st_ino = entry.stat().st_ino
            if st_ino != 0 and st_ino in top_inodes:
                return True
        except OSError:
            continue
    return False


def _extract_dep_hashes_from_json(raw_text: str) -> set[str]:
    found: set[str] = set()
    try:
        data = json.loads(raw_text)
    except json.JSONDecodeError:
        return found
    if not isinstance(data, dict):
        return found
    deps = data.get("deps")
    if isinstance(deps, list):
        for item in deps:
            if (
                isinstance(item, list)
                and len(item) >= 4
                and isinstance(item[3], int)
                and not isinstance(item[3], bool)
                and item[3] >= 0
            ):
                found.add(f"{item[3]:016x}")
    return found


def _expand_cross_package_closure(
    all_units: dict[str, dict[str, Path]],
    kept_by_pkg: dict[str, set[str]],
) -> None:
    """Keep any `(pkg, hash)` unit referenced from any kept unit across all `--packages`."""
    if not all_units:
        return
    pkg_alt = "|".join(re.escape(p) for p in sorted(all_units, key=len, reverse=True))
    path_pattern = re.compile(rf"build[\\/]({pkg_alt})[\\/]([0-9a-f]{{16}})")
    hash_to_pkgs: dict[str, list[str]] = defaultdict(list)
    for pkg, units in all_units.items():
        for h in units:
            hash_to_pkgs[h].append(pkg)

    queue: list[tuple[str, str]] = [
        (pkg, h) for pkg, hs in kept_by_pkg.items() for h in hs
    ]
    while queue:
        cur_pkg, cur_h = queue.pop()
        fp = all_units[cur_pkg][cur_h] / "fingerprint"
        if not _is_real_dir(fp):
            continue
        ref_pairs: set[tuple[str, str]] = set()
        raw_hashes: set[str] = set()
        for entry in fp.iterdir():
            if not entry.is_file() or entry.is_symlink():
                continue
            try:
                raw = entry.read_bytes()
            except OSError:
                continue
            text = raw.decode("latin1")
            for m_pkg, m_h in path_pattern.findall(text):
                ref_pairs.add((m_pkg, m_h))
            if entry.suffix == ".json":
                raw_hashes.update(_extract_dep_hashes_from_json(text))
        for rh in raw_hashes:
            for m_pkg in hash_to_pkgs.get(rh, ()):
                ref_pairs.add((m_pkg, rh))
        for r_pkg, r_h in ref_pairs:
            if r_pkg in all_units and r_h in all_units[r_pkg] and r_h not in kept_by_pkg[r_pkg]:
                kept_by_pkg[r_pkg].add(r_h)
                queue.append((r_pkg, r_h))


def _prune_build_dirs(
    profile_dir: Path,
    packages: tuple[str, ...],
    keep: int,
    top_inodes: set[int],
    dry_run: bool,
) -> tuple[int, int, int]:
    """Return (kept_count, deleted_count, freed_bytes) across all `--packages`."""
    build_dir = profile_dir / "build"
    if not _is_real_dir(build_dir):
        return 0, 0, 0

    all_units: dict[str, dict[str, Path]] = {}
    kept_by_pkg: dict[str, set[str]] = {}

    for pkg in packages:
        pkg_dir = build_dir / pkg
        if not _is_real_dir(pkg_dir):
            continue
        unit_dirs: dict[str, Path] = {}
        for entry in pkg_dir.iterdir():
            if _is_real_dir(entry) and HEX16_RE.match(entry.name):
                unit_dirs[entry.name] = entry
        if not unit_dirs:
            continue
        all_units[pkg] = unit_dirs

        groups: dict[tuple[str, ...], list[tuple[float, str]]] = defaultdict(list)
        for h, path in unit_dirs.items():
            groups[_unit_group_key(path)].append((_unit_freshness_mtime(path), h))

        kept: set[str] = set()
        for items in groups.values():
            items.sort(key=lambda pair: (pair[0], pair[1]), reverse=True)
            for _mtime, h in items[:keep]:
                kept.add(h)
        for h, path in unit_dirs.items():
            if h not in kept and _unit_shares_inode(path, top_inodes):
                kept.add(h)
        kept_by_pkg[pkg] = kept

    _expand_cross_package_closure(all_units, kept_by_pkg)

    kept_total = 0
    deleted = 0
    freed = 0
    for pkg, unit_dirs in all_units.items():
        kept = kept_by_pkg[pkg]
        kept_total += len(kept)
        for h, path in sorted(unit_dirs.items()):
            if h in kept:
                continue
            freed += _dir_size_bytes(path)
            deleted += 1
            if not dry_run:
                shutil.rmtree(path)
    return kept_total, deleted, freed


def _prune_legacy_deps(
    profile_dir: Path,
    packages: tuple[str, ...],
    keep: int,
    top_inodes: set[int],
    dry_run: bool,
) -> tuple[int, int]:
    deps_dir = profile_dir / "deps"
    if not _is_real_dir(deps_dir):
        return 0, 0
    stems = {pkg.replace("-", "_") for pkg in packages}
    stems.update(packages)
    stems.update(f"{s}_lib" for s in list(stems))

    grouped: dict[tuple[str, str, str], dict[str, list[Path]]] = defaultdict(lambda: defaultdict(list))
    for entry in deps_dir.iterdir():
        if not entry.is_file() or entry.is_symlink():
            continue
        m = LEGACY_DEP_RE.match(entry.name)
        if not m:
            continue
        lib_prefix, stem, h, ext = m.group(1) or "", m.group(2), m.group(3), m.group(4) or ""
        if stem in stems:
            grouped[(lib_prefix, stem, ext)][h].append(entry)

    deleted = 0
    freed = 0
    for hashes in grouped.values():
        ranked: list[tuple[float, str, list[Path]]] = []
        linked: set[str] = set()
        for h, files in hashes.items():
            mtime = 0.0
            for f in files:
                try:
                    st = f.stat()
                    mtime = max(mtime, st.st_mtime)
                    if st.st_ino != 0 and st.st_ino in top_inodes:
                        linked.add(h)
                except OSError:
                    continue
            ranked.append((mtime, h, files))
        ranked.sort(key=lambda t: (t[0], t[1]), reverse=True)
        keep_set = {h for _m, h, _f in ranked[:keep]} | linked
        for _m, h, files in ranked:
            if h in keep_set:
                continue
            for f in files:
                try:
                    freed += f.lstat().st_size
                except OSError:
                    pass
                deleted += 1
                if not dry_run:
                    f.unlink(missing_ok=True)
    return deleted, freed


def _prune_incremental(
    profile_dir: Path,
    purge: bool,
    keep_incremental: int,
    dry_run: bool,
) -> tuple[int, int]:
    inc_dir = profile_dir / "incremental"
    if not _is_real_dir(inc_dir):
        return 0, 0
    entries = [p for p in inc_dir.iterdir() if _is_real_dir(p)]
    if not entries:
        return 0, 0

    to_delete: list[Path] = []
    if purge:
        to_delete = sorted(entries)
    else:
        by_prefix: dict[str, list[tuple[float, Path]]] = defaultdict(list)
        for entry in entries:
            prefix = entry.name.rsplit("-", 1)[0] if "-" in entry.name else entry.name
            try:
                mtime = entry.stat().st_mtime
            except OSError:
                mtime = 0.0
            by_prefix[prefix].append((mtime, entry))
        for items in by_prefix.values():
            items.sort(key=lambda pair: (pair[0], pair[1].name), reverse=True)
            to_delete.extend(p for _m, p in items[keep_incremental:])

    deleted = 0
    freed = 0
    for path in to_delete:
        freed += _dir_size_bytes(path)
        deleted += 1
        if not dry_run:
            shutil.rmtree(path)
    return deleted, freed


def _acquire_profile_locks(profile_dir: Path) -> list[Any] | None:
    """Acquire non-blocking exclusive flock on Cargo lockfiles; return None if busy."""
    assert fcntl is not None
    handles: list[Any] = []
    try:
        for name in LOCK_NAMES:
            lock_path = profile_dir / name
            if name == ".cargo-artifact-lock" and not lock_path.exists():
                continue
            if lock_path.is_symlink():
                return None
            handle = open(lock_path, "a+")
            try:
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                handle.close()
                for h in reversed(handles):
                    try:
                        fcntl.flock(h.fileno(), fcntl.LOCK_UN)
                    except OSError:
                        pass
                    h.close()
                return None
            handles.append(handle)
        return handles
    except OSError:
        for h in reversed(handles):
            try:
                fcntl.flock(h.fileno(), fcntl.LOCK_UN)
            except OSError:
                pass
            h.close()
        return None


def _release_profile_locks(handles: list[Any]) -> None:
    if fcntl is None:
        return
    for h in reversed(handles):
        try:
            fcntl.flock(h.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass
        h.close()


def _prune_profile(
    profile_dir: Path,
    packages: tuple[str, ...],
    keep: int,
    purge_incremental: bool,
    keep_incremental: int,
    dry_run: bool,
    allow_unlocked: bool,
) -> dict[str, Any]:
    if not profile_dir.exists() and not profile_dir.is_symlink():
        return {
            "profile": profile_dir.name,
            "status": "absent",
            "kept_unit_dirs": 0,
            "deleted_unit_dirs": 0,
            "deleted_legacy_files": 0,
            "deleted_incremental_dirs": 0,
            "freed_bytes": 0,
        }
    if not _is_real_dir(profile_dir):
        return {
            "profile": profile_dir.name,
            "status": "skipped_symlink",
            "kept_unit_dirs": 0,
            "deleted_unit_dirs": 0,
            "deleted_legacy_files": 0,
            "deleted_incremental_dirs": 0,
            "freed_bytes": 0,
        }

    lock_handles: list[Any] = []
    try:
        if not dry_run:
            if fcntl is None:
                if not allow_unlocked:
                    return {
                        "profile": profile_dir.name,
                        "status": "skipped_unlocked",
                        "kept_unit_dirs": 0,
                        "deleted_unit_dirs": 0,
                        "deleted_legacy_files": 0,
                        "deleted_incremental_dirs": 0,
                        "freed_bytes": 0,
                    }
            else:
                acquired = _acquire_profile_locks(profile_dir)
                if acquired is None:
                    return {
                        "profile": profile_dir.name,
                        "status": "skipped_locked",
                        "kept_unit_dirs": 0,
                        "deleted_unit_dirs": 0,
                        "deleted_legacy_files": 0,
                        "deleted_incremental_dirs": 0,
                        "freed_bytes": 0,
                    }
                lock_handles = acquired

        top_inodes = _collect_top_level_inodes(profile_dir)
        kept_units, deleted_units, freed_bytes = _prune_build_dirs(
            profile_dir, packages, keep, top_inodes, dry_run
        )
        del_legacy, freed_legacy = _prune_legacy_deps(
            profile_dir, packages, keep, top_inodes, dry_run
        )
        freed_bytes += freed_legacy

        del_inc, freed_inc = _prune_incremental(
            profile_dir, purge_incremental, keep_incremental, dry_run
        )
        freed_bytes += freed_inc

        return {
            "profile": profile_dir.name,
            "status": "ok",
            "kept_unit_dirs": kept_units,
            "deleted_unit_dirs": deleted_units,
            "deleted_legacy_files": del_legacy,
            "deleted_incremental_dirs": del_inc,
            "freed_bytes": freed_bytes,
        }
    finally:
        _release_profile_locks(lock_handles)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--target-dir",
        default=os.environ.get("CARGO_TARGET_DIR", ""),
        help="Path to persistent CARGO_TARGET_DIR (defaults to $CARGO_TARGET_DIR).",
    )
    parser.add_argument(
        "--packages",
        default=",".join(DEFAULT_PACKAGES),
        help="Comma-separated workspace package names to prune.",
    )
    parser.add_argument(
        "--profiles",
        default=",".join(DEFAULT_PROFILES),
        help="Comma-separated profiles to inspect (default: debug,release).",
    )
    parser.add_argument(
        "--keep",
        type=int,
        default=2,
        help="How many newest hash dirs to keep per fingerprint group (default: 2).",
    )
    parser.add_argument(
        "--keep-incremental",
        type=int,
        default=1,
        help="Newest incremental dirs to keep per crate prefix when not purging (default: 1).",
    )
    parser.add_argument(
        "--purge-incremental",
        action="store_true",
        help="Delete all directories under <profile>/incremental/.",
    )
    parser.add_argument(
        "--allow-unlocked",
        action="store_true",
        help="Allow destructive pruning when OS flock locking is unavailable (e.g., Windows).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Report what would be deleted without removing files.",
    )
    args = parser.parse_args(argv)

    if not args.target_dir:
        parser.error("--target-dir is required (or set CARGO_TARGET_DIR).")
    if args.keep < 1:
        parser.error("--keep must be >= 1.")
    if args.keep_incremental < 0:
        parser.error("--keep-incremental must be >= 0.")

    target_dir = Path(args.target_dir)
    if not _is_real_dir(target_dir):
        status = "skipped_symlink" if target_dir.is_symlink() else "absent"
        print(json.dumps({"status": status, "target_dir": str(target_dir), "freed_bytes": 0, "freed_mib": 0.0}))
        return 0

    packages = tuple(p.strip() for p in args.packages.split(",") if p.strip())
    profiles = tuple(p.strip() for p in args.profiles.split(",") if p.strip())

    results = [
        _prune_profile(
            target_dir / profile,
            packages=packages,
            keep=args.keep,
            purge_incremental=args.purge_incremental,
            keep_incremental=args.keep_incremental,
            dry_run=args.dry_run,
            allow_unlocked=args.allow_unlocked,
        )
        for profile in profiles
    ]

    kept_total = sum(r["kept_unit_dirs"] for r in results)
    deleted_units = sum(r["deleted_unit_dirs"] for r in results)
    deleted_inc = sum(r["deleted_incremental_dirs"] for r in results)
    deleted_legacy = sum(r["deleted_legacy_files"] for r in results)
    freed_bytes = sum(r["freed_bytes"] for r in results)
    statuses = {r["status"] for r in results}
    if "skipped_unlocked" in statuses:
        overall = "partial_unlocked" if (deleted_units or deleted_inc or deleted_legacy) else "skipped_unlocked"
    elif "skipped_locked" in statuses:
        overall = "partial_locked" if (deleted_units or deleted_inc or deleted_legacy) else "skipped_locked"
    elif "skipped_symlink" in statuses:
        overall = "partial_symlink" if (deleted_units or deleted_inc or deleted_legacy) else "skipped_symlink"
    else:
        overall = "ok"

    summary = {
        "status": overall,
        "dry_run": args.dry_run,
        "target_dir": str(target_dir),
        "kept_unit_dirs": kept_total,
        "deleted_unit_dirs": deleted_units,
        "deleted_legacy_files": deleted_legacy,
        "deleted_incremental_dirs": deleted_inc,
        "freed_bytes": freed_bytes,
        "freed_mib": round(freed_bytes / (1024 * 1024), 2),
        "profiles": results,
    }
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
