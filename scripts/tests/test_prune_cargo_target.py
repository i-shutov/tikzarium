#!/usr/bin/env python3
"""Unit tests for scripts/tools/prune_cargo_target.py."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

try:
    import fcntl
except ImportError:
    fcntl = None  # type: ignore[assignment]

SCRIPT = Path(__file__).resolve().parents[1] / "tools" / "prune_cargo_target.py"


def _make_unit(
    pkg_dir: Path,
    h: str,
    mtime: float,
    json_name: str | None,
    payload: dict | list | None = None,
    dep_bytes: bytes | None = None,
    out_files: dict[str, bytes] | None = None,
) -> Path:
    unit = pkg_dir / h
    fp = unit / "fingerprint"
    out = unit / "out"
    fp.mkdir(parents=True, exist_ok=True)
    out.mkdir(parents=True, exist_ok=True)
    invoked = fp / "invoked.timestamp"
    invoked.write_text("ts", encoding="utf-8")
    os.utime(invoked, (mtime, mtime))
    if json_name is not None and payload is not None:
        jf = fp / json_name
        jf.write_text(json.dumps(payload), encoding="utf-8")
        os.utime(jf, (mtime, mtime))
    if dep_bytes is not None:
        df = fp / "dep-lib-tikzarium_studio_tauri_lib"
        df.write_bytes(dep_bytes)
        os.utime(df, (mtime, mtime))
    for name, content in (out_files or {"artifact.rlib": b"x" * 1024}).items():
        of = out / name
        of.write_bytes(content)
        os.utime(of, (mtime, mtime))
    os.utime(unit, (mtime, mtime))
    return unit


class PruneCargoTargetTests(unittest.TestCase):
    def _run(self, *args: str) -> dict:
        extra = ["--allow-unlocked"] if fcntl is None and "--dry-run" not in args else []
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), *args, *extra],
            check=True,
            text=True,
            capture_output=True,
        )
        return json.loads(proc.stdout)

    def test_keeps_top_n_per_group_and_preserves_third_party(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            target = Path(td)
            pkg = target / "debug" / "build" / "tikzarium-studio-tauri"
            third = target / "debug" / "build" / "tauri"

            base_payload = {"target": 1, "profile": 2, "features": "[]", "compile_kind": 0}
            _make_unit(pkg, "1111111111111111", 100.0, "lib-app.json", base_payload)
            _make_unit(pkg, "2222222222222222", 200.0, "lib-app.json", base_payload)
            _make_unit(pkg, "3333333333333333", 300.0, "lib-app.json", base_payload)
            _make_unit(
                pkg,
                "4444444444444444",
                150.0,
                "bin-app.json",
                {"target": 9, "profile": 2, "features": "[]", "compile_kind": 0},
            )
            _make_unit(third, "aaaaaaaaaaaaaaaa", 10.0, "lib-tauri.json", base_payload)

            summary = self._run("--target-dir", str(target), "--keep", "2")
            self.assertEqual(summary["status"], "ok")
            self.assertEqual(summary["deleted_unit_dirs"], 1)
            self.assertFalse((pkg / "1111111111111111").exists())
            self.assertTrue((pkg / "2222222222222222").exists())
            self.assertTrue((pkg / "3333333333333333").exists())
            self.assertTrue((pkg / "4444444444444444").exists())
            self.assertTrue((third / "aaaaaaaaaaaaaaaa").exists())

    def test_preserves_transitive_cross_package_and_windows_paths(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            target = Path(td)
            app_pkg = target / "debug" / "build" / "tikzarium-studio-tauri"
            core_pkg = target / "debug" / "build" / "tikzarium-core"

            old_core_id = 0x0123456789ABCDEF
            _make_unit(
                core_pkg,
                f"{old_core_id:016x}",
                10.0,
                "lib-tikzarium_core.json",
                {"target": 1, "profile": 2, "features": "[]", "compile_kind": 0},
            )
            _make_unit(
                core_pkg,
                "aaaaaaaaaaaaaaaa",
                900.0,
                "lib-tikzarium_core.json",
                {"target": 1, "profile": 2, "features": "[]", "compile_kind": 0},
            )
            _make_unit(
                app_pkg,
                "9c36e8287baff9c4",
                20.0,
                "run-build-script-build-script-build.json",
                {"target": 0, "profile": 0, "features": "", "compile_kind": 0},
            )
            _make_unit(
                app_pkg,
                "bbbbbbbbbbbbbbbb",
                500.0,
                "run-build-script-build-script-build.json",
                {"target": 0, "profile": 0, "features": "", "compile_kind": 0},
            )
            _make_unit(
                app_pkg,
                "cccccccccccccccc",
                600.0,
                "run-build-script-build-script-build.json",
                {"target": 0, "profile": 0, "features": "", "compile_kind": 0},
            )
            # Keep Windows backslash path reference and cross-package deps ID
            _make_unit(
                app_pkg,
                "dddddddddddddddd",
                700.0,
                "lib-app.json",
                {
                    "target": 1,
                    "profile": 2,
                    "features": "[]",
                    "compile_kind": 0,
                    "deps": [[1, "tikzarium_core", False, old_core_id], [2, "flag", False, True]],
                },
                dep_bytes=br"src\lib.rs debug\build\tikzarium-studio-tauri\9c36e8287baff9c4\out\tauri-codegen-assets\a.js",
            )

            self._run("--target-dir", str(target), "--keep", "1")
            self.assertTrue((app_pkg / "dddddddddddddddd").exists())
            self.assertTrue((app_pkg / "9c36e8287baff9c4").exists())
            self.assertTrue((app_pkg / "cccccccccccccccc").exists())
            self.assertTrue((core_pkg / f"{old_core_id:016x}").exists())
            self.assertTrue((core_pkg / "aaaaaaaaaaaaaaaa").exists())
            self.assertFalse((app_pkg / "bbbbbbbbbbbbbbbb").exists())

    def test_preserves_hardlinked_executable_unit(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            target = Path(td)
            profile = target / "debug"
            pkg = profile / "build" / "tikzarium-studio-tauri"
            old_unit = _make_unit(
                pkg,
                "0000000000000001",
                10.0,
                "bin-app.json",
                {"target": 1, "profile": 2, "features": "[]", "compile_kind": 0},
                out_files={"tikzarium-studio-tauri": b"ELF" * 200},
            )
            _make_unit(
                pkg,
                "0000000000000002",
                900.0,
                "bin-app.json",
                {"target": 1, "profile": 2, "features": "[]", "compile_kind": 0},
                out_files={"tikzarium-studio-tauri": b"ELF2" * 200},
            )
            top_bin = profile / "tikzarium-studio-tauri"
            os.link(old_unit / "out" / "tikzarium-studio-tauri", top_bin)
            if os.name == "posix":
                os.chmod(top_bin, 0o755)

            self._run("--target-dir", str(target), "--keep", "1")
            self.assertTrue(old_unit.exists())
            self.assertTrue((pkg / "0000000000000002").exists())

    def test_handles_non_dict_and_unhashable_json_gracefully(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            target = Path(td)
            pkg = target / "debug" / "build" / "tikzarium-core"
            _make_unit(pkg, "1111111111111111", 10.0, "lib-a.json", ["not", "a", "dict"])
            _make_unit(
                pkg,
                "2222222222222222",
                20.0,
                "lib-b.json",
                {"target": {"nested": [1, 2]}, "profile": 1, "features": ["x"], "compile_kind": 0},
            )
            summary = self._run("--target-dir", str(target), "--keep", "1")
            self.assertEqual(summary["status"], "ok")
            self.assertEqual(summary["kept_unit_dirs"], 2)

    def test_legacy_deps_grouped_by_artifact_kind(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            target = Path(td)
            deps = target / "debug" / "deps"
            deps.mkdir(parents=True)
            files = [
                ("libtikzarium_core-1111111111111111.rlib", 10.0),
                ("libtikzarium_core-2222222222222222.rlib", 20.0),
                ("tikzarium_core-3333333333333333.bin", 30.0),
                ("tikzarium_core-4444444444444444.rmeta", 40.0),
            ]
            for name, mtime in files:
                p = deps / name
                p.write_bytes(b"z" * 128)
                os.utime(p, (mtime, mtime))

            summary = self._run("--target-dir", str(target), "--keep", "1")
            self.assertEqual(summary["deleted_legacy_files"], 1)
            self.assertFalse((deps / "libtikzarium_core-1111111111111111.rlib").exists())
            self.assertTrue((deps / "libtikzarium_core-2222222222222222.rlib").exists())
            self.assertTrue((deps / "tikzarium_core-3333333333333333.bin").exists())
            self.assertTrue((deps / "tikzarium_core-4444444444444444.rmeta").exists())

    def test_keep_incremental_purge_and_dry_run(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            target = Path(td)
            inc1 = target / "debug" / "incremental" / "tikzarium_core-abc"
            inc2 = target / "debug" / "incremental" / "tikzarium_core-def"
            inc1.mkdir(parents=True)
            inc2.mkdir(parents=True)
            (inc1 / "blob").write_bytes(b"a" * 512)
            (inc2 / "blob").write_bytes(b"b" * 512)
            os.utime(inc1, (10.0, 10.0))
            os.utime(inc2, (20.0, 20.0))

            # Non-purge keeps newest per prefix
            keep_one = self._run("--target-dir", str(target), "--keep-incremental", "1")
            self.assertEqual(keep_one["deleted_incremental_dirs"], 1)
            self.assertFalse(inc1.exists())
            self.assertTrue(inc2.exists())

            # Dry-run purge reports without deleting
            dry = self._run("--target-dir", str(target), "--purge-incremental", "--dry-run")
            self.assertTrue(dry["dry_run"])
            self.assertEqual(dry["deleted_incremental_dirs"], 1)
            self.assertEqual(dry["freed_bytes"], 512)
            self.assertTrue(inc2.exists())

            real = self._run("--target-dir", str(target), "--purge-incremental")
            self.assertEqual(real["deleted_incremental_dirs"], 1)
            self.assertFalse(inc2.exists())

    @unittest.skipUnless(fcntl is not None, "POSIX flock required")
    def test_skips_when_cargo_build_lock_held(self) -> None:
        assert fcntl is not None
        with tempfile.TemporaryDirectory() as td:
            target = Path(td)
            pkg = target / "debug" / "build" / "tikzarium-core"
            _make_unit(pkg, "1111111111111111", 10.0, "lib-core.json", {"target": 1})
            _make_unit(pkg, "2222222222222222", 20.0, "lib-core.json", {"target": 1})
            lock_file = target / "debug" / ".cargo-build-lock"
            with open(lock_file, "a+") as fh:
                fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                try:
                    summary = self._run("--target-dir", str(target), "--keep", "1")
                finally:
                    fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
            self.assertEqual(summary["status"], "skipped_locked")
            self.assertEqual(summary["deleted_unit_dirs"], 0)
            self.assertTrue((pkg / "1111111111111111").exists())

    @unittest.skipUnless(fcntl is not None, "POSIX symlink semantics")
    def test_refuses_symlinked_build_dir(self) -> None:
        with tempfile.TemporaryDirectory() as td, tempfile.TemporaryDirectory() as ext:
            target = Path(td)
            profile = target / "debug"
            profile.mkdir(parents=True)
            ext_pkg = Path(ext) / "tikzarium-core"
            _make_unit(ext_pkg, "1111111111111111", 10.0, "lib-core.json", {"target": 1})
            _make_unit(ext_pkg, "2222222222222222", 20.0, "lib-core.json", {"target": 1})
            os.symlink(ext, profile / "build")

            summary = self._run("--target-dir", str(target), "--keep", "1")
            self.assertEqual(summary["deleted_unit_dirs"], 0)
            self.assertTrue((ext_pkg / "1111111111111111").exists())


if __name__ == "__main__":
    unittest.main()
