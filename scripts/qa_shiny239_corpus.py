#!/usr/bin/env python3
"""Compile and audit the Scientific-142 corpus (XeLaTeX), LuaLaTeX smoke, AT4 examples, and AI88 audit."""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import csv
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from typing import Any

TIMEOUT_SECONDS = 30
DOCUMENTED_HELPER_NAMES = frozenset({"optics-common.tex"})
STRAY_PUNCT_CHARS = frozenset(";.,:0123456789pt \t-")
NULLFONT_CHAR_PATTERN = re.compile(
    r'Missing character:\s*There is no (.*?)(?: \((?:U\+|")[0-9A-Fa-f]{2,6}\))? in font nullfont!'
)
STAGE_ORDER = (
    "ST-SCI",
    "ST-UML",
    "ST-BPMN",
    "ST-ENG",
    "ST-CHEMBIO",
    "ST-ANIM",
    "ST-OTHER",
    "ST-DATA",
)
AI88_GROUP_TO_STAGE = {
    "Геометрия": "ST-SCI",
    "Механика": "ST-SCI",
    "Оптика": "ST-SCI",
    "Квантовая физика": "ST-SCI",
    "Квантовые вычисления": "ST-SCI",
    "Пространство": "ST-SCI",
    "Математические структуры": "ST-SCI",
    "Научные данные": "ST-SCI",
    "Типографика и оформление": "ST-SCI",
    "Электротехника": "ST-ENG",
    "Инженерные схемы": "ST-ENG",
    "Технологические процессы": "ST-ENG",
    "Химия": "ST-CHEMBIO",
    "Алгоритмы и структуры": "ST-OTHER",
    "Графы и иерархии": "ST-OTHER",
    "Планирование и коммуникация": "ST-OTHER",
}
LUALATEX_SMOKE_TEX = (
    "\\documentclass{standalone}\n"
    "\\usepackage{tikz}\n"
    "\\begin{document}\n"
    "\\begin{tikzpicture}\n"
    "\\draw[->,thick] (0,0)--(2,1) node[right]{LuaLaTeX};\n"
    "\\end{tikzpicture}\n"
    "\\end{document}\n"
)

MISSING_PATTERNS = (
    re.compile(r"(?:!|\S+:\d+:)\s*LaTeX Error:\s*File\s+[`']([^'\r\n]+)'\s+not found", re.IGNORECASE),
    re.compile(r'Package fontspec Error:\s*The font\s+"([^"\r\n]+)"\s+cannot be found', re.IGNORECASE),
    re.compile(r'The font\s+"([^"\r\n]+)"\s+cannot be found', re.IGNORECASE),
    re.compile(r"xdvipdfmx:fatal:\s*Cannot proceed without the font:\s*([^\r\n]+)", re.IGNORECASE),
    re.compile(
        r"(?:!|\S+:\d+:)\s*Font\s+[^\r\n=]+=([^\r\n\s]+)\s+not loadable:\s*Metric \(TFM\) file not found",
        re.IGNORECASE,
    ),
    re.compile(r"kpathsea:.*?:\s*([^\r\n]+?)\s+not found", re.IGNORECASE),
)


def parse_jobs(raw: str) -> int:
    try:
        value = int(raw)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"Invalid integer for --jobs: {raw!r}") from exc
    if not 1 <= value <= 6:
        raise argparse.ArgumentTypeError(f"--jobs must be between 1 and 6, got {value}")
    return value


def parse_limit(raw: str) -> int:
    try:
        value = int(raw)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"Invalid integer for --limit: {raw!r}") from exc
    if value < 0:
        raise argparse.ArgumentTypeError(f"--limit must be >= 0, got {value}")
    return value


