#!/usr/bin/env python3
"""Audit UX-F01..UX-F14 code evidence and optional hosted X11/Suite-A/G3 runtime reports."""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re
import sys
from typing import Any

SHA40_RE = re.compile(r"^[0-9a-fA-F]{40}$")
SHA64_RE = re.compile(r"^[0-9a-fA-F]{64}$")
ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
VITE_CHUNK_RE = re.compile(
    r"^\s*(dist/\S+\.(?:m?js|css))\s+([0-9]+(?:\.[0-9]+)?)\s*(kB|KB|MB|B)\b",
    re.MULTILINE,
)
VITE_WARN_LINE_RE = re.compile(
    r"(?im)(?:^\s*(?:\[?warn(?:ing)?\]?|warn\b|warning:)|\(\!\)\s+|chunks are larger than 500)"
)
REQUIRED_VIEWPORTS = ("1180x680", "1366x768", "1920x1080", "1024x640")


def parse_source_sha(raw: str) -> str:
    if not SHA40_RE.fullmatch(raw):
        raise argparse.ArgumentTypeError(f"--source-sha must be 40 hex chars, got {raw!r}")
    return raw.lower()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_manifest_sha256(out_dir: Path) -> Path:
    manifest_path = out_dir / "manifest.sha256"
    entries: list[str] = []
    files = sorted(
        (p for p in out_dir.rglob("*") if p.is_file() and p.name != "manifest.sha256"),
        key=lambda p: p.relative_to(out_dir).as_posix(),
    )
    for file_path in files:
        rel = file_path.relative_to(out_dir).as_posix()
        entries.append(f"{sha256_file(file_path)}  {rel}\n")
    manifest_path.write_text("".join(entries), encoding="utf-8", newline="\n")
    return manifest_path


def strip_ansi(text: str) -> str:
    return ANSI_RE.sub("", text)


@dataclass(frozen=True)
class FileSymbolSpec:
    rel_path: str
    patterns: tuple[str, ...]
    regex: bool = False


@dataclass(frozen=True)
class UxAuditSpec:
    ux_id: str
    title: str
    ledger_anchor: str
    checks: tuple[FileSymbolSpec, ...]


TAURI_SRC = "apps/tikzarium-studio-tauri/src"
TAURI_ROOT = "apps/tikzarium-studio-tauri"

