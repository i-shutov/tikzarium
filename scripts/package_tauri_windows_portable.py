#!/usr/bin/env python3
"""Offline provenance-locked Windows x64 portable packaging & audit for TikZarium Studio (Tauri v2).

Packages already-built native Windows x64 binaries (tikzarium-studio-tauri.exe and
tikzarium-cli.exe) into a deterministic portable ZIP and performs fail-closed audits.
Never downloads/installs TeX, modifies system settings, signs executables, or claims
physical Windows 10 GUI acceptance.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import struct
import subprocess
import sys
import tempfile
import tomllib
import zipfile

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from package_n5_preview import WIN, check_binary, fixture  # noqa: E402

ROOT = "Tikzarium-Studio-Tauri/"
PLATFORM = "windows-x86_64"
REPO_ROOT = Path(_SCRIPTS_DIR).parent
STUDIO_ROOT = Path("apps/tikzarium-studio-tauri")
SOURCE_SHA_RE = re.compile(r"[0-9a-f]{40}\Z")
MEMBERS = frozenset({
    "tikzarium-studio-tauri.exe",
    "tikzarium-cli.exe",
    "qa/figure-crlf.tex",
    "README_RU.md",
    "PROVENANCE.json",
    "MANIFEST.sha256",
})


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def validate_source_sha(source_sha: str) -> None:
    if SOURCE_SHA_RE.fullmatch(source_sha) is None:
        raise ValueError(f"Invalid exact 40-char lowercase hex source SHA: {source_sha!r}")


def validate_version(version: str) -> None:
    if not isinstance(version, str) or not version or any(ch in version for ch in ("\r", "\n", "\x00")):
        raise ValueError(f"Invalid version string: {version!r}")


def checkout_version(expected: str | None = None, *, repo_root: Path = REPO_ROOT) -> str:
    manifests = {
        Path("Cargo.toml"): (("workspace", "package", "version"),),
        STUDIO_ROOT / "src-tauri/Cargo.toml": (("package", "version"),),
        STUDIO_ROOT / "src-tauri/tauri.conf.json": (("version",),),
        STUDIO_ROOT / "package.json": (("version",),),
        STUDIO_ROOT / "package-lock.json": (("version",), ("packages", "", "version")),
    }
    versions = {}
    for path, fields in manifests.items():
        with (repo_root / path).open("rb") as source:
            manifest = tomllib.load(source) if path.suffix == ".toml" else json.load(source)
        for field in fields:
            locator = f"{path.as_posix()} {field!r}"
            value = manifest
            try:
                for key in field:
                    value = value[key]
            except (KeyError, TypeError) as exc:
                raise ValueError(f"Missing version field in {locator}") from exc
            validate_version(value)
            versions[locator] = value

    canonical = next(iter(versions.values()))
    for locator, value in versions.items():
        if value != canonical:
            raise ValueError(f"{locator} version {value!r} differs from workspace version {canonical!r}")
    if expected is not None and expected != canonical:
        raise ValueError(f"Requested version {expected!r} differs from workspace version {canonical!r}")
    return canonical


def check_pe64_binaries(app_bytes: bytes, cli_bytes: bytes) -> None:
    check_binary(app_bytes, WIN, role="app")
    check_binary(cli_bytes, WIN, role="cli")


def build_readme(source_sha: str, version: str) -> bytes:
    text = f"""# TikZarium Studio (Tauri v2) — Windows 10 x64 portable QA candidate

Версия: {version}
Источник (полный Git SHA): {source_sha}
Политика WebView2: webviewInstallMode: skip (Runtime не скачивается и не устанавливается скрыто).
Статус: неподписанный portable ZIP-кандидат. Физическая приёмка на Windows 10 Pro x64
(W3 интерактивный WebView2 / IME / 96-120-192 DPI и W4 deploy/rollback) НЕ выполнена (NOT_RUN).

## Требования к системе и среде

