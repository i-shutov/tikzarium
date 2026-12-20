#!/usr/bin/env python3
"""Compile and audit every sample in fixtures/courses-tikz/registry.json via real tikzarium-cli.

Checks per sample:
  1. tikzarium-cli build <source.tex> <output.pdf> --log <log> exits 0
  2. Valid %PDF- header, non-empty PDF, pdfinfo Pages >= 1
  3. pdffonts reports all fonts embedded (emb == yes)
  4. pdftoppm -png -r 144 -singlefile produces a valid non-empty PNG
  5. Log contains 0 real missing glyphs in nullfont (stray punctuation tracked separately)
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from typing import Any

STRAY_PUNCT_CHARS = frozenset(";.,:0123456789pt \t-")
NULLFONT_RE = re.compile(
    r'Missing character:\s*There is no (.*?)(?: \((?:U\+|")[0-9A-Fa-f]{2,6}\))? in font nullfont!'
)
ERROR_LINE_RE = re.compile(r"(?:^!|^\S+:\d+:|Error:|fatal:|Undefined control sequence)", re.IGNORECASE)


def run_cmd(args: list[str], timeout: int = 90) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
            check=False,
        )
        return (
            proc.returncode,
            proc.stdout.decode("utf-8", errors="replace").replace("\r\n", "\n"),
            proc.stderr.decode("utf-8", errors="replace").replace("\r\n", "\n"),
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return -1, "", str(exc)


def analyze_nullfont(log_text: str) -> tuple[int, int, list[str]]:
    real_count = 0
    stray_count = 0
    samples: list[str] = []
    for m in NULLFONT_RE.finditer(log_text):
        ch = m.group(1)
        if ch == "^^I":
            ch = "\t"
        if ch and all(c in STRAY_PUNCT_CHARS for c in ch):
            stray_count += 1
        else:
            real_count += 1
            if ch and ch not in samples and len(samples) < 12:
                samples.append(ch)
    return real_count, stray_count, samples


def extract_error_excerpt(log_text: str, stderr: str) -> str:
    for line in (log_text + "\n" + stderr).splitlines():
        s = line.strip()
        if s and ERROR_LINE_RE.search(s):
            return s[:260]
    lines = [l.strip() for l in (stderr or log_text).splitlines() if l.strip()]
    return lines[-1][:260] if lines else "unknown failure"


def audit_one(
    sample: dict[str, Any],
    corpus_dir: Path,
    cli_bin: Path,
    work_root: Path,
    timeout: int,
) -> dict[str, Any]:
    sid = sample["id"]
    src = corpus_dir / sample["sample_path"]
    out_dir = work_root / sid
    out_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = out_dir / f"{sid}.pdf"
    log_path = out_dir / f"{sid}.log"
    png_base = out_dir / sid

    t0 = time.monotonic()
    rc, stdout, stderr = run_cmd(
        [
            str(cli_bin),
            "build",
            str(src),
            str(pdf_path),
            "--log",
            str(log_path),
        ],
        timeout=timeout,
    )
    elapsed_ms = int((time.monotonic() - t0) * 1000)
    log_text = log_path.read_text("utf-8", errors="replace") if log_path.is_file() else ""

    if rc != 0:
        return {
            "id": sid,
            "course": sample["course"],
            "sample_path": sample["sample_path"],
            "source_file": sample["source_file"],
            "status": "FAIL_BUILD",
            "exit_code": rc,
            "elapsed_ms": elapsed_ms,
            "pdf_bytes": 0,
            "pages": 0,
            "fonts_embedded": None,
            "font_count": 0,
            "png_bytes": 0,
            "nullfont_real": 0,
            "nullfont_stray": 0,
            "nullfont_samples": [],
            "error_excerpt": extract_error_excerpt(log_text, stderr or stdout),
        }

    if not pdf_path.is_file():
        return {
            "id": sid,
            "course": sample["course"],
            "sample_path": sample["sample_path"],
            "source_file": sample["source_file"],
            "status": "FAIL_NO_PDF",
            "exit_code": rc,
            "elapsed_ms": elapsed_ms,
            "pdf_bytes": 0,
            "pages": 0,
            "fonts_embedded": None,
            "font_count": 0,
            "png_bytes": 0,
            "nullfont_real": 0,
            "nullfont_stray": 0,
            "nullfont_samples": [],
            "error_excerpt": "PDF output missing after exit 0",
        }

    raw = pdf_path.read_bytes()
    if len(raw) == 0 or not raw.startswith(b"%PDF-"):
        return {
            "id": sid,
            "course": sample["course"],
            "sample_path": sample["sample_path"],
            "source_file": sample["source_file"],
            "status": "FAIL_BAD_PDF",
            "exit_code": rc,
            "elapsed_ms": elapsed_ms,
            "pdf_bytes": len(raw),
            "pages": 0,
            "fonts_embedded": None,
            "font_count": 0,
            "png_bytes": 0,
            "nullfont_real": 0,
            "nullfont_stray": 0,
            "nullfont_samples": [],
            "error_excerpt": "Invalid or empty PDF header",
        }

    # pdfinfo pages
    pages = 0
    info_rc, info_out, _ = run_cmd(["pdfinfo", str(pdf_path)], timeout=20)
    if info_rc == 0:
        m = re.search(r"(?m)^Pages:\s*(\d+)\s*$", info_out)
        if m:
            pages = int(m.group(1))

    # pdffonts embedded check (fail closed if pdffonts fails or rows cannot be parsed)
    fonts_rc, fonts_out, fonts_err = run_cmd(["pdffonts", str(pdf_path)], timeout=20)
    fonts_embedded: bool | None = None
    font_count = 0
    font_check_error = ""
    if fonts_rc != 0:
        font_check_error = f"pdffonts rc={fonts_rc}: {fonts_err[:120]}"
    else:
        rows = [l for l in fonts_out.splitlines()[2:] if l.strip()]
        font_count = len(rows)
        if not rows:
            fonts_embedded = True
        else:
            emb_flags = []
            for row in rows:
                parts = row.split()
                yn = [tok for tok in parts if tok in ("yes", "no")]
                if len(yn) >= 3:
                    emb_flags.append(yn[-3] == "yes")
            if len(emb_flags) != len(rows):
                font_check_error = f"pdffonts unparseable rows: parsed {len(emb_flags)}/{len(rows)}"
            else:
                fonts_embedded = all(emb_flags)

    # pdftoppm PNG rasterization check
    ppm_rc, _, ppm_err = run_cmd(
        ["pdftoppm", "-png", "-r", "144", "-f", "1", "-l", "1", "-singlefile", str(pdf_path), str(png_base)],
        timeout=30,
    )
    png_path = Path(f"{png_base}.png")
    png_bytes = png_path.stat().st_size if png_path.is_file() else 0
    png_ok = ppm_rc == 0 and png_bytes > 0 and png_path.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"

    null_real, null_stray, null_samples = analyze_nullfont(log_text + "\n" + stderr)

    status = "PASS"
    err = ""
    if pages < 1:
        status = "FAIL_PDFINFO"
        err = f"pdfinfo pages={pages}"
    elif not png_ok:
        status = "FAIL_RASTER"
        err = f"pdftoppm rc={ppm_rc} bytes={png_bytes} {ppm_err[:120]}"
    elif font_check_error:
        status = "FAIL_FONT_CHECK"
        err = font_check_error
    elif fonts_embedded is False:
        status = "FAIL_FONT_UNEMBEDDED"
        err = "One or more fonts not embedded in PDF"
    elif null_real > 0:
        status = "FAIL_MISSING_GLYPHS"
        err = f"Missing real glyphs in nullfont: {null_samples}"

    return {
        "id": sid,
        "course": sample["course"],
        "sample_path": sample["sample_path"],
        "source_file": sample["source_file"],
        "status": status,
        "exit_code": rc,
        "elapsed_ms": elapsed_ms,
        "pdf_bytes": len(raw),
        "pages": pages,
        "fonts_embedded": fonts_embedded,
        "font_count": font_count,
        "png_bytes": png_bytes,
        "nullfont_real": null_real,
        "nullfont_stray": null_stray,
        "nullfont_samples": null_samples,
        "error_excerpt": err,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Compile and audit courses-tikz corpus via tikzarium-cli")
    parser.add_argument("--corpus-dir", type=Path, default=Path("fixtures/courses-tikz"))
    parser.add_argument("--cli-bin", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--jobs", type=int, default=6)
    parser.add_argument("--timeout", type=int, default=90)
    parser.add_argument("--only-ids", type=Path, default=None, help="Optional newline-separated file of sample IDs")
    args = parser.parse_args()

    registry = json.loads((args.corpus_dir / "registry.json").read_text("utf-8"))
    samples = registry["samples"]
    if args.only_ids is not None:
        allow = {l.strip() for l in args.only_ids.read_text("utf-8").splitlines() if l.strip()}
        samples = [s for s in samples if s["id"] in allow]

    args.out.parent.mkdir(parents=True, exist_ok=True)
    t_start = time.monotonic()
    results: list[dict[str, Any]] = []

    with tempfile.TemporaryDirectory(prefix="tz-courses-qa-") as td:
        work_root = Path(td)
        with ThreadPoolExecutor(max_workers=max(1, min(args.jobs, 6))) as pool:
            futs = [
                pool.submit(audit_one, s, args.corpus_dir, args.cli_bin, work_root, args.timeout)
                for s in samples
            ]
            done = 0
            for fut in as_completed(futs):
                res = fut.result()
                results.append(res)
                done += 1
                if done % 50 == 0 or res["status"] != "PASS":
                    tag = "OK" if res["status"] == "PASS" else f"{res['status']}: {res['error_excerpt'][:120]}"
                    print(f"[{done}/{len(samples)}] {res['id']} -> {tag}", flush=True)

    results.sort(key=lambda r: r["id"])
    passed = sum(1 for r in results if r["status"] == "PASS")
    failed = [r for r in results if r["status"] != "PASS"]
    total_s = round(time.monotonic() - t_start, 2)

    by_status: dict[str, int] = {}
    for r in results:
        by_status[r["status"]] = by_status.get(r["status"], 0) + 1

    report = {
        "total": len(results),
        "passed": passed,
        "failed": len(failed),
        "elapsed_seconds": total_s,
        "by_status": by_status,
        "results": results,
    }
    args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"\nSUMMARY: passed={passed}/{len(results)} failed={len(failed)} elapsed={total_s}s by_status={by_status}")
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