UX_AUDIT_SPECS: tuple[UxAuditSpec, ...] = (
    UxAuditSpec(
        ux_id="UX-F01",
        title="TeX lexical highlighting for 4 themes",
        ledger_anchor="UX-F01",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/components/TexSourceEditor.tsx",
                (
                    "tokenizeTexLine",
                    "TOKEN_COLOR_CLASSES",
                    "--tz-syn-cmd",
                    "--tz-syn-env",
                    "--tz-syn-opt",
                    "--tz-syn-num",
                    "--tz-syn-math",
                    "--tz-syn-comment",
                    "--tz-syn-meta",
                ),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/index.css",
                (
                    '[data-tikz-theme="light"]',
                    '[data-tikz-theme="paper"]',
                    '[data-tikz-theme="dark"]',
                    '[data-tikz-theme="midnight"]',
                    "--tz-syn-cmd",
                ),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/tikzEngine.ts", ("export function tokenizeTexLine",)),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F01'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F02",
        title="Taming % tikzarium:n1: service comments and compact non-wrapped display",
        ledger_anchor="UX-F02",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/components/TexSourceEditor.tsx",
                (
                    "measureMetadataShare",
                    "OWNERSHIP_MARKER",
                    "--tz-syn-meta",
                    "softWrap",
                    "onToggleSoftWrap",
                ),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/tikzEngine.ts", ("export function measureMetadataShare",)),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F02'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F03",
        title="Physical line-number gutter, active/error highlight, Find/Replace and Go to line",
        ledger_anchor="UX-F03",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/components/TexSourceEditor.tsx",
                (
                    "preambleGutterRef",
                    "bodyGutterRef",
                    "bodyBaseLineNumber",
                    "searchBarOpen",
                    "findQuery",
                    "replaceText",
                    "replaceAllInTexPreservingN1",
                    "goToLineInput",
                    "jumpToPhysicalLine",
                ),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/App.tsx", ("matchesPhysicalKey(ev, 'KeyF', 'f')", "setSearchBarOpen(true)")),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F03'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F04",
        title="Explicit separation of Interactive Sketch, Exact PDF XeLaTeX, and Compare/Onion modes",
        ledger_anchor="UX-F04",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/components/CanvasStage.tsx",
                (
                    "canvasMode",
                    "showSketchPane",
                    "showPdfPane",
                    "canvasMode === 'sketch'",
                    "canvasMode === 'pdf'",
                    "canvasMode === 'split'",
                    "canvasMode === 'onion'",
                    "onionOpacity",
                ),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/App.tsx", ("canvasMode", "setCanvasMode")),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F04'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F05",
        title="Save dialog with folder picker, .tex extension guard, and overwrite confirmation",
        ledger_anchor="UX-F05",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/components/LibrariesAndUxViews.tsx",
                (
                    "SaveAndBuildModal",
                    "onConfirmSaveAndBuild",
                    "overwriteAck",
                    "canProceed",
                ),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/domain/tauriNativeBridge.ts",
                ("tauriSaveTexDocument", "tz_save_document"),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F05'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F06",
        title="1-click access to all 6 core TikZ tools without obscuring canvas center",
        ledger_anchor="UX-F06",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/domain/catalog.ts",
                (
                    "PRIMITIVE_TOOLS",
                    "id: 'line'",
                    "id: 'arrow'",
                    "id: 'rectangle'",
                    "id: 'circle'",
                    "id: 'node'",
                    "id: 'cubic'",
                ),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/components/CanvasStage.tsx",
                ("PRIMITIVE_TOOLS.map",),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F06'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F07",
        title="Compact Inspector with Russian labels, units, single Apply/Undo, and CP09 Rust Inspector",
        ledger_anchor="UX-F07",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/components/InspectorAndHelpPane.tsx",
                (
                    "inspector-apply-btn",
                    "Применить к исходнику",
                    "cp09-scientific-inspector-card",
                    "Параметры объекта",
                    "draftValues",
                ),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/App.tsx",
                (
                    "handleUndo",
                    "handleRedo",
                    "tauriScanScientificSource",
                    "tauriPlanScientificLiteralEdit",
                ),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F07'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F08",
        title="Contextual Russian F1 without duplicate cards + Shift+F1 PDF manual anchors",
        ledger_anchor="UX-F08",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/components/InspectorAndHelpPane.tsx",
                (
                    "Контекстная справка F1",
                    "f1TopicId",
                    "f1-open-direct-pdf-anchor-btn",
                ),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/App.tsx",
                (
                    "ev.key === 'F1'",
                    "ev.shiftKey",
                    "setManualModalTab('reader')",
                    "setManualModalOpen",
                ),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/components/PdfManualAnchorModal.tsx",
                (
                    "PdfManualAnchorModal",
                    "PDF_MANUAL_ANCHORS",
                    "PDF_MANUAL_DOCUMENTS",
                ),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F08'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F09",
        title="Genuine disabled button states and explicit Russian reason when unavailable",
        ledger_anchor="UX-F09",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/domain/nativeBuildGate.ts",
                ("export function canExportCurrentPdf", "reasonRu"),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/components/PublicationAndHistoryModals.tsx",
                ("disabled={!canExportCurrentPdf}", "save-working-tex-btn"),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/components/CanvasStage.tsx",
                ("const isAbsent = pdfState.status === 'absent';", "disabled={isAbsent}"),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/components/InspectorAndHelpPane.tsx",
                ("disabled={!canEditSci}", "disabled={hasErrors"),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F09'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F10",
        title="Unified Russian UI without English leftovers or Rust Debug Some(...) strings",
        ledger_anchor="UX-F10",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/App.tsx",
                ("Рабочая студия", "Окружение TeX", "Меню и настройки", "Собрать", "Экспорт"),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/components/InspectorAndHelpPane.tsx",
                ("Свойства", "Объекты и слои", "Параметры объекта"),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F10'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F11",
        title="Separated status triad with revision numbers: Document / Build / PDF (Current/Stale/Absent)",
        ledger_anchor="UX-F11",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/domain/nativeBuildGate.ts",
                ("export function formatBuildStatusBadge", "'Не собиралось'"),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/App.tsx",
                (
                    "formatBuildStatusBadge(buildStatus, pdfStatus, actionableErrorCount)",
                    "builtRevision",
                    "pdfStatus === 'current'",
                    "PDF актуален",
                    "PDF: устарел",
                ),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F11'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F12",
        title="Code font size 12-24pt, layout focus modes, compact screens, and Vite F12 < 500 kB chunk budget",
        ledger_anchor="UX-F12",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/components/TexSourceEditor.tsx",
                (
                    "fontSizePt",
                    "FONT_SIZE_CLASSES",
                    "LINE_HEIGHT_PX",
                    "[12, 14, 16, 18, 20, 24]",
                    "onChangeFontSizePt",
                ),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/App.tsx",
                ("fontSizePt", "setFontSizePt", "layoutFocus", "setLayoutFocus"),
            ),
            FileSymbolSpec(
                f"{TAURI_ROOT}/vite.config.ts",
                (
                    "codeSplitting",
                    "vendor-react",
                    "studio-canvas",
                    "studio-inspector",
                    "studio-editor",
                    "studio-modals",
                ),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F12'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F13",
        title="Semantic interactive controls, Tab keyboard traversal, shortcuts, and visible :focus-visible ring",
        ledger_anchor="UX-F13",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/index.css",
                (
                    "button:focus-visible",
                    "select:focus-visible",
                    "input:focus-visible",
                    '[data-tikz-theme="light"]',
                    '[data-tikz-theme="paper"]',
                    '[data-tikz-theme="dark"]',
                    '[data-tikz-theme="midnight"]',
                ),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/components/StudioModalShell.tsx",
                ("ev.key === 'Tab'",),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/App.tsx",
                (
                    "window.addEventListener('keydown', onKeyDown)",
                    "matchesPhysicalKey(ev, 'KeyK', 'k')",
                    "matchesPhysicalKey(ev, 'KeyZ', 'z')",
                    "aria-label=",
                ),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F13'",)),
        ),
    ),
    UxAuditSpec(
        ux_id="UX-F14",
        title="Unified editor/inspector contract + 5 library statuses",
        ledger_anchor="UX-F14",
        checks=(
            FileSymbolSpec(
                f"{TAURI_SRC}/domain/tikzEngine.ts",
                (
                    "getLibraryFiveStatuses",
                    "packageInstalled",
                    "projectLoaded",
                    "engineCompatible",
                    "toolImplemented",
                    "helpAvailable",
                ),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/components/LibrariesAndUxViews.tsx",
                (
                    "LibrariesManagerView",
                    "getLibraryFiveStatuses",
                ),
            ),
            FileSymbolSpec(
                f"{TAURI_SRC}/domain/sourcePatchEngine.ts",
                ("applyCheckedSourcePatch",),
            ),
            FileSymbolSpec(f"{TAURI_SRC}/domain/requirementsLedger.ts", ("'UX-F14'",)),
        ),
    ),
)