- Целевая ОС: Windows 10 Pro x64 (22H2, build 19045+) с установленным Evergreen WebView2 Runtime.
- Для компиляции PDF требуется самостоятельно установленный пользователем внешний MiKTeX (XeLaTeX / LuaLaTeX).
  TeX-пакеты, шрифты и Poppler НЕ включены в архив, НЕ доустанавливаются и НЕ изменяют глобальные настройки.
  Сборка запускается только с `--disable-installer` и без `-shell-escape` на доверенных документах.
- Скрытая установка драйверов, модификация реестра, UAC или системного PATH запрещены.
- Это portable-каталог, не MSI/Setup.exe и не подписанный инсталлятор.

## Порядок проверки

1. Проверьте целостность всех файлов по `MANIFEST.sha256` и сверьте `PROVENANCE.json` с SHA `{source_sha}`.
2. Распакуйте каталог `Tikzarium-Studio-Tauri` в отдельную пользовательскую папку (поддерживаются пути с пробелами и кириллицей).
3. Выполните preflight и аудит через `scripts/workstation/windows10/Invoke-TikZarium-Tauri-M4-Gate.ps1`.
4. Проверьте работу CLI: `.\\tikzarium-cli.exe doctor`.
5. Запустите `.\\tikzarium-studio-tauri.exe` в активной пользовательской сессии Windows 10 и выполните полный маршрут W3/W4.
"""
    return text.encode("utf-8")


def build_provenance(source_sha: str, version: str, app_bytes: bytes, cli_bytes: bytes) -> bytes:
    provenance = {
        "schema_version": 1,
        "source_sha": source_sha,
        "version": version,
        "platform": PLATFORM,
        "app_sha256": sha256(app_bytes),
        "cli_sha256": sha256(cli_bytes),
        "webview_install_mode": "skip",
        "tex_or_fonts_bundled": False,
        "packaging": "local_offline_pe64_and_hash_verified",
        "physical_windows10": "NOT_RUN",
        "w3_interactive_ime_dpi": "NOT_RUN",
    }
    return (json.dumps(provenance, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")


def make_bundle(app_bytes: bytes, cli_bytes: bytes, source_sha: str, version: str) -> dict[str, tuple[bytes, int]]:
    validate_source_sha(source_sha)
    validate_version(version)
    check_pe64_binaries(app_bytes, cli_bytes)

    entries: dict[str, tuple[bytes, int]] = {
        ROOT + "tikzarium-studio-tauri.exe": (app_bytes, 0o644),
        ROOT + "tikzarium-cli.exe": (cli_bytes, 0o644),
        ROOT + "qa/figure-crlf.tex": (fixture(), 0o644),
        ROOT + "README_RU.md": (build_readme(source_sha, version), 0o644),
        ROOT + "PROVENANCE.json": (build_provenance(source_sha, version, app_bytes, cli_bytes), 0o644),
    }
    manifest_lines = [
        f"{sha256(data)}  {name.removeprefix(ROOT)}"
        for name, (data, _) in sorted(entries.items())
    ]
    entries[ROOT + "MANIFEST.sha256"] = (("\n".join(manifest_lines) + "\n").encode("utf-8"), 0o644)
    return entries


def write_zip(out_zip: Path, files: dict[str, tuple[bytes, int]]) -> None:
    if out_zip.suffix.lower() != ".zip":
        raise ValueError(f"Output portable package must be a .zip file: {out_zip}")
    out_zip.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=8) as zf:
        for name, (data, mode) in sorted(files.items()):
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | mode) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=8)


def package_bundle(app: Path, cli: Path, source_sha: str, out_zip: Path, version: str | None = None) -> dict:
    version = checkout_version(version)
    app_bytes = app.read_bytes()
    cli_bytes = cli.read_bytes()
    files = make_bundle(app_bytes, cli_bytes, source_sha, version)
    write_zip(out_zip, files)
    archive_bytes = out_zip.read_bytes()
    return {
        "status": "PACKAGED_ONLY_NOT_VERIFIED_PHYSICAL_WIN10",
        "source_sha": source_sha,
        "version": version,
        "platform": PLATFORM,
        "out_zip": str(out_zip),
        "archive_sha256": sha256(archive_bytes),
        "app_sha256": sha256(app_bytes),
        "cli_sha256": sha256(cli_bytes),
        "manifest_sha256": sha256(files[ROOT + "MANIFEST.sha256"][0]),
        "members": len(files),
    }


def audit_bundle(
    archive: Path,
    app: Path,
    cli: Path,
    source_sha: str,
    version: str | None = None,
    run_extracted_cli: bool = False,
) -> dict:
    validate_source_sha(source_sha)
    version = checkout_version(version)
    native_app = app.read_bytes()
    native_cli = cli.read_bytes()
    check_pe64_binaries(native_app, native_cli)

    try:
        with zipfile.ZipFile(archive, "r") as zf:
            names = zf.namelist()
            expected = {ROOT + item for item in MEMBERS}
            if len(names) != len(expected) or set(names) != expected:
                raise ValueError("Unexpected, duplicated, or missing ZIP entries")
            if zf.testzip() is not None:
                raise ValueError("Corrupt ZIP CRC")
            items = {name.removeprefix(ROOT): zf.read(name) for name in names}
    except zipfile.BadZipFile as exc:
        raise ValueError(f"Corrupt ZIP archive or CRC: {exc}") from exc

    check_pe64_binaries(items["tikzarium-studio-tauri.exe"], items["tikzarium-cli.exe"])
    if items["tikzarium-studio-tauri.exe"] != native_app or items["tikzarium-cli.exe"] != native_cli:
        raise ValueError("Archive binary differs from separately built native release PE bytes")
    if items["qa/figure-crlf.tex"] != fixture():
        raise ValueError("CRLF opaque fixture mismatch")

    readme_bytes = items["README_RU.md"]
    try:
        readme_text = readme_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError("README_RU.md is not valid UTF-8") from exc
    readme_lines = readme_text.splitlines()
    if (f"Источник (полный Git SHA): {source_sha}" not in readme_lines
            or f"Версия: {version}" not in readme_lines
            or "webviewInstallMode: skip" not in readme_text):
        raise ValueError("README_RU.md missing required source_sha, version, or webviewInstallMode: skip policy")

    expected_manifest = "".join(
        f"{sha256(data)}  {name}\n"
        for name, data in sorted(items.items())
        if name != "MANIFEST.sha256"
    ).encode("utf-8")
    if items["MANIFEST.sha256"] != expected_manifest:
        raise ValueError("MANIFEST.sha256 does not match archive member hashes")

    try:
        provenance = json.loads(items["PROVENANCE.json"].decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("PROVENANCE.json is not valid UTF-8 JSON") from exc
    if not isinstance(provenance, dict):
        raise ValueError("PROVENANCE.json must be a JSON object")

    expected_provenance = {
        "source_sha": source_sha,
        "version": version,
        "platform": PLATFORM,
        "app_sha256": sha256(native_app),
        "cli_sha256": sha256(native_cli),
        "webview_install_mode": "skip",
        "tex_or_fonts_bundled": False,
        "physical_windows10": "NOT_RUN",
        "w3_interactive_ime_dpi": "NOT_RUN",
    }
    for key, expected_val in expected_provenance.items():
        if provenance.get(key) != expected_val:
            raise ValueError(f"Untruthful or mismatched PROVENANCE.json field {key!r}: {provenance.get(key)!r} != {expected_val!r}")

    result: dict[str, object] = {
        "status": "PASS_WINDOWS_PORTABLE_PACKAGE_NOT_PHYSICAL_WIN10",
        "source_sha": source_sha,
        "version": version,
        "platform": PLATFORM,
        "archive_sha256": sha256(archive.read_bytes()),
        "app_sha256": sha256(native_app),
        "cli_sha256": sha256(native_cli),
        "manifest_sha256": sha256(items["MANIFEST.sha256"]),
        "members_verified": len(items),
        "app_pe_subsystem": 2,
        "cli_pe_subsystem": 3,
        "binary_version_audit": "NOT_RUN",
        "webview_install_mode": "skip",
        "tex_or_fonts_bundled": False,
        "hosted_extracted_cli": "NOT_RUN",
        "physical_windows10": "NOT_RUN",
        "w3_interactive_ime_dpi": "NOT_RUN",
    }

    if run_extracted_cli:
        if os.name != "nt":
            raise RuntimeError("Extracted Windows CLI execution (--run-extracted-cli) requires actual Windows")
        with tempfile.TemporaryDirectory(prefix="Tikzarium-Tauri-Win-") as tmp:
            folder = Path(tmp) / "Тест с пробелом"
            folder.mkdir(parents=True, exist_ok=True)
            binary = folder / "tikzarium-cli.exe"
            binary.write_bytes(items["tikzarium-cli.exe"])
            studio_binary = folder / "tikzarium-studio-tauri.exe"
            studio_binary.write_bytes(items["tikzarium-studio-tauri.exe"])
            env = dict(os.environ, TIKZARIUM_XELATEX="Z:/no-external-tex/disabled.exe")
            result.update(audit_extracted_windows_versions(studio_binary, binary, version, env))
            result["binary_version_audit"] = "PASS"
            child = subprocess.run(
                [str(binary), "help", "tikz.circle"],
                cwd=folder,
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=30,
                check=False,
            )
            if child.returncode != 0 or "tikz.circle" not in child.stdout:
                raise ValueError(
                    f"Extracted Windows CLI help failed: exit={child.returncode}, "
                    f"stdout={child.stdout[:500]!r}, stderr={child.stderr[:500]!r}"
                )
            result["hosted_extracted_cli"] = "PASS_HELP_NO_XELATEX_HOSTED_WINDOWS"
            result["cli_stdout_excerpt"] = child.stdout[:700]

    return result


def audit_extracted_windows_versions(app: Path, cli: Path, version: str, env: dict[str, str]) -> dict[str, str]:
    pe_metadata = subprocess.run(
        [
            "powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
            "$info = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:TIKZARIUM_PORTABLE_APP); "
            "[Console]::WriteLine($info.FileVersion); [Console]::WriteLine($info.ProductVersion)",
        ],
        env=dict(env, TIKZARIUM_PORTABLE_APP=str(app)),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
        check=False,
    )
    if pe_metadata.returncode != 0 or pe_metadata.stdout.splitlines() != [version, version]:
        raise ValueError(
            f"Studio PE FileVersion and ProductVersion must both equal {version!r}: "
            f"exit={pe_metadata.returncode}, stdout={pe_metadata.stdout[:500]!r}, "
            f"stderr={pe_metadata.stderr[:500]!r}"
        )

    cli_description = subprocess.run(
        [str(cli), "control"],
        cwd=cli.parent,
        env=env,
        input='{"id":1,"op":"api.describe","params":{}}\n',
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
        check=False,
    )
    try:
        description = json.loads(cli_description.stdout)
        cli_version = description["result"]["version"] if description["ok"] is True else None
    except (ValueError, KeyError, TypeError):
        cli_version = None
    if cli_description.returncode != 0 or cli_version != version:
        raise ValueError(
            f"Extracted Windows CLI runtime version must equal {version!r}: "
            f"exit={cli_description.returncode}, version={cli_version!r}, "
            f"stderr={cli_description.stderr[:500]!r}"
        )
    return {"app_file_version": version, "app_product_version": version, "cli_runtime_version": cli_version}


def _make_synthetic_pe64(subsystem: int) -> bytes:
    """Build a minimal valid PE32+ AMD64 header stub for self-testing."""
    buf = bytearray(256)
    buf[0:2] = b"MZ"
    pe_offset = 0x40
    struct.pack_into("<I", buf, 0x3C, pe_offset)
    buf[pe_offset:pe_offset + 4] = b"PE\0\0"
    struct.pack_into("<H", buf, pe_offset + 4, 0x8664)  # AMD64
    struct.pack_into("<H", buf, pe_offset + 20, 72)     # SizeOfOptionalHeader (>= 70)
    struct.pack_into("<H", buf, pe_offset + 24, 0x20B)  # PE32+ magic
    struct.pack_into("<H", buf, pe_offset + 24 + 68, subsystem)
    return bytes(buf)


def _rewrite_zip_entry(src_zip: Path, dst_zip: Path, target_member: str | None, new_data: bytes | None, extra_member: tuple[str, bytes] | None = None, drop_member: str | None = None) -> None:
    with zipfile.ZipFile(src_zip, "r") as zin, zipfile.ZipFile(dst_zip, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        for info in zin.infolist():
            if drop_member is not None and info.filename == drop_member:
                continue
            data = new_data if (target_member is not None and info.filename == target_member and new_data is not None) else zin.read(info.filename)
            zout.writestr(info.filename, data)
        if extra_member is not None:
            zout.writestr(extra_member[0], extra_member[1])


def _expect_fail(label: str, fn) -> None:
    try:
        fn()
    except ValueError:
        return
    raise AssertionError(f"Expected ValueError for {label}, but call succeeded")


def run_self_test() -> dict:
    dummy_sha = "a" * 40
    version = checkout_version()
    with tempfile.TemporaryDirectory(prefix="tikzarium-tauri-pkg-selftest-") as tmp:
        root = Path(tmp)
        app_path = root / "tikzarium-studio-tauri.exe"
        cli_path = root / "tikzarium-cli.exe"
        zip_path = root / "portable.zip"
        report_path = root / "audit-report.json"

        app_path.write_bytes(_make_synthetic_pe64(2))
        cli_path.write_bytes(_make_synthetic_pe64(3))

        pkg_res = package_bundle(app_path, cli_path, dummy_sha, zip_path)
        audit_res = audit_bundle(zip_path, app_path, cli_path, dummy_sha, version)
        report_path.write_text(json.dumps(audit_res, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        assert audit_res["status"] == "PASS_WINDOWS_PORTABLE_PACKAGE_NOT_PHYSICAL_WIN10"
        assert audit_res["members_verified"] == 6
        assert audit_res["binary_version_audit"] == "NOT_RUN"
        assert pkg_res["version"] == audit_res["version"] == version
        _expect_fail("mismatched explicit version", lambda: package_bundle(app_path, cli_path, dummy_sha, zip_path, version + ".1"))

        # 1. Tamper MANIFEST.sha256
        tampered_manifest_zip = root / "tampered-manifest.zip"
        _rewrite_zip_entry(zip_path, tampered_manifest_zip, ROOT + "MANIFEST.sha256", b"0" * 64 + b"  README_RU.md\n")
        _expect_fail("modified MANIFEST.sha256", lambda: audit_bundle(tampered_manifest_zip, app_path, cli_path, dummy_sha))

        # 2. Tamper PROVENANCE.json (with matching updated manifest so provenance check itself triggers)
        with zipfile.ZipFile(zip_path, "r") as zf:
            prov_obj = json.loads(zf.read(ROOT + "PROVENANCE.json").decode("utf-8"))
            prov_obj["physical_windows10"] = "PASS"
            bad_prov = (json.dumps(prov_obj, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")
            items = {name.removeprefix(ROOT): zf.read(name) for name in zf.namelist()}
            items["PROVENANCE.json"] = bad_prov
            recomputed_manifest = "".join(
                f"{sha256(data)}  {name}\n"
                for name, data in sorted(items.items())
                if name != "MANIFEST.sha256"
            ).encode("utf-8")
        tampered_prov_zip = root / "tampered-provenance.zip"
        with zipfile.ZipFile(tampered_prov_zip, "w", compression=zipfile.ZIP_DEFLATED) as zout:
            for name, data in sorted(items.items()):
                zout.writestr(ROOT + name, recomputed_manifest if name == "MANIFEST.sha256" else data)
        _expect_fail("untruthful PROVENANCE.json", lambda: audit_bundle(tampered_prov_zip, app_path, cli_path, dummy_sha))

        # 3. Wrong PE subsystem (CLI subsystem 3 passed as GUI app, and vice versa)
        bad_app_path = root / "wrong-subsys-app.exe"
        bad_app_path.write_bytes(_make_synthetic_pe64(3))
        _expect_fail("wrong subsystem on package", lambda: package_bundle(bad_app_path, cli_path, dummy_sha, root / "bad.zip"))
        _expect_fail("wrong subsystem on audit", lambda: audit_bundle(zip_path, bad_app_path, cli_path, dummy_sha))

        # 4. Extra and missing ZIP entries
        extra_zip = root / "extra-entry.zip"
        _rewrite_zip_entry(zip_path, extra_zip, None, None, extra_member=(ROOT + "unexpected.txt", b"oops"))
        _expect_fail("extra ZIP entry", lambda: audit_bundle(extra_zip, app_path, cli_path, dummy_sha))

        missing_zip = root / "missing-entry.zip"
        _rewrite_zip_entry(zip_path, missing_zip, None, None, drop_member=ROOT + "README_RU.md")
        _expect_fail("missing ZIP entry", lambda: audit_bundle(missing_zip, app_path, cli_path, dummy_sha))

        return {
            "status": "SELF_TEST_PASS",
            "packaged_archive_sha256": pkg_res["archive_sha256"],
            "tamper_checks": ["version_override", "manifest", "provenance", "subsystem", "extra_entry", "missing_entry"],
        }


def console_json(result: dict) -> str:
    return json.dumps(result, ensure_ascii=True, sort_keys=True)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=__doc__)
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--package", action="store_true", help="Package built Windows x64 binaries into portable ZIP")
    mode.add_argument("--audit", action="store_true", help="Audit portable ZIP against native EXEs and source SHA")
    mode.add_argument("--self-test", action="store_true", help="Run synthetic PE64 package + audit + tamper self-test")

    p.add_argument("--app", type=Path, help="Path to built tikzarium-studio-tauri.exe (GUI subsystem 2)")
    p.add_argument("--cli", type=Path, help="Path to built tikzarium-cli.exe (CLI subsystem 3)")
    p.add_argument("--source-sha", help="Exact 40-char lowercase hex git commit SHA")
    p.add_argument("--out-zip", type=Path, help="Output ZIP path (for --package)")
    p.add_argument("--zip", type=Path, help="Input ZIP path (for --audit)")
    p.add_argument("--version", help="Require this exact version from the checkout's workspace Cargo.toml")
    p.add_argument("--out-report", type=Path, help="Optional JSON audit report path (for --audit)")
    p.add_argument("--run-extracted-cli", action="store_true", help="On Windows, audit extracted Studio and CLI versions and run CLI help")
    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    try:
        if args.self_test:
            print(console_json(run_self_test()))
            return 0
        if args.package:
            if not args.app or not args.cli or not args.source_sha or not args.out_zip:
                parser.error("--package requires --app, --cli, --source-sha, and --out-zip")
            res = package_bundle(args.app, args.cli, args.source_sha, args.out_zip, args.version)
            print(console_json(res))
            return 0
        if args.audit:
            if not args.zip or not args.app or not args.cli or not args.source_sha:
                parser.error("--audit requires --zip, --app, --cli, and --source-sha")
            res = audit_bundle(
                args.zip,
                args.app,
                args.cli,
                args.source_sha,
                version=args.version,
                run_extracted_cli=args.run_extracted_cli,
            )
            if args.out_report is not None:
                args.out_report.parent.mkdir(parents=True, exist_ok=True)
                args.out_report.write_text(
                    json.dumps(res, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
                    encoding="utf-8",
                )
            print(console_json(res))
            return 0
    except (ValueError, RuntimeError, OSError, subprocess.TimeoutExpired, zipfile.BadZipFile) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
