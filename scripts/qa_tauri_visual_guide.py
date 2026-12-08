#!/usr/bin/env python3
"""Capture 8-shot Tauri Visual Guide PNGs on hosted Linux X11 (Xvfb/Openbox); not Win10 acceptance."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
from typing import Any

DEFAULT_SETTLE_SECONDS = 1.5
DEFAULT_XDOTOOL_TIMEOUT = 10.0
DEFAULT_SCREEN_GEOMETRY = "1920x1080"
SHA40_RE = re.compile(r"^[0-9a-fA-F]{40}$")
XWD_HEADER_STRUCT = struct.Struct(">25I")
XWD_COLOR_SIZE = 12


def parse_source_sha(raw: str) -> str:
    if not SHA40_RE.fullmatch(raw):
        raise argparse.ArgumentTypeError(f"--source-sha must be 40 hex chars, got {raw!r}")
    return raw.lower()


def parse_nonneg_float(raw: str) -> float:
    try:
        value = float(raw)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"Invalid float: {raw!r}") from exc
    if value < 0:
        raise argparse.ArgumentTypeError(f"Value must be >= 0, got {value}")
    return value


def parse_pos_float(raw: str) -> float:
    try:
        value = float(raw)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"Invalid float: {raw!r}") from exc
    if value <= 0:
        raise argparse.ArgumentTypeError(f"Value must be > 0, got {value}")
    return value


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


def run_cmd(
    *args: str,
    env: dict[str, str] | None = None,
    timeout: float = 10.0,
) -> str:
    return subprocess.check_output(args, env=env, text=True, timeout=timeout).strip()


def find_free_display(preferred: int = 99) -> str:
    for disp_num in range(preferred, preferred + 32):
        lock_file = Path(f"/tmp/.X{disp_num}-lock")
        sock_file = Path(f"/tmp/.X11-unix/X{disp_num}")
        if not lock_file.exists() and not sock_file.exists():
            return f":{disp_num}"
    return f":{preferred}"


def wait_for_x11(display: str, env: dict[str, str], timeout: float = 10.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        proc = subprocess.run(
            ["xwininfo", "-root"],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=3,
            check=False,
        )
        if proc.returncode == 0:
            return
        time.sleep(0.1)
    raise RuntimeError(f"X11 display {display} did not become ready within {timeout}s")


def wait_for_wm(env: dict[str, str], timeout: float = 5.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        proc = subprocess.run(
            ["wmctrl", "-m"],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=3,
            check=False,
        )
        if proc.returncode == 0:
            return
        time.sleep(0.1)
    raise RuntimeError(f"Openbox window manager did not become ready within {timeout}s")


def resolve_xwd_raw_mode(
    bits_per_pixel: int,
    byte_order: int,
    red_mask: int,
    green_mask: int,
    blue_mask: int,
) -> str:
    if bits_per_pixel == 32:
        if byte_order == 0:
            if (red_mask, green_mask, blue_mask) == (0x00FF0000, 0x0000FF00, 0x000000FF):
                return "BGRX"
            if (red_mask, green_mask, blue_mask) == (0x000000FF, 0x0000FF00, 0x00FF0000):
                return "RGBX"
        else:
            if (red_mask, green_mask, blue_mask) == (0x00FF0000, 0x0000FF00, 0x000000FF):
                return "XRGB"
            if (red_mask, green_mask, blue_mask) == (0xFF000000, 0x00FF0000, 0x0000FF00):
                return "RGBX"
    elif bits_per_pixel == 24:
        if byte_order == 0:
            return "BGR" if red_mask == 0xFF0000 else "RGB"
        return "RGB" if red_mask == 0xFF0000 else "BGR"
    raise ValueError(
        f"Unsupported XWD pixel layout: bpp={bits_per_pixel}, order={byte_order}, "
        f"masks=({hex(red_mask)}, {hex(green_mask)}, {hex(blue_mask)})"
    )


def xwd_bytes_to_png(xwd_data: bytes, png_path: Path) -> tuple[int, int]:
    try:
        from PIL import Image
    except ImportError as exc:
        raise RuntimeError("Pillow (PIL) is required to convert XWD dumps to PNG") from exc

    if len(xwd_data) < XWD_HEADER_STRUCT.size:
        raise ValueError(f"Truncated XWD header: {len(xwd_data)} bytes")

    fields = XWD_HEADER_STRUCT.unpack_from(xwd_data, 0)
    header_size = fields[0]
    file_version = fields[1]
    pixmap_format = fields[2]
    width = fields[4]
    height = fields[5]
    byte_order = fields[7]
    bits_per_pixel = fields[11]
    bytes_per_line = fields[12]
    red_mask = fields[14]
    green_mask = fields[15]
    blue_mask = fields[16]
    ncolors = fields[19]

    if file_version != 7:
        raise ValueError(f"Unsupported XWD file version: {file_version}")
    if pixmap_format != 2:
        raise ValueError(f"Unsupported XWD pixmap format: {pixmap_format} (expected ZPixmap=2)")
    if width <= 0 or height <= 0:
        raise ValueError(f"Invalid XWD dimensions: {width}x{height}")

    pixel_offset = header_size + ncolors * XWD_COLOR_SIZE
    needed = pixel_offset + height * bytes_per_line
    if len(xwd_data) < needed:
        raise ValueError(f"Truncated XWD pixel data: got {len(xwd_data)}, expected >= {needed}")

    raw_mode = resolve_xwd_raw_mode(bits_per_pixel, byte_order, red_mask, green_mask, blue_mask)
    pixel_data = xwd_data[pixel_offset:needed]
    image = Image.frombytes("RGB", (width, height), pixel_data, "raw", raw_mode, bytes_per_line, 1)
    image.save(png_path, format="PNG")
    return width, height


def capture_root_png(png_path: Path, env: dict[str, str], timeout: float = 15.0) -> tuple[int, int]:
    if shutil.which("xwd") is not None:
        with tempfile.TemporaryDirectory(prefix="tz-xwd-") as tmp_dir:
            xwd_path = Path(tmp_dir) / "root.xwd"
            subprocess.run(
                ["xwd", "-root", "-silent", "-out", str(xwd_path)],
                env=env,
                check=True,
                timeout=timeout,
            )
            return xwd_bytes_to_png(xwd_path.read_bytes(), png_path)

    if shutil.which("import") is not None:
        from PIL import Image

        subprocess.run(
            ["import", "-window", "root", str(png_path)],
            env=env,
            check=True,
            timeout=timeout,
        )
        with Image.open(png_path) as img:
            return img.size

    raise RuntimeError("Neither xwd nor ImageMagick import is available on PATH")


def query_desktop_size(env: dict[str, str]) -> str:
    try:
        root_info = run_cmd("xwininfo", "-root", env=env, timeout=5.0)
    except (OSError, subprocess.SubprocessError):
        return DEFAULT_SCREEN_GEOMETRY
    w_match = re.search(r"Width:\s*(\d+)", root_info)
    h_match = re.search(r"Height:\s*(\d+)", root_info)
    if w_match and h_match:
        return f"{w_match.group(1)}x{h_match.group(1)}"
    return DEFAULT_SCREEN_GEOMETRY


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", "--app", dest="binary", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--source-sha", type=parse_source_sha, required=True)
    parser.add_argument("--settle-seconds", type=parse_nonneg_float, default=DEFAULT_SETTLE_SECONDS)
    parser.add_argument("--xdotool-timeout", type=parse_pos_float, default=DEFAULT_XDOTOOL_TIMEOUT)
    parser.add_argument("--display", default="")
    args = parser.parse_args()

    binary = args.binary.resolve(strict=True)
    args.out.mkdir(parents=True, exist_ok=True)
    out_dir = args.out.resolve()

    report: dict[str, Any] = {
        "schema_version": 1,
        "schema": "tikzarium.tauri-visual-guide.v1",
        "status": "NOT_RUN",
        "source_sha": args.source_sha,
        "platform": "HOSTED_LINUX_X11",
        "desktop": DEFAULT_SCREEN_GEOMETRY,
        "manual_review": "NOT_RUN",
        "scientific_acceptance": "NOT_ESTABLISHED",
        "physical_win10_ime_dpi": "NOT_RUN",
        "subagents_launched": 0,
        "binary": str(binary),
        "executable_sha256": sha256_file(binary),
        "settle_seconds": args.settle_seconds,
        "xdotool_timeout": args.xdotool_timeout,
        "shots": [],
    }

    xvfb_proc: subprocess.Popen[bytes] | None = None
    openbox_proc: subprocess.Popen[bytes] | None = None
    app_proc: subprocess.Popen[bytes] | None = None

    try:
        x11_env = {
            **os.environ,
            "GDK_BACKEND": "x11",
            "LIBGL_ALWAYS_SOFTWARE": os.environ.get("LIBGL_ALWAYS_SOFTWARE", "1"),
            "WEBKIT_DISABLE_DMABUF_RENDERER": os.environ.get("WEBKIT_DISABLE_DMABUF_RENDERER", "1"),
        }

        requested_display = args.display.strip() or os.environ.get("DISPLAY", "").strip()
        if not requested_display:
            requested_display = find_free_display(99)
            xvfb_log = (out_dir / "xvfb.log").open("wb")
            try:
                xvfb_proc = subprocess.Popen(
                    [
                        "Xvfb",
                        requested_display,
                        "-screen",
                        "0",
                        f"{DEFAULT_SCREEN_GEOMETRY}x24",
                        "+extension",
                        "GLX",
                        "+render",
                        "-noreset",
                    ],
                    stdout=xvfb_log,
                    stderr=subprocess.STDOUT,
                )
            finally:
                xvfb_log.close()
            x11_env["DISPLAY"] = requested_display
            wait_for_x11(requested_display, x11_env, timeout=10.0)
        else:
            x11_env["DISPLAY"] = requested_display
            wait_for_x11(requested_display, x11_env, timeout=5.0)

        report["display"] = requested_display
        report["desktop"] = query_desktop_size(x11_env)

        wm_ready = (
            subprocess.run(
                ["wmctrl", "-m"],
                env=x11_env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=3,
                check=False,
            ).returncode
            == 0
        )
        if not wm_ready:
            ob_log = (out_dir / "openbox.log").open("wb")
            try:
                openbox_proc = subprocess.Popen(
                    ["openbox", "--sm-disable"],
                    env=x11_env,
                    stdout=ob_log,
                    stderr=subprocess.STDOUT,
                )
            finally:
                ob_log.close()
            wait_for_wm(x11_env, timeout=5.0)

        with (out_dir / "application.log").open("wb") as app_log:
            app_proc = subprocess.Popen(
                [str(binary)],
                stdout=app_log,
                stderr=subprocess.STDOUT,
                env=x11_env,
            )
            report["pid"] = app_proc.pid

            window: str | None = None
            for _ in range(100):
                if app_proc.poll() is not None:
                    raise RuntimeError(f"Tauri exited before window: {app_proc.returncode}")
                try:
                    windows = run_cmd(
                        "xdotool",
                        "search",
                        "--onlyvisible",
                        "--pid",
                        str(app_proc.pid),
                        "--name",
                        "TikZarium",
                        env=x11_env,
                        timeout=args.xdotool_timeout,
                    )
                    if windows:
                        window = windows.splitlines()[0]
                        break
                except subprocess.CalledProcessError:
                    pass
                time.sleep(0.3)

            if window is None:
                raise RuntimeError("No visible owned Tauri window within bounded startup interval")

            exe = Path(f"/proc/{app_proc.pid}/exe").resolve(strict=True)
            assert exe == binary, (exe, binary)
            report.update({
                "window_id": window,
                "title": run_cmd("xdotool", "getwindowname", window, env=x11_env, timeout=args.xdotool_timeout),
                "observed_executable": str(exe),
                "executable_sha256": sha256_file(exe),
            })

            hex_wid = hex(int(window))

            def resize_and_settle(width: int, height: int) -> None:
                subprocess.run(
                    ["wmctrl", "-ir", hex_wid, "-e", f"0,0,0,{width},{height}"],
                    env=x11_env,
                    check=True,
                    timeout=10,
                )
                time.sleep(args.settle_seconds)

            def focus_window() -> None:
                subprocess.run(
                    ["xdotool", "windowactivate", "--sync", window],
                    env=x11_env,
                    check=True,
                    timeout=args.xdotool_timeout,
                )

            def press_key(key_spec: str) -> None:
                subprocess.run(
                    ["xdotool", "key", "--clearmodifiers", key_spec],
                    env=x11_env,
                    check=True,
                    timeout=args.xdotool_timeout,
                )

            def record_shot(index: int, stem: str, width: int, height: int, action: str) -> None:
                assert app_proc is not None and app_proc.poll() is None, f"Tauri exited before shot {stem}"
                geometry = run_cmd("xwininfo", "-id", window, env=x11_env, timeout=10.0)
                filename = f"{stem}.original.png"
                shot_path = out_dir / filename
                img_w, img_h = capture_root_png(shot_path, env=x11_env, timeout=15.0)
                assert app_proc.poll() is None, f"Tauri exited during shot {stem}"
                report["shots"].append({
                    "index": index,
                    "stem": stem,
                    "filename": filename,
                    "requested_viewport": f"{width}x{height}",
                    "action": action,
                    "sha256": sha256_file(shot_path),
                    "bytes": shot_path.stat().st_size,
                    "image_size": f"{img_w}x{img_h}",
                    "geometry": geometry,
                })

            # Shot 1: default 1180x680
            resize_and_settle(1180, 680)
            record_shot(1, "01-studio-default-1180x680", 1180, 680, "resize 1180x680")

            # Shot 2: wide 1366x768
            resize_and_settle(1366, 768)
            record_shot(2, "02-studio-wide-1366x768", 1366, 768, "resize 1366x768")

            # Shot 3: FHD 1920x1080
            resize_and_settle(1920, 1080)
            record_shot(3, "03-studio-fhd-1920x1080", 1920, 1080, "resize 1920x1080")

            # Shot 4: compact 1024x640
            resize_and_settle(1024, 640)
            record_shot(4, "04-studio-compact-1024x640", 1024, 640, "resize 1024x640")

            # Shot 5: editor Find/Replace bar at 1180x680
            resize_and_settle(1180, 680)
            focus_window()
            press_key("ctrl+f")
            time.sleep(args.settle_seconds)
            record_shot(5, "05-editor-search-1180x680", 1180, 680, "resize 1180x680 + focus + ctrl+f")

            # Shot 6: Command Palette at 1180x680
            focus_window()
            press_key("Escape")
            time.sleep(0.4)
            press_key("ctrl+k")
            time.sleep(args.settle_seconds)
            record_shot(6, "06-command-palette-1180x680", 1180, 680, "Escape + 0.4s + ctrl+k")

            # Shot 7: Contextual F1 Help Inspector at 1180x680
            focus_window()
            press_key("Escape")
            time.sleep(0.4)
            press_key("F1")
            time.sleep(args.settle_seconds)
            record_shot(7, "07-f1-help-inspector-1180x680", 1180, 680, "Escape + 0.4s + F1")

            # Shot 8: PDF Manual Reader (Shift+F1) at 1180x680
            focus_window()
            press_key("shift+F1")
            time.sleep(args.settle_seconds)
            record_shot(8, "08-manual-reader-1180x680", 1180, 680, "shift+F1")

            press_key("Escape")
            time.sleep(0.2)

            report["status"] = "HOSTED_LINUX_X11_VISUAL_GUIDE_NOT_WIN10"
            subprocess.run(["wmctrl", "-ic", hex_wid], env=x11_env, check=True, timeout=10)
            try:
                report["close_exit_code"] = app_proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                report["close_exit_code"] = "TIMEOUT_HARNESS_CLEANUP"
    except Exception as error:
        report["status"] = "FAIL"
        report["error"] = repr(error)
        raise
    finally:
        for proc, label in (
            (app_proc, "harness_cleanup"),
            (openbox_proc, "openbox_cleanup"),
            (xvfb_proc, "xvfb_cleanup"),
        ):
            if proc is not None and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)
                if label == "harness_cleanup":
                    report["harness_cleanup"] = True

        report_path = out_dir / "visual-guide-report.json"
        report["files"] = {
            p.relative_to(out_dir).as_posix(): sha256_file(p)
            for p in sorted(out_dir.rglob("*"), key=lambda item: item.relative_to(out_dir).as_posix())
            if p.is_file() and p.name not in ("visual-guide-report.json", "manifest.sha256")
        }
        report_path.write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
            newline="\n",
        )
        write_manifest_sha256(out_dir)

    print(
        json.dumps(
            {
                "status": report["status"],
                "shots": len(report["shots"]),
                "close_exit_code": report.get("close_exit_code"),
                "report": str(out_dir / "visual-guide-report.json"),
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