def extract_ledger_ux_rows(ledger_path: Path) -> dict[str, dict[str, str]]:
    text = ledger_path.read_text(encoding="utf-8")
    row_re = re.compile(
        r"\['(UX-F\d{2})',\s*'ux-audit',\s*'REQ',\s*'([^']*)',\s*'([^']*)',\s*'([^']*)',\s*'([^']*)'\]"
    )
    rows: dict[str, dict[str, str]] = {}
    for match in row_re.finditer(text):
        ux_id, title_ru, studio_status, rust_status, note_ru = match.groups()
        rows[ux_id] = {
            "title_ru": title_ru,
            "studio_status": studio_status,
            "rust_status": rust_status,
            "note_ru": note_ru,
        }
    return rows


def check_file_symbols(
    workspace: Path,
    spec: FileSymbolSpec,
    file_cache: dict[Path, str],
) -> dict[str, Any]:
    target = (workspace / spec.rel_path).resolve()
    if not target.is_file():
        return {
            "file": spec.rel_path,
            "exists": False,
            "symbols_required": list(spec.patterns),
            "symbols_found": [],
            "missing_symbols": list(spec.patterns),
            "ok": False,
        }
    if target not in file_cache:
        file_cache[target] = target.read_text(encoding="utf-8")
    content = file_cache[target]

    found: list[str] = []
    missing: list[str] = []
    for pattern in spec.patterns:
        matched = bool(re.search(pattern, content)) if spec.regex else (pattern in content)
        if matched:
            found.append(pattern)
        else:
            missing.append(pattern)
    return {
        "file": spec.rel_path,
        "exists": True,
        "symbols_required": list(spec.patterns),
        "symbols_found": found,
        "missing_symbols": missing,
        "ok": len(missing) == 0,
    }