def parse_source_sha(raw: str) -> str:
    if not re.fullmatch(r"[0-9a-fA-F]{40}", raw):
        raise argparse.ArgumentTypeError(f"--source-sha must be 40 hex chars, got {raw!r}")
    return raw.lower()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def probe_tool_info(binary: str) -> tuple[str, bool]:
    try:
        proc = subprocess.run(
            [binary, "--version"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            check=False,
        )
        stdout = (proc.stdout or "").replace("\r\n", "\n")
        lines = [line.strip() for line in stdout.splitlines() if line.strip()]
        version = lines[0][:200] if lines else f"EXIT_{proc.returncode}"
        is_miktex = proc.returncode == 0 and "miktex" in stdout.lower()
        return version, is_miktex
    except (OSError, subprocess.SubprocessError) as exc:
        return f"UNAVAILABLE: {exc}", False


def probe_tool_version(binary: str) -> str:
    return probe_tool_info(binary)[0]


def extract_missing_item(log_text: str) -> str | None:
    for pattern in MISSING_PATTERNS:
        match = pattern.search(log_text)
        if match:
            return match.group(1).strip()
    collapsed = re.sub(r"\r?\n", "", log_text)
    for pattern in MISSING_PATTERNS[:3]:
        match = pattern.search(collapsed)
        if match:
            return match.group(1).strip()
    return None


def extract_error_excerpt(log_text: str) -> str:
    for line in log_text.splitlines():
        stripped = line.strip()
        if (
            stripped.startswith("!")
            or re.match(r"^\S+:\d+:", stripped)
            or "Error:" in stripped
            or "fatal:" in stripped.lower()
        ):
            return stripped[:240]
    lines = [line.strip() for line in log_text.splitlines() if line.strip()]
    return lines[-1][:240] if lines else ""


def analyze_nullfont(log_text: str, console: str) -> dict[str, Any]:
    text = log_text if "Missing character:" in log_text else (console if not log_text.strip() else f"{log_text}\n{console}")
    total_missing = len(re.findall(r"Missing character: There is no", text))
    stray_count = 0
    real_count = 0
    real_samples: list[str] = []
    for match in NULLFONT_CHAR_PATTERN.finditer(text):
        ch = match.group(1)
        if ch == "^^I":
            ch = "\t"
        if ch and all(c in STRAY_PUNCT_CHARS for c in ch):
            stray_count += 1
        else:
            real_count += 1
            if ch:
                real_samples.append(ch)
    return {
        "nullfont_warnings": total_missing,
        "nullfont_stray_punct_count": stray_count,
        "nullfont_real_glyph_count": real_count,
        "nullfont_real_glyph_samples": sorted(set(real_samples))[:16],
    }


def summarize_nullfont(fixtures: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "total_warnings": sum(item.get("nullfont_warnings", 0) for item in fixtures),
        "total_stray_punct_count": sum(item.get("nullfont_stray_punct_count", 0) for item in fixtures),
        "total_real_glyph_count": sum(item.get("nullfont_real_glyph_count", 0) for item in fixtures),
        "fixtures_with_warnings": [item["id"] for item in fixtures if item.get("nullfont_warnings", 0) > 0],
        "ids_with_real_glyphs": [item["id"] for item in fixtures if item.get("nullfont_real_glyph_count", 0) > 0],
        "ids_with_only_stray_punct": [
            item["id"]
            for item in fixtures
            if item.get("nullfont_real_glyph_count", 0) == 0 and item.get("nullfont_stray_punct_count", 0) > 0
        ],
    }


def run_tool(args: list[str], timeout: int = 15) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
            check=False,
        )
        stdout = proc.stdout.decode("utf-8", errors="replace").replace("\r\n", "\n")
        stderr = proc.stderr.decode("utf-8", errors="replace").replace("\r\n", "\n")
        return proc.returncode, stdout, stderr
    except (OSError, subprocess.SubprocessError) as exc:
        return -1, "", str(exc)


