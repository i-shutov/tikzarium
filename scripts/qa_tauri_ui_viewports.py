#!/usr/bin/env python3
"""Observe a production Tauri binary across multiple X11 viewports; not full GUI/scientific acceptance."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

DEFAULT_VIEWPORTS = "1180x680,1366x768,1024x640"
VIEWPORT_RE = re.compile(r"^([1-9][0-9]*)x([1-9][0-9]*)$")


def run(*args: str) -> str:
    return subprocess.check_output(args, text=True, timeout=10).strip()


def parse_viewports(spec: str) -> list[tuple[int, int]]:
    items = [part.strip() for part in spec.split(",")]
    if not spec.strip() or any(not item for item in items):
        raise ValueError(f"Malformed --viewports specification: {spec!r}")
    viewports: list[tuple[int, int]] = []
    for item in items:
        match = VIEWPORT_RE.fullmatch(item)
        if match is None:
            raise ValueError(f"Invalid viewport {item!r}; expected WIDTHxHEIGHT with positive integers")
        viewports.append((int(match.group(1)), int(match.group(2))))
    return viewports


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--source-sha", required=True)
    parser.add_argument("--viewports", default=DEFAULT_VIEWPORTS)
    args = parser.parse_args()
    try:
        viewports = parse_viewports(args.viewports)
    except ValueError as error:
        parser.error(str(error))

    app = args.app.resolve(strict=True)
    args.out.mkdir(parents=True, exist_ok=False)
    report: dict[str, object] = {
        "schema_version": 1,
        "status": "NOT_RUN",
        "source_sha": args.source_sha,
        "platform": "HOSTED_LINUX_X11",
        "desktop": "1366x768",
        "manual_review": "NOT_RUN",
        "scientific_acceptance": "NOT_ESTABLISHED",
        "physical_win10_ime_dpi": "NOT_RUN",
        "subagents_launched": 0,
        "viewports": [],
    }
    process = None
    try:
        assert len(args.source_sha) == 40 and all(c in "0123456789abcdef" for c in args.source_sha)
        with (args.out / "application.log").open("wb") as output:
            process = subprocess.Popen(
                [str(app)],
                stdout=output,
                stderr=subprocess.STDOUT,
                env={**os.environ, "GDK_BACKEND": "x11"},
            )
            report["pid"] = process.pid
            window = None
            for _ in range(100):
                if process.poll() is not None:
                    raise RuntimeError(f"Tauri exited before window: {process.returncode}")
                try:
                    windows = run(
                        "xdotool", "search", "--onlyvisible", "--pid", str(process.pid), "--name", "TikZarium"
                    )
                    if windows:
                        window = windows.splitlines()[0]
                        break
                except subprocess.CalledProcessError:
                    pass
                time.sleep(0.3)
            if window is None:
                raise RuntimeError("No visible owned Tauri window within bounded startup interval")

            exe = Path(f"/proc/{process.pid}/exe").resolve(strict=True)
            assert exe == app, (exe, app)
            report.update({
                "window_id": window,
                "title": run("xdotool", "getwindowname", window),
                "observed_executable": str(exe),
                "executable_sha256": hashlib.sha256(exe.read_bytes()).hexdigest(),
            })

            recorded_viewports: list[dict[str, object]] = []
            for width, height in viewports:
                subprocess.run(
                    ["wmctrl", "-ir", hex(int(window)), "-e", f"0,0,0,{width},{height}"],
                    check=True,
                    timeout=10,
                )
                time.sleep(2.0)  # Rendering observation settle, not a human latency measurement.
                geometry = run("xwininfo", "-id", window)
                filename = f"viewport-{width}x{height}.original.png"
                screenshot_path = args.out / filename
                subprocess.run(
                    ["import", "-window", "root", str(screenshot_path)],
                    check=True,
                    timeout=15,
                )
                assert process.poll() is None, f"Tauri exited during {width}x{height} capture"
                recorded_viewports.append({
                    "requested": f"{width}x{height}",
                    "filename": filename,
                    "sha256": hashlib.sha256(screenshot_path.read_bytes()).hexdigest(),
                    "geometry": geometry,
                })
            report["viewports"] = recorded_viewports

            report["status"] = "HOSTED_TAURI_VIEWPORTS_OBSERVED_REQUIRES_VISUAL_REVIEW"
            subprocess.run(["wmctrl", "-ic", hex(int(window))], check=True, timeout=10)
            try:
                report["close_exit_code"] = process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                report["close_exit_code"] = "TIMEOUT_HARNESS_CLEANUP"
    except Exception as error:
        report["status"] = "FAIL"
        report["error"] = repr(error)
        raise
    finally:
        if process is not None and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
            report["harness_cleanup"] = True
        report["files"] = {
            p.name: hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(args.out.iterdir())
            if p.is_file() and p.name != "viewports-report.json"
        }
        (args.out / "viewports-report.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )


if __name__ == "__main__":
    main()