def parse_suite_a(suite_a_dir: Path) -> dict[str, Any]:
    build_log = suite_a_dir / "frontend-build.log"
    test_log = suite_a_dir / "frontend-test.log"
    errors: list[str] = []

    build_info: dict[str, Any] = {"present": build_log.is_file(), "ok": False}
    if not build_log.is_file():
        errors.append(f"Missing frontend-build.log in {suite_a_dir}")
    else:
        raw_build = build_log.read_text(encoding="utf-8", errors="replace")
        stripped_build = strip_ansi(raw_build)
        warnings_found = [
            line.strip()
            for line in stripped_build.splitlines()
            if VITE_WARN_LINE_RE.search(line)
        ]
        chunks: list[dict[str, Any]] = []
        for asset_path, size_str, unit in VITE_CHUNK_RE.findall(stripped_build):
            size_val = float(size_str)
            if unit == "B":
                size_kb = size_val / 1024.0
            elif unit == "MB":
                size_kb = size_val * 1024.0
            else:
                size_kb = size_val
            chunks.append({"asset": asset_path, "size_kb": round(size_kb, 2)})

        max_chunk_kb = max((c["size_kb"] for c in chunks), default=0.0)
        built_ok = "built in" in stripped_build.lower() or len(chunks) > 0
        chunk_budget_ok = len(chunks) > 0 and max_chunk_kb < 500.0
        zero_warnings = len(warnings_found) == 0
        build_ok = built_ok and chunk_budget_ok and zero_warnings
        if not built_ok:
            errors.append("frontend-build.log does not show a completed Vite build")
        if not zero_warnings:
            errors.append(f"frontend-build.log has {len(warnings_found)} Vite warning(s)")
        if not chunk_budget_ok:
            errors.append(
                f"frontend-build.log chunk budget failed (chunks={len(chunks)}, max_chunk_kb={max_chunk_kb})"
            )
        build_info = {
            "present": True,
            "path": str(build_log),
            "sha256": sha256_file(build_log),
            "chunk_count": len(chunks),
            "max_chunk_kb": max_chunk_kb,
            "budget_kb": 500.0,
            "warnings_count": len(warnings_found),
            "warnings_sample": warnings_found[:5],
            "ok": build_ok,
        }

    test_info: dict[str, Any] = {"present": test_log.is_file(), "ok": False}
    if not test_log.is_file():
        errors.append(f"Missing frontend-test.log in {suite_a_dir}")
    else:
        raw_test = test_log.read_text(encoding="utf-8", errors="replace")
        stripped_test = strip_ansi(raw_test)
        fail_counts = [
            int(v) for v in re.findall(r"(?m)^(?:ℹ|#)\s*fail\s+(\d+)\b", stripped_test)
        ]
        pass_counts = [
            int(v) for v in re.findall(r"(?m)^(?:ℹ|#)\s*pass\s+(\d+)\b", stripped_test)
        ]
        tests_counts = [
            int(v) for v in re.findall(r"(?m)^(?:ℹ|#)\s*tests\s+(\d+)\b", stripped_test)
        ]
        not_ok_count = len(re.findall(r"(?m)^not ok\s+", stripped_test))
        npm_err = "npm ERR!" in stripped_test or "AssertionError" in stripped_test
        total_pass = sum(pass_counts)
        total_fail = sum(fail_counts) + not_ok_count
        test_ok = (total_pass > 0) and (total_fail == 0) and (not npm_err)
        if not test_ok:
            errors.append(
                f"frontend-test.log failed check (pass={total_pass}, fail={total_fail}, npm_err={npm_err})"
            )
        test_info = {
            "present": True,
            "path": str(test_log),
            "sha256": sha256_file(test_log),
            "tests_reported": sum(tests_counts),
            "pass_reported": total_pass,
            "fail_reported": total_fail,
            "ok": test_ok,
        }

    return {
        "supplied": True,
        "ok": len(errors) == 0,
        "errors": errors,
        "frontend_build": build_info,
        "frontend_test": test_info,
    }