def audit_pdf(pdf_path: Path) -> dict[str, Any]:
    if not pdf_path.is_file():
        return {
            "audit_ok": False,
            "pdf_bytes": 0,
            "pages": None,
            "fonts_embedded": None,
            "font_count": 0,
            "text_chars": None,
            "audit_error": "PDF file not produced",
        }

    raw_bytes = pdf_path.read_bytes()
    pdf_bytes = len(raw_bytes)
    if pdf_bytes == 0 or not raw_bytes.startswith(b"%PDF-"):
        return {
            "audit_ok": False,
            "pdf_bytes": pdf_bytes,
            "pages": None,
            "fonts_embedded": None,
            "font_count": 0,
            "text_chars": None,
            "audit_error": "Empty or invalid PDF header",
        }

    info_rc, info_out, info_err = run_tool(["pdfinfo", str(pdf_path)])
    pages: int | None = None
    if info_rc == 0:
        match = re.search(r"(?m)^Pages:\s*(\d+)\s*$", info_out)
        if match:
            pages = int(match.group(1))

    fonts_rc, fonts_out, fonts_err = run_tool(["pdffonts", str(pdf_path)])
    fonts_embedded: bool | None = None
    font_count = 0
    fonts_parse_ok = False
    if fonts_rc == 0:
        lines = fonts_out.splitlines()
        rows = [line.split() for line in lines[2:] if line.strip()] if len(lines) >= 2 else []
        font_count = len(rows)
        if all(len(row) >= 6 and row[-5] in ("yes", "no") for row in rows):
            fonts_parse_ok = True
            fonts_embedded = all(row[-5] == "yes" for row in rows)

    text_rc, text_out, text_err = run_tool(["pdftotext", "-enc", "UTF-8", str(pdf_path), "-"])
    text_chars = len(text_out.strip()) if text_rc == 0 else None

    errors: list[str] = []
    if info_rc != 0 or pages is None:
        errors.append(f"pdfinfo failed (rc={info_rc}): {info_err.strip()[:120]}")
    elif pages != 1:
        errors.append(f"expected 1 page, got {pages}")
    if fonts_rc != 0 or not fonts_parse_ok:
        errors.append(f"pdffonts failed (rc={fonts_rc}): {fonts_err.strip()[:120]}")
    elif fonts_embedded is False:
        errors.append("non-embedded font detected by pdffonts")
    if text_rc != 0 or text_chars is None:
        errors.append(f"pdftotext failed (rc={text_rc}): {text_err.strip()[:120]}")

    return {
        "audit_ok": len(errors) == 0,
        "pdf_bytes": pdf_bytes,
        "pages": pages,
        "fonts_embedded": fonts_embedded,
        "font_count": font_count,
        "text_chars": text_chars,
        "audit_error": "; ".join(errors) if errors else None,
    }