def parse_g3_report(g3_path: Path, expected_sha: str) -> dict[str, Any]:
    report_path = g3_path / "g3-bench-report.json" if g3_path.is_dir() else g3_path
    if not report_path.is_file():
        return {
            "supplied": True,
            "ok": False,
            "errors": [f"G3 report not found: {report_path}"],
        }
    data = json.loads(report_path.read_text(encoding="utf-8"))
    errors: list[str] = []
    status = data.get("status")
    if status != "PASS":
        errors.append(f"G3 report status is {status!r}, expected 'PASS'")
    report_sha = data.get("source_sha")
    if not isinstance(report_sha, str) or report_sha.lower() != expected_sha:
        errors.append(f"G3 report source_sha {report_sha!r} != {expected_sha!r}")
    bench_10k = (data.get("benchmarks") or {}).get("10k") or {}
    within_budget = bench_10k.get("within_unit_budget")
    if within_budget is not True:
        errors.append(f"G3 10k within_unit_budget is {within_budget!r}, expected True")

    return {
        "supplied": True,
        "ok": len(errors) == 0,
        "errors": errors,
        "path": str(report_path),
        "sha256": sha256_file(report_path),
        "status": status,
        "source_sha": report_sha,
        "bench_10k": {
            "p95_ms": bench_10k.get("p95_ms"),
            "budget_p95_ms": bench_10k.get("budget_p95_ms"),
            "within_unit_budget": within_budget,
        },
    }


def parse_vguide_report(vguide_path: Path, expected_sha: str) -> dict[str, Any]:
    report_path = (
        vguide_path / "visual-guide-report.json" if vguide_path.is_dir() else vguide_path
    )
    if not report_path.is_file():
        return {
            "supplied": True,
            "ok": False,
            "errors": [f"Visual guide report not found: {report_path}"],
            "viewports_verified": [],
        }
    data = json.loads(report_path.read_text(encoding="utf-8"))
    errors: list[str] = []
    status = data.get("status")
    if status != "HOSTED_LINUX_X11_VISUAL_GUIDE_NOT_WIN10":
        errors.append(
            f"Visual guide status is {status!r}, expected 'HOSTED_LINUX_X11_VISUAL_GUIDE_NOT_WIN10'"
        )
    report_sha = data.get("source_sha")
    if not isinstance(report_sha, str) or report_sha.lower() != expected_sha:
        errors.append(f"Visual guide source_sha {report_sha!r} != {expected_sha!r}")
    close_exit_code = data.get("close_exit_code")
    if close_exit_code != 0:
        errors.append(f"Visual guide close_exit_code is {close_exit_code!r}, expected 0")

    shots = data.get("shots")
    if not isinstance(shots, list) or len(shots) != 8:
        shot_count = len(shots) if isinstance(shots, list) else type(shots).__name__
        errors.append(f"Visual guide expected 8 shots, got {shot_count}")
        shots_list: list[dict[str, Any]] = shots if isinstance(shots, list) else []
    else:
        shots_list = shots

    observed_viewports: set[str] = set()
    for idx, shot in enumerate(shots_list, start=1):
        if not isinstance(shot, dict):
            errors.append(f"Shot #{idx} is not an object")
            continue
        vp = shot.get("requested_viewport")
        if isinstance(vp, str) and vp:
            observed_viewports.add(vp)
        shot_sha = shot.get("sha256")
        if not isinstance(shot_sha, str) or not SHA64_RE.fullmatch(shot_sha):
            errors.append(f"Shot #{idx} missing valid 64-hex sha256")
        if not shot.get("geometry"):
            errors.append(f"Shot #{idx} missing xwininfo geometry")
        if not shot.get("filename"):
            errors.append(f"Shot #{idx} missing filename")

    missing_vps = [vp for vp in REQUIRED_VIEWPORTS if vp not in observed_viewports]
    if missing_vps:
        errors.append(f"Visual guide missing required viewports: {missing_vps}")

    viewports_verified = [vp for vp in REQUIRED_VIEWPORTS if vp in observed_viewports and not errors]
    return {
        "supplied": True,
        "ok": len(errors) == 0,
        "errors": errors,
        "path": str(report_path),
        "sha256": sha256_file(report_path),
        "status": status,
        "source_sha": report_sha,
        "close_exit_code": close_exit_code,
        "shots_count": len(shots_list),
        "viewports_verified": viewports_verified,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--source-sha", type=parse_source_sha, required=True)
    parser.add_argument("--suite-a-dir", type=Path, default=None)
    parser.add_argument("--g3-report", type=Path, default=None)
    parser.add_argument("--vguide-report", type=Path, default=None)
    args = parser.parse_args()

    workspace = args.workspace.resolve(strict=True)
    args.out.mkdir(parents=True, exist_ok=True)
    out_dir = args.out.resolve()

    ledger_path = workspace / TAURI_SRC / "domain" / "requirementsLedger.ts"
    if not ledger_path.is_file():
        raise FileNotFoundError(f"Missing requirementsLedger.ts at {ledger_path}")
    ledger_rows = extract_ledger_ux_rows(ledger_path)

    file_cache: dict[Path, str] = {}
    items: list[dict[str, Any]] = []
    code_pass_count = 0
    code_fail_count = 0

    for spec in UX_AUDIT_SPECS:
        check_results = [
            check_file_symbols(workspace, file_spec, file_cache)
            for file_spec in spec.checks
        ]
        ledger_meta = ledger_rows.get(spec.ux_id)
        ledger_ok = ledger_meta is not None
        item_ok = ledger_ok and all(c["ok"] for c in check_results)
        if item_ok:
            code_pass_count += 1
        else:
            code_fail_count += 1

        items.append({
            "id": spec.ux_id,
            "title": spec.title,
            "ledger_matched": ledger_ok,
            "ledger_title_ru": ledger_meta["title_ru"] if ledger_meta else None,
            "ledger_studio_status": ledger_meta["studio_status"] if ledger_meta else None,
            "status": "PASS" if item_ok else "FAIL",
            "checks": check_results,
        })

    runtime_evidence: dict[str, Any] = {
        "suite_a": {"supplied": False, "ok": None},
        "g3_bench": {"supplied": False, "ok": None},
        "visual_guide": {"supplied": False, "ok": None, "viewports_verified": []},
    }
    runtime_errors: list[str] = []

    if args.suite_a_dir is not None:
        suite_a_res = parse_suite_a(args.suite_a_dir.resolve())
        runtime_evidence["suite_a"] = suite_a_res
        runtime_errors.extend(suite_a_res["errors"])
        for item in items:
            if item["id"] == "UX-F12":
                item["runtime_crosscheck"] = {
                    "frontend_build_ok": suite_a_res["frontend_build"]["ok"],
                    "max_chunk_kb": suite_a_res["frontend_build"].get("max_chunk_kb"),
                    "warnings_count": suite_a_res["frontend_build"].get("warnings_count"),
                    "frontend_test_ok": suite_a_res["frontend_test"]["ok"],
                }
                if not suite_a_res["ok"]:
                    item["status"] = "FAIL"

    if args.g3_report is not None:
        g3_res = parse_g3_report(args.g3_report.resolve(), args.source_sha)
        runtime_evidence["g3_bench"] = g3_res
        runtime_errors.extend(g3_res["errors"])

    viewports_verified: list[str] = []
    if args.vguide_report is not None:
        vg_res = parse_vguide_report(args.vguide_report.resolve(), args.source_sha)
        runtime_evidence["visual_guide"] = vg_res
        runtime_errors.extend(vg_res["errors"])
        viewports_verified = list(vg_res.get("viewports_verified") or [])

    passed_items = sum(1 for item in items if item["status"] == "PASS")
    failed_items = len(items) - passed_items
    all_runtime_supplied = (
        args.suite_a_dir is not None
        and args.g3_report is not None
        and args.vguide_report is not None
    )

    if failed_items > 0 or runtime_errors:
        overall_status = "FAIL"
    elif all_runtime_supplied:
        overall_status = "VERIFIED_UNIT_AND_HOSTED_X11_NOT_WIN10"
    else:
        overall_status = "VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10"

    matrix: dict[str, Any] = {
        "schema_version": 1,
        "schema": "tikzarium.ux-f01-f14-audit.v1",
        "status": overall_status,
        "win10_physical_gate": "NOT_RUN",
        "source_sha": args.source_sha,
        "workspace": str(workspace),
        "summary": {
            "total_items": len(items),
            "passed_items": passed_items,
            "failed_items": failed_items,
            "code_passed_items": code_pass_count,
            "code_failed_items": code_fail_count,
            "all_runtime_reports_supplied": all_runtime_supplied,
            "runtime_errors": runtime_errors,
        },
        "items": items,
        "viewports_verified": viewports_verified,
        "runtime_evidence": runtime_evidence,
    }

    report_path = out_dir / "ux-f01-f14-matrix.json"
    report_path.write_text(
        json.dumps(matrix, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    write_manifest_sha256(out_dir)

    print(
        json.dumps(
            {
                "status": overall_status,
                "passed_items": passed_items,
                "failed_items": failed_items,
                "viewports_verified": viewports_verified,
                "report": str(report_path),
            },
            ensure_ascii=False,
        )
    )
    return 0 if overall_status != "FAIL" else 1


if __name__ == "__main__":
    sys.exit(main())