def compile_and_audit(
    *,
    engine: str,
    tex_file: Path,
    cwd: Path,
    timeout_seconds: int = TIMEOUT_SECONDS,
    file_line_error: bool = False,
    disable_installer: bool = False,
) -> dict[str, Any]:
    with tempfile.TemporaryDirectory(
        prefix="tz-corpus-",
        ignore_cleanup_errors=True,
    ) as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        cmd = [engine]
        if disable_installer:
            cmd.append("--disable-installer")
        cmd.extend([
            "-interaction=nonstopmode",
            "-halt-on-error",
        ])
        if file_line_error:
            cmd.append("-file-line-error")
        cmd.extend([
            "-no-shell-escape",
            f"-output-directory={tmp_dir}",
            tex_file.name,
        ])
        started = time.monotonic()
        timed_out = False
        exit_code: int | None = None
        console = ""
        exec_error: str | None = None

        try:
            proc = subprocess.run(
                cmd,
                cwd=str(cwd),
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=timeout_seconds,
                check=False,
            )
            exit_code = proc.returncode
            console = (proc.stdout + proc.stderr).decode("utf-8", errors="replace").replace("\r\n", "\n")
        except subprocess.TimeoutExpired as exc:
            timed_out = True
            exit_code = 124
            out_b = (
                exc.stdout
                if isinstance(exc.stdout, bytes)
                else (exc.stdout.encode("utf-8", errors="replace") if isinstance(exc.stdout, str) else b"")
            )
            err_b = (
                exc.stderr
                if isinstance(exc.stderr, bytes)
                else (exc.stderr.encode("utf-8", errors="replace") if isinstance(exc.stderr, str) else b"")
            )
            console = (out_b + err_b).decode("utf-8", errors="replace").replace("\r\n", "\n")
        except OSError as exc:
            exit_code = 125
            exec_error = str(exc)

        elapsed = round(time.monotonic() - started, 3)
        log_path = tmp_dir / f"{tex_file.stem}.log"
        log_text = (
            log_path.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")
            if log_path.is_file()
            else ""
        )
        combined = f"{log_text}\n{console}"
        nullfont_info = analyze_nullfont(log_text, console)
        pdf_path = tmp_dir / f"{tex_file.stem}.pdf"

        if timed_out:
            return {
                "status": "TIMEOUT",
                "exit_code": exit_code,
                "elapsed_seconds": elapsed,
                "pdf_bytes": 0,
                "pages": None,
                "fonts_embedded": None,
                "font_count": 0,
                "text_chars": None,
                **nullfont_info,
                "missing_item": None,
                "error_detail": f"{engine} timed out after {timeout_seconds}s",
            }

        if exec_error is not None:
            return {
                "status": "FAIL_TEX",
                "exit_code": exit_code,
                "elapsed_seconds": elapsed,
                "pdf_bytes": 0,
                "pages": None,
                "fonts_embedded": None,
                "font_count": 0,
                "text_chars": None,
                "nullfont_warnings": 0,
                "nullfont_stray_punct_count": 0,
                "nullfont_real_glyph_count": 0,
                "nullfont_real_glyph_samples": [],
                "missing_item": None,
                "error_detail": exec_error,
            }

        if exit_code != 0 or not pdf_path.is_file():
            missing_item = extract_missing_item(combined)
            status = "FAIL_MISSING_PKG" if missing_item is not None else "FAIL_TEX"
            return {
                "status": status,
                "exit_code": exit_code,
                "elapsed_seconds": elapsed,
                "pdf_bytes": pdf_path.stat().st_size if pdf_path.is_file() else 0,
                "pages": None,
                "fonts_embedded": None,
                "font_count": 0,
                "text_chars": None,
                **nullfont_info,
                "missing_item": missing_item,
                "error_detail": extract_error_excerpt(combined),
            }

        audit = audit_pdf(pdf_path)
        status = "PASS" if audit["audit_ok"] else "FAIL_PDF_AUDIT"
        return {
            "status": status,
            "exit_code": exit_code,
            "elapsed_seconds": elapsed,
            "pdf_bytes": audit["pdf_bytes"],
            "pages": audit["pages"],
            "fonts_embedded": audit["fonts_embedded"],
            "font_count": audit["font_count"],
            "text_chars": audit["text_chars"],
            **nullfont_info,
            "missing_item": None,
            "error_detail": audit["audit_error"],
        }


def discover_fixtures(fixtures_dir: Path) -> tuple[list[Path], list[dict[str, str]]]:
    all_tex = sorted(
        fixtures_dir.rglob("*.tex"),
        key=lambda p: p.relative_to(fixtures_dir).as_posix(),
    )
    selected: list[Path] = []
    skipped: list[dict[str, str]] = []
    for tex in all_tex:
        rel = tex.relative_to(fixtures_dir).as_posix()
        if tex.name in DOCUMENTED_HELPER_NAMES:
            skipped.append({
                "rel_path": rel,
                "reason": "Documented include helper (optics-common.tex), not a standalone figure",
            })
            continue
        selected.append(tex)
    return selected, skipped


def fixture_metadata(fixtures_dir: Path, tex_path: Path) -> tuple[str, str, str]:
    rel = tex_path.relative_to(fixtures_dir).as_posix()
    parts = Path(rel).parts
    corpus = parts[0] if parts else "UNKNOWN"
    fixture_id = f"{parts[0]}-{parts[1]}" if len(parts) >= 2 else tex_path.stem
    return fixture_id, corpus, rel


def run_lualatex_smoke(disable_installer: bool = False) -> dict[str, Any]:
    with tempfile.TemporaryDirectory(
        prefix="tz-lualatex-smoke-",
        ignore_cleanup_errors=True,
    ) as smoke_dir_str:
        smoke_dir = Path(smoke_dir_str)
        smoke_tex = smoke_dir / "lualatex_smoke.tex"
        smoke_tex.write_text(LUALATEX_SMOKE_TEX, encoding="utf-8", newline="\n")
        result = compile_and_audit(
            engine="lualatex",
            tex_file=smoke_tex,
            cwd=smoke_dir,
            timeout_seconds=TIMEOUT_SECONDS,
            disable_installer=disable_installer,
        )
        result["fixture"] = "lualatex_smoke.tex"
        return result


def write_manifest_sha256(out_dir: Path) -> Path:
    manifest_path = out_dir / "manifest.sha256"
    entries: list[str] = []
    files = sorted(
        (
            p
            for p in out_dir.rglob("*")
            if p.is_file() and p.name != "manifest.sha256"
        ),
        key=lambda p: p.relative_to(out_dir).as_posix(),
    )
    for file_path in files:
        rel = file_path.relative_to(out_dir).as_posix()
        entries.append(f"{sha256_file(file_path)}  {rel}\n")
    manifest_path.write_text("".join(entries), encoding="utf-8", newline="\n")
    return manifest_path


def compile_at4_examples(workspace: Path, jobs: int, disable_installer: bool = False) -> dict[str, Any]:
    at4_dir = workspace / "roadmap" / "AI_TIKZ_SKILLS_2026-11-10" / "examples"
    if not at4_dir.is_dir():
        raise FileNotFoundError(f"AT4 examples directory not found: {at4_dir}")
    tex_files = sorted(at4_dir.glob("*.tex"), key=lambda p: p.name)
    results: list[dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        future_map = {
            pool.submit(
                compile_and_audit,
                engine="xelatex",
                tex_file=tex_path,
                cwd=tex_path.parent,
                timeout_seconds=TIMEOUT_SECONDS,
                file_line_error=True,
                disable_installer=disable_installer,
            ): tex_path
            for tex_path in tex_files
        }
        for future in as_completed(future_map):
            tex_path = future_map[future]
            entry = future.result()
            results.append({
                "id": tex_path.stem,
                "rel_path": tex_path.name,
                "source_sha256": sha256_file(tex_path),
                **entry,
            })
    results.sort(key=lambda item: item["rel_path"])
    statuses = ("PASS", "FAIL_MISSING_PKG", "FAIL_TEX", "FAIL_PDF_AUDIT", "TIMEOUT")
    counts = {status: sum(1 for item in results if item["status"] == status) for status in statuses}
    return {
        "fixtures_root": str(at4_dir),
        "selected_count": len(results),
        "counts": counts,
        "nullfont_summary": summarize_nullfont(results),
        "fixtures": results,
    }


def kpsewhich_probe(resource_name: str, locator: str = "kpsewhich") -> tuple[bool, str | None]:
    if locator not in ("kpsewhich", "findtexmf"):
        return False, None
    rc, out, _err = run_tool([locator, resource_name], timeout=10)
    if rc == 0:
        first_line = next((line.strip() for line in out.splitlines() if line.strip()), "")
        if first_line:
            return True, first_line
    return False, None


def split_csv_list(raw: str) -> list[str]:
    return [part.strip() for part in raw.split(",") if part.strip()]


def run_ai88_audit(workspace: Path) -> dict[str, Any]:
    csv_path = workspace / "roadmap" / "AI_TIKZ_SKILLS_2026-11-10_88_CASES.csv"
    json_path = workspace / "roadmap" / "AI_TIKZ_SKILLS_2026-11-10" / "catalogue.original.json"
    if not csv_path.is_file():
        raise FileNotFoundError(f"AI88 CSV not found: {csv_path}")
    if not json_path.is_file():
        raise FileNotFoundError(f"AI88 catalogue.original.json not found: {json_path}")

    with csv_path.open("r", encoding="utf-8", newline="") as handle:
        csv_rows = list(csv.DictReader(handle))
    catalogue_rows = json.loads(json_path.read_text(encoding="utf-8"))
    if not isinstance(catalogue_rows, list):
        raise ValueError("catalogue.original.json must contain a JSON array")

    catalogue_by_id = {str(item["id"]): item for item in catalogue_rows}
    kpsewhich_version = probe_tool_version("kpsewhich")
    kpsewhich_available = not kpsewhich_version.startswith(("UNAVAILABLE:", "EXIT_"))
    if kpsewhich_available:
        resource_locator = "kpsewhich"
    else:
        findtexmf_version = probe_tool_version("findtexmf")
        findtexmf_available = not findtexmf_version.startswith(("UNAVAILABLE:", "EXIT_"))
        resource_locator = "findtexmf" if findtexmf_available else "none"

    unique_packages: set[str] = set()
    unique_libraries: set[str] = set()
    parsed_rows: list[dict[str, Any]] = []
    for row in csv_rows:
        case_id = str(row["id"]).strip()
        cat_item = catalogue_by_id.get(case_id)
        if cat_item is None:
            raise ValueError(f"AI88 ID {case_id!r} missing from catalogue.original.json")
        packages = split_csv_list(row.get("packages", ""))
        libraries = split_csv_list(row.get("libraries", ""))
        engine = str(row.get("engine", "")).strip()
        group = str(row.get("group", "")).strip()
        if engine != str(cat_item.get("engine", "")).strip():
            raise ValueError(f"Engine mismatch for AI88 ID {case_id!r}")
        if group != str(cat_item.get("group", "")).strip():
            raise ValueError(f"Group mismatch for AI88 ID {case_id!r}")
        unique_packages.update(packages)
        unique_libraries.update(libraries)
        parsed_rows.append({
            "id": case_id,
            "group": group,
            "stem": str(row.get("stem", "")).strip(),
            "tex_path": str(row.get("tex_path", "")).strip(),
            "engine": engine,
            "packages": packages,
            "libraries": libraries,
            "catalogue_check": str(cat_item.get("check", "")),
        })

    package_paths: dict[str, str | None] = {}
    packages_present: list[str] = []
    packages_missing: list[str] = []
    for pkg in sorted(unique_packages):
        found, resolved = (
            kpsewhich_probe(f"{pkg}.sty", locator=resource_locator)
            if resource_locator != "none"
            else (False, None)
        )
        package_paths[pkg] = resolved
        if found:
            packages_present.append(pkg)
        else:
            packages_missing.append(pkg)

    library_paths: dict[str, str | None] = {}
    libraries_present: list[str] = []
    libraries_missing: list[str] = []
    for lib in sorted(unique_libraries):
        found, resolved = (False, None)
        if resource_locator != "none":
            for candidate in (
                f"tikzlibrary{lib}.code.tex",
                f"pgflibrary{lib}.code.tex",
                f"pgfplotslibrary{lib}.code.tex",
                f"tikzlibrary{lib}.tex",
            ):
                found, resolved = kpsewhich_probe(candidate, locator=resource_locator)
                if found:
                    break
        library_paths[lib] = resolved
        if found:
            libraries_present.append(lib)
        else:
            libraries_missing.append(lib)

    packages_present_set = set(packages_present)
    libraries_present_set = set(libraries_present)
    domain_counts = {stage: 0 for stage in STAGE_ORDER}
    entries: list[dict[str, Any]] = []
    lualatex_ids: list[str] = []
    xelatex_ids: list[str] = []

    for item in parsed_rows:
        domain_stage = AI88_GROUP_TO_STAGE.get(item["group"], "ST-OTHER")
        domain_counts[domain_stage] = domain_counts.get(domain_stage, 0) + 1
        in_v1_0_scope = domain_stage == "ST-SCI"
        if item["engine"] == "lualatex":
            lualatex_ids.append(item["id"])
        elif item["engine"] == "xelatex":
            xelatex_ids.append(item["id"])
        pkg_missing = [p for p in item["packages"] if p not in packages_present_set]
        lib_missing = [l for l in item["libraries"] if l not in libraries_present_set]
        entries.append({
            **item,
            "domain_stage": domain_stage,
            "in_v1_0_scope": in_v1_0_scope,
            "packages_missing": pkg_missing,
            "libraries_missing": lib_missing,
            "all_deps_present": len(pkg_missing) == 0 and len(lib_missing) == 0,
        })

    st_sci_count = domain_counts["ST-SCI"]
    deferred_post_1_0_count = len(entries) - st_sci_count
    return {
        "csv_path": str(csv_path),
        "catalogue_json_path": str(json_path),
        "kpsewhich_available": kpsewhich_available,
        "kpsewhich_version": kpsewhich_version,
        "resource_locator": resource_locator,
        "total": len(entries),
        "xelatex_count": len(xelatex_ids),
        "lualatex_count": len(lualatex_ids),
        "lualatex_ids": lualatex_ids,
        "st_sci_count": st_sci_count,
        "deferred_post_1_0_count": deferred_post_1_0_count,
        "deferred_domains_order": list(STAGE_ORDER[1:]),
        "domain_counts": domain_counts,
        "unique_packages_count": len(unique_packages),
        "packages_present": packages_present,
        "packages_missing": packages_missing,
        "package_paths": package_paths,
        "unique_libraries_count": len(unique_libraries),
        "libraries_present": libraries_present,
        "libraries_missing": libraries_missing,
        "library_paths": library_paths,
        "entries": entries,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--jobs", type=parse_jobs, default=4)
    parser.add_argument("--limit", type=parse_limit, default=0)
    parser.add_argument("--source-sha", type=parse_source_sha, required=True)
    parser.add_argument("--include-at4", action="store_true")
    parser.add_argument("--ai88-audit", action="store_true")
    parser.add_argument(
        "--miktex-disable-installer",
        action="store_true",
        help="Pass --disable-installer to MiKTeX engines (auto-enabled when MiKTeX is detected)",
    )
    args = parser.parse_args()

    workspace = args.workspace.resolve()
    fixtures_dir = workspace / "roadmap" / "Tikzarium_Scientific_142_R4" / "fixtures"
    if not fixtures_dir.is_dir():
        print(f"ERROR: fixtures directory not found: {fixtures_dir}", file=sys.stderr)
        return 2

    args.out.mkdir(parents=True, exist_ok=True)
    out_dir = args.out.resolve()

    discovered, skipped_helpers = discover_fixtures(fixtures_dir)
    selected = discovered[: args.limit] if args.limit > 0 else discovered

    xelatex_version, xelatex_is_miktex = probe_tool_info("xelatex")
    lualatex_version, lualatex_is_miktex = probe_tool_info("lualatex")
    miktex_disable_installer = {
        "xelatex": bool(args.miktex_disable_installer or xelatex_is_miktex),
        "lualatex": bool(args.miktex_disable_installer or lualatex_is_miktex),
    }

    fixture_results: list[dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        future_map = {
            pool.submit(
                compile_and_audit,
                engine="xelatex",
                tex_file=tex_path,
                cwd=tex_path.parent,
                timeout_seconds=TIMEOUT_SECONDS,
                disable_installer=miktex_disable_installer["xelatex"],
            ): tex_path
            for tex_path in selected
        }
        for future in as_completed(future_map):
            tex_path = future_map[future]
            fixture_id, corpus, rel_path = fixture_metadata(fixtures_dir, tex_path)
            entry = future.result()
            fixture_results.append({
                "id": fixture_id,
                "corpus": corpus,
                "rel_path": rel_path,
                "source_sha256": sha256_file(tex_path),
                **entry,
            })

    fixture_results.sort(key=lambda item: item["rel_path"])
    lualatex_smoke = run_lualatex_smoke(
        disable_installer=miktex_disable_installer["lualatex"],
    )

    statuses = ("PASS", "FAIL_MISSING_PKG", "FAIL_TEX", "FAIL_PDF_AUDIT", "TIMEOUT")
    counts = {status: sum(1 for item in fixture_results if item["status"] == status) for status in statuses}
    missing_packages = sorted({
        item["missing_item"]
        for item in fixture_results
        if item["status"] == "FAIL_MISSING_PKG" and item["missing_item"]
    })
    nullfont_summary = summarize_nullfont(fixture_results)

    at4_examples: dict[str, Any] | None = None
    at4_ok = True
    if args.include_at4:
        try:
            at4_examples = compile_at4_examples(
                workspace,
                args.jobs,
                disable_installer=miktex_disable_installer["xelatex"],
            )
        except FileNotFoundError as exc:
            print(f"ERROR: {exc}", file=sys.stderr)
            return 2
        at4_ok = (
            at4_examples["selected_count"] > 0
            and at4_examples["counts"]["PASS"] == at4_examples["selected_count"]
        )

    ai88_audit: dict[str, Any] | None = None
    if args.ai88_audit:
        try:
            ai88_audit = run_ai88_audit(workspace)
        except (FileNotFoundError, ValueError) as exc:
            print(f"ERROR: {exc}", file=sys.stderr)
            return 2

    all_ok = (
        len(fixture_results) > 0
        and counts["PASS"] == len(fixture_results)
        and lualatex_smoke["status"] == "PASS"
        and at4_ok
    )

    report: dict[str, Any] = {
        "schema_version": 1,
        "schema": "tikzarium.shiny239-corpus.v1",
        "status": "PASS" if all_ok else "FAIL",
        "platform": sys.platform,
        "source_sha": args.source_sha,
        "workspace": str(workspace),
        "fixtures_root": str(fixtures_dir),
        "jobs": args.jobs,
        "limit": args.limit,
        "timeout_seconds": TIMEOUT_SECONDS,
        "xelatex_version": xelatex_version,
        "lualatex_version": lualatex_version,
        "miktex_disable_installer": miktex_disable_installer,
        "discovered_count": len(discovered),
        "skipped_helpers": skipped_helpers,
        "selected_count": len(fixture_results),
        "counts": counts,
        "missing_packages_summary": missing_packages,
        "nullfont_summary": nullfont_summary,
        "lualatex_smoke": lualatex_smoke,
        "fixtures": fixture_results,
    }
    if at4_examples is not None:
        report["at4_examples"] = at4_examples
    if ai88_audit is not None:
        report["ai88_audit"] = ai88_audit

    report_path = out_dir / "corpus-report.json"
    report_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    write_manifest_sha256(out_dir)

    summary_out: dict[str, Any] = {
        "status": report["status"],
        "selected_count": report["selected_count"],
        "counts": counts,
        "lualatex_smoke": lualatex_smoke["status"],
        "nullfont_real_glyph_ids": nullfont_summary["ids_with_real_glyphs"],
        "report": str(report_path),
    }
    if at4_examples is not None:
        summary_out["at4_counts"] = at4_examples["counts"]
    if ai88_audit is not None:
        summary_out["ai88_total"] = ai88_audit["total"]
        summary_out["ai88_packages_missing"] = ai88_audit["packages_missing"]
    print(json.dumps(summary_out, ensure_ascii=False))
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
