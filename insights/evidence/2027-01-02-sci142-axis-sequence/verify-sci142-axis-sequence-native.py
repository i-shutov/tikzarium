#!/usr/bin/env python3
"""Verify exact native SC-PLOT-004 source states, Build provenance, and PDF geometry."""

import argparse
from hashlib import sha256
from io import BytesIO
import json
import ntpath
from pathlib import Path, PurePosixPath
import re
import stat
import struct
import sys
import zipfile

import pymupdf as pdf


HERE = Path(__file__).resolve().parent
REFERENCE_SHA256 = "8b5fc62e468a794f1452cf8e7fb390413764a0e7715d5ca7752c2efb67400694"
KEY = "SV-AXIS_SEQUENCE"
BP_PER_CM = 72 / 2.54
PDF_TOLERANCE_BP = .04
PHASES = ("before", "edited", "undo")
PNG_HEADER = b"\x89PNG\r\n\x1a\n"
CLEANUP = {"task_result": 0, "port_open": False, "task_registered": False}
ENGINE = "tz_render_pdf_underlay"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return sha256(data).hexdigest()


def read_json(data):
    return json.loads(data.decode("utf-8-sig"))


def json_bytes(data):
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()


def checked_receipt(data):
    receipt = read_json(data)
    expected = {key: receipt[key] for key in ("source_sha", "source_archive_sha256", "frontend_sha256")}
    expected["exe_sha256"] = receipt.get("exe_sha256", receipt.get("app_sha256", ""))
    if receipt.get("app_sha256") is not None:
        require(receipt["app_sha256"] == expected["exe_sha256"], "Build receipt EXE hashes disagree")
    for key, value in expected.items():
        size = 40 if key == "source_sha" else 64
        require(isinstance(value, str) and re.fullmatch(rf"[0-9a-f]{{{size}}}", value),
                f"Expected a lowercase {size}-digit {key} in the exact build receipt")
    return expected


def checked_zip(archive):
    seen = set()
    size = 0
    for item in archive.infolist():
        name = item.filename
        path = PurePosixPath(name)
        require(name and not path.is_absolute() and ".." not in path.parts
                and "\\" not in name and ":" not in name,
                f"Unexpected ZIP member pathname {name!r}")
        require(not stat.S_ISLNK(item.external_attr >> 16), f"Symlink ZIP entry {name!r}")
        normalized = path.as_posix().casefold()
        require(normalized not in seen, f"Duplicate ZIP member pathname {name!r}")
        seen.add(normalized)
        size += item.file_size
        require(size <= 128 * 1024 * 1024, "Unexpectedly large native archive")
    corrupt = archive.testzip()
    require(corrupt is None, f"ZIP CRC mismatch for {corrupt}")
    return {item.filename for item in archive.infolist() if not item.is_dir()}


def windows_path(path, cwd=None):
    value = path.strip().strip('"').replace("/", "\\")
    if value.startswith("\\\\?\\UNC\\"):
        value = "\\\\" + value[8:]
    elif value.startswith("\\\\?\\"):
        value = value[4:]
    if cwd is not None and not ntpath.isabs(value):
        value = ntpath.join(cwd, value)
    return ntpath.normcase(ntpath.normpath(value))


def png_dimensions(data):
    require(len(data) > 24 and data.startswith(PNG_HEADER)
            and data[8:16] == b"\x00\x00\x00\rIHDR", "Invalid PNG header")
    dimensions = list(struct.unpack(">II", data[16:24]))
    require(all(side > 1 for side in dimensions), "Invalid PNG dimensions")
    return dimensions


def check_provenance(archive, report, expected):
    provenance = read_json(archive.read("PROVENANCE.json"))
    launch = read_json(archive.read("launch.json"))
    require(launch == report["launch"], "Launcher and report metadata disagree")
    require(report["sourceSha"] == launch["sourceSha"] == provenance["source_sha"] == expected["source_sha"],
            "Source commit mismatch")
    require(provenance["source_archive_sha256"] == expected["source_archive_sha256"], "Source archive mismatch")
    require(launch["frontendSha256"] == provenance["frontend_sha256"] == expected["frontend_sha256"],
            "Frontend bundle mismatch")
    require(launch["exeSha256"] == provenance["app_sha256"] == expected["exe_sha256"]
            and launch["additionalExeHashVerified"] is True, "Exact EXE receipt mismatch")
    require(provenance["profile"] == launch["builtProfile"] == "dev/custom-protocol"
            and provenance["cargo_exit"] == 0, "Unexpected profile or unsuccessful compile")
    require(ntpath.basename(launch["exe"]).casefold() == "tikzarium-studio-tauri.exe",
            "Wrong executable name")
    require(re.fullmatch(r"Microsoft Windows 11\b.*", launch["os"])
            and str(launch["build"]).isdigit()
            and int(launch["build"]) >= 22000 and launch["session"] > 0,
            "Expected an interactive Windows 11 session")
    webview = report["webview"]
    require(webview["url"] in ("http://tauri.localhost/", "https://tauri.localhost/")
            and re.fullmatch(r"(?:Edg|Chrome)/[0-9.]+", webview["browser"])
            and webview["viewport"] == [1440, 900], "Expected the native Tauri WebView2")
    require(read_json(archive.read("cleanup.json")) == CLEANUP, "Windows process/task cleanup did not pass")
    require(archive.read("exit-code.txt").decode("utf-8-sig").strip() == "0", "Harness returned a failure")
    compiler_temp = windows_path(launch["compilerTemp"])
    profile, leaf = ntpath.split(compiler_temp)
    require(ntpath.isabs(compiler_temp) and leaf == "recorder-temp"
            and ntpath.basename(profile) == "webview-profile", "Unexpected compiler sandbox temp path")
    return {"os": launch["os"], "build": launch["build"], "webview": webview["browser"],
            "pid": launch["launchPid"], "compilerTemp": compiler_temp, "run": ntpath.dirname(profile)}


def verify_recorder(archive, prefix, build, item, environment):
    key = item["key"]
    raw = archive.read(prefix + ".fls")
    recorder = build["recorder"]
    require(recorder and digest(raw) == recorder["sha256"], f"{prefix}: original recorder hash mismatch")
    lines = raw.decode("utf-8-sig", errors="replace").splitlines()
    pwd = next((line[4:] for line in lines if line.startswith("PWD ")), None)
    require(pwd and ntpath.isabs(windows_path(pwd)), f"{prefix}: malformed recorder PWD")
    cwd = windows_path(pwd)
    project = windows_path(ntpath.join("projects", key), environment["run"])
    inputs = {windows_path(line[6:], cwd) for line in lines if line.startswith("INPUT ")}
    filenames = {f"{key}.tex", *item["dependencies"]}
    expected = {windows_path(name, project) for name in filenames}
    project_inputs = {name for name in inputs if name.startswith(project + "\\")}
    require(set(recorder["projectInputs"]) == filenames and project_inputs == expected,
            f"{prefix}: recorder omitted or added a project input")
    require(any(ntpath.basename(name) == "xelatex.fmt" for name in inputs), f"{prefix}: missing XeLaTeX format")
    job = recorder["job"]
    require(job == ntpath.basename(job) and job.endswith(".fls"), f"{prefix}: invalid recorder job")
    job_stem = ntpath.splitext(job)[0].casefold()
    outputs = {windows_path(line[7:], cwd) for line in lines if line.startswith("OUTPUT ")}
    private_outputs = {path for path in outputs if path.startswith(environment["compilerTemp"] + "\\")
                       and ntpath.basename(ntpath.dirname(path)) == "out"}
    pdf_evidence = recorder["pdfEvidence"]
    require(pdf_evidence in ("recorder-output", "same-job-pdf-header", "correlated-positive-native-ipc"),
            f"{prefix}: unexpected recorder PDF evidence")
    suffix = ".pdf" if pdf_evidence == "recorder-output" else ".log"
    job_dirs = {ntpath.dirname(path) for path in private_outputs if ntpath.basename(path) == job_stem + suffix}
    require(len(job_dirs) == 1, f"{prefix}: recorder does not identify a unique isolated output job")
    return {"status": "PASS", "sha256": recorder["sha256"], "job": job, "job_directory": job_dirs.pop(),
            "pdfEvidence": pdf_evidence, "projectInputs": sorted(filenames)}


def verify_staged_picker(evidence, ticket, environment, item):
    key = item["key"]
    expected_path = windows_path(ntpath.join("projects", key, key + ".tex"), environment["run"])
    receipt = evidence["nativeOpen"]
    require(evidence["method"] == "staged-picker-path-only" and evidence["pickerCommand"] == "plugin:dialog|open"
            and evidence["studioPid"] == environment["pid"] and evidence["error"] is None
            and evidence["injectedPickerResults"] == 1 and evidence["observedNativeOpens"] == 1,
            f"{key}: expected one supplied picker path and one native Open")
    require(ticket == {"expectedPath": evidence["stagedPath"], "picked": 1, "opened": 1,
                       "receipt": receipt, "error": None}, f"{key}: staged-picker trace disagrees with reported Open")
    require(receipt["command"] == "tz_open_document" and receipt["responseStatus"] == 200
            and receipt["responseKind"] == "ok" and re.fullmatch(r"native-\d+", receipt["requestedDocId"])
            and receipt["requestedDocId"] == receipt["responseDocId"] and receipt["filename"] == key + ".tex"
            and receipt["sourceSha256"] == item["sha256"] and receipt["lineEnding"] == "CRLF",
            f"{key}: genuine Rust Open receipt does not identify this fixture")
    require(all(windows_path(path) == expected_path for path in
                (evidence["stagedPath"], receipt["requestedPath"], receipt["responsePath"])),
            f"{key}: native Open used a different project path")
    return evidence


def retryable_build_reason(diagnostic):
    if diagnostic == "TeX engine exceeded timeout of 45s":
        return "tex-timeout-45s"
    if isinstance(diagnostic, str) and re.fullmatch(
        r"(?:Cannot verify TeX engine distribution at [^\r\n]+[\\/]xelatex\.exe: )?"
        r"External tool discovery child exceeded its deadline; offline build refused", diagnostic
    ):
        return "engine-discovery-deadline"
    return None


def build_ipc_by_phase(report, phase_ids):
    policy = report.get("buildRetryPolicy")
    if policy is None:
        require("buildRetries" not in report, "A legacy proof cannot declare retries")
        events = [event for event in report["nativeIpc"] if event["command"] == ENGINE and "sourceDigest" in event]
        require(len(events) == len(phase_ids), "Unexpected number of native renderer responses")
        return list(zip(events, [[] for _ in phase_ids]))

    require(policy == "exact-native-tex-failures-v1" and isinstance(report["buildRetries"], list),
            "Unknown native Build retry policy")
    expected_records = report["buildRetries"]
    events = [(index, event) for index, event in enumerate(report["nativeIpc"]) if event["command"] == ENGINE]
    ordinal = 0
    observed_records, per_phase = [], []
    for phase in phase_ids:
        build = report["phases"][phase]
        records = []
        while ordinal < len(events):
            ipc_index, event = events[ordinal]
            ordinal += 1
            require(event["sourceDigest"] == build["sourceSha256"] and str(event["revision"]) == str(build["revision"]),
                    f"{phase}: IPC retries and success must cover the same digest and revision")
            if event["ok"] is True:
                require(type(build["ipcIndex"]) is int and build["ipcIndex"] == ipc_index
                        and event["responseHasPdf"] is True and event["responseHasRaster"] is True,
                        f"{phase}: success must bind its own fresh native PDF and raster IPC")
                per_phase.append((event, records))
                break
            reason = retryable_build_reason(event["diagnostic"])
            require(reason is not None and event["ok"] is False and event["status"] == 200
                    and event["responseHasPdf"] is False and event["responseHasRaster"] is False
                    and event["dependencyHashesVerified"] is False and len(records) < 3,
                    f"{phase}: unexpected, excessive or output-bearing retry")
            record = {"phase": phase, "failedAttempt": len(records) + 1, "ipcIndex": ipc_index,
                      "sourceDigest": event["sourceDigest"], "revision": str(event["revision"]),
                      "reason": reason, "diagnostic": event["diagnostic"],
                      "responseHasPdf": False, "responseHasRaster": False}
            records.append(record)
            observed_records.append(record)
        else:
            raise ValueError(f"{phase}: no fresh native success after the last attempt")
    require(ordinal == len(events) and observed_records == expected_records,
            "Unaccounted native renderer response or retry journal mismatch")
    return per_phase


def verify_build(archive, phase, build, expected, ipc, environment, item):
    key = item["key"]
    prefix = f"evidence/{key}-{phase}"
    source_sha = digest(expected)
    revision = str(build["revision"])
    require(build["dependenciesBefore"] == build["dependenciesAfter"] == {}
            and build["dependencyHashesVerified"] is True and build["dependenciesCount"] >= 1,
            f"{prefix}: native source dependencies were not verified")
    require(re.fullmatch(r"\d+", revision)
            and re.search(rf"Актуален\s*·\s*ревизия #{revision}\b", build["freshness"])
            and "XeLaTeX" in build["freshness"] and "XeLaTeX" in build["engineLabel"],
            f"{prefix}: PDF freshness does not match the saved revision")
    require(ipc["ok"] is True and ipc["sourceDigest"] == source_sha
            and str(ipc["revision"]) == revision and ipc["status"] == 200
            and ipc["responseHasPdf"] is True and ipc["responseHasRaster"] is True
            and ipc["dependencyHashesVerified"] is True and ipc["dependenciesCount"] == build["dependenciesCount"],
            f"{prefix}: missing successful matching native Build IPC")
    source, pdf, raster = (archive.read(f"{prefix}.{extension}") for extension in ("tex", "pdf", "png"))
    require(source == expected and build["sourceSha256"] == source_sha, f"{prefix}: exact saved TeX differs")
    require(pdf.startswith(b"%PDF-") and b"%%EOF" in pdf[-1024:] and digest(pdf) == build["pdfSha256"],
            f"{prefix}: PDF signature, trailer, or digest differs")
    require(png_dimensions(raster) == build["dimensions"] and digest(raster) == build["rasterSha256"],
            f"{prefix}: displayed PNG hash or dimensions differ")
    info = archive.read(f"{prefix}-pdfinfo.txt").decode("utf-8-sig", errors="replace")
    require(re.search(r"^Pages:\s+1\s*$", info, re.MULTILINE), f"{prefix}: PDF is not one page")
    png_dimensions(archive.read(f"{prefix}-screen.png"))
    if phase in ("edited", "undo"):
        require(build["savedBeforeBuild"] is True, f"{prefix}: missing Save before Build")
    recorder = verify_recorder(archive, prefix, build, {"key": key, "dependencies": {}}, environment)
    return {
        "source_sha256": source_sha, "pdf_sha256": build["pdfSha256"], "raster_sha256": build["rasterSha256"],
        "revision": int(revision), "raster_dimensions": build["dimensions"], "freshness": build["freshness"],
        "build_ordinal": build["buildOrdinal"], "engine": build["engineLabel"], "diagnostics": build["diagnostics"],
        "recorder": recorder, "artifacts_prefix": prefix,
    }





def read_reference():
    raw = (HERE / "fixtures.json").read_bytes()
    require(digest(raw) == REFERENCE_SHA256, "The exact staged fixture manifest has changed")
    manifest = read_json(raw)
    require(manifest["key"] == KEY and manifest["schema"] == "SCI142_NATIVE_AXIS_SEQUENCE_1", "Wrong fixture")
    require(tuple(step["key"] for step in manifest["steps"]) ==
            ("xlabel", "ylabel", "xtick", "ytick", "xticklabels", "yticklabels", "axis lines"),
            "Wrong authoring order")
    states = []
    for index, expected in enumerate(manifest["stateSha256"]):
        state = (HERE / "fixtures" / KEY / f"state-{index}.tex").read_bytes()
        require(digest(state) == expected, f"Exact fixture state {index} changed")
        require("\u041d\u0435\u043f\u043e\u0434\u0432\u0438\u0436\u043d\u0430\u044f \u0440\u0430\u043c\u043a\u0430" in state.decode("utf-8") and state.count(b"\r\n") == state.count(b"\n")
                and state.endswith(b"\r\n"), f"State {index} lost its Unicode or CRLF")
        states.append(state)
    require(len(states) == 8, "Expected eight source states")
    for index, step in enumerate(manifest["steps"]):
        prior, following = states[index:index + 2]
        start, end = step["sourceByteSpan"]
        require(prior[start:end] == step["old"].encode()
                and following == prior[:start] + step["new"].encode() + prior[end:],
                f"Unexpected bytes changed in {step['key']}")
        line_number = prior[:start].count(b"\n") + 1
        require(manifest["axisLine"] < line_number <= manifest["axisEndLine"], "Patch escaped the chosen axis")
        if "anchor" in step:
            require(start == end and prior[:start].endswith(step["anchor"].encode())
                    and prior[end:].startswith(b" %"), "Inserted key moved the adjacent comment")
    return raw, manifest, states


def close(actual, expected, tolerance=PDF_TOLERANCE_BP):
    return abs(actual - expected) <= tolerance


def near(observed, expected, tolerance=PDF_TOLERANCE_BP):
    return len(observed) == len(expected) and all(close(a, b, tolerance) for a, b in zip(observed, expected))


def color_is(color, expected):
    return color is not None and near(color, expected, .001)


def drawing_segments(drawing):
    for item in drawing["items"]:
        if item[0] == "l":
            yield (tuple(item[1]), tuple(item[2]))
        elif item[0] == "qu":
            quad = item[1]
            corners = [tuple(corner) for corner in (quad.ul, quad.ur, quad.lr, quad.ll)]
            yield from zip(corners, corners[1:] + corners[:1])
        elif item[0] == "re":
            rect = item[1]
            corners = [tuple(corner) for corner in (rect.tl, rect.tr, rect.br, rect.bl)]
            yield from zip(corners, corners[1:] + corners[:1])
        else:
            raise ValueError(f"Unexpected primitive in line geometry: {item[0]}")


def verify_rectangle(path, bounds):
    segments = list(drawing_segments(path))
    x0, y0, x1, y1 = bounds
    corners = ((x0, y0), (x1, y0), (x1, y1), (x0, y1))
    require(len(segments) == 4, "Expected a rectangular frame")
    for a, b in zip(corners, corners[1:] + corners[:1]):
        require(sum(near(a, c) and near(b, d) or near(a, d) and near(b, c) for c, d in segments) == 1,
                f"Missing rectangle side {a} -> {b}")


def axis_lines(paths, bounds, center, edited):
    x0, y0, x1, y1 = bounds
    cx, cy = center
    segments = [segment for path in paths for segment in drawing_segments(path)]
    horizontal = sorted((a[1], min(a[0], b[0]), max(a[0], b[0])) for a, b in segments
                        if close(a[1], b[1]) and abs(a[0] - b[0]) > (x1 - x0) * .8)
    vertical = sorted((a[0], min(a[1], b[1]), max(a[1], b[1])) for a, b in segments
                      if close(a[0], b[0]) and abs(a[1] - b[1]) > (y1 - y0) * .8)
    require(len(segments) == len(horizontal) + len(vertical), "Unexpected black axis strokes")
    if edited:
        require(len(horizontal) == len(vertical) == 1, "The edited figure must have only two center axes")
        require(near(horizontal[0], (cy, x0, x1), 2.2) and close(horizontal[0][0], cy),
                "The horizontal axis is not at y=0")
        require(near(vertical[0], (cx, y0, y1), 2.2) and close(vertical[0][0], cx),
                "The vertical axis is not at x=0")
    else:
        require(len(horizontal) == len(vertical) == 2, "The original axes did not form a box")
        require(all(near(actual, expected) for actual, expected in zip(horizontal, ((y0, x0, x1), (y1, x0, x1))))
                and all(near(actual, expected) for actual, expected in zip(vertical, ((x0, y0, y1), (x1, y0, y1)))),
                "The original box axes do not match the coordinate limits")
    return {"horizontal": horizontal, "vertical": vertical}


def tick_positions(paths, bounds, center, scales, lists, edited):
    x0, y0, x1, y1 = bounds
    cx, cy = center
    sx, sy = scales
    ticks = {"x": [], "y": []}
    for path in paths:
        for a, b in drawing_segments(path):
            if close(a[0], b[0]):
                sides = (cy,) if edited else (y0, y1)
                require(near((abs(b[1] - a[1]),), (4.252,)), "Wrong vertical tick length")
                require(any(close((a[1] + b[1]) / 2 if edited else a[1], side) for side in sides),
                        "An x tick is detached from its axis")
                ticks["x"].append(a[0])
            else:
                sides = (cx,) if edited else (x0, x1)
                require(close(a[1], b[1]) and close(abs(b[0] - a[0]), 4.252), "Wrong horizontal tick geometry")
                require(any(close((a[0] + b[0]) / 2 if edited else a[0], side) for side in sides),
                        "A y tick is detached from its axis")
                ticks["y"].append(a[1])
    for key, base, scale, values in zip("xy", center, scales, lists):
        expected = sorted(base + value * scale for value in values for _ in range(1 if edited else 2))
        observed = sorted(ticks[key])
        require(near(observed, expected), f"Actual {key}-tick coordinates differ from the literal list")
        ticks[key] = sorted(set(round(value, 4) for value in observed))
    return ticks


def single_pdf(raw, manifest, edited):
    with pdf.open(stream=raw, filetype="pdf") as document:
        producer = document.metadata.get("producer", "")
        require(len(document) == 1 and "dvipdfmx" in producer.casefold(), "Expected an original single-page XeLaTeX PDF")
        page = document[0]
        require(not page.get_image_info(), "Expected real vector output and PDF glyphs")
        lines = [text.strip().replace("\u2212", "-") for text in page.get_text().splitlines() if text.strip()]
        required = (["Xwest", "Xnear", "Xmid", "Xeast", "Ylow", "Ynear", "Ymid", "Yhigh", "Time axis", "Signal axis"]
                    if edited else ["-1.5", "-0.5", "0.5", "1.5", "-1.25", "-0.25", "0.75", "1.25", "Old X axis", "Old Y axis"])
        require(sorted(lines) == sorted(required), f"Unexpected rendered axis titles or tick labels: {lines!r}")

        drawings = page.get_drawings(extended=True)
        strokes = [path for path in drawings if path["type"] == "s"]
        blue = [path for path in strokes if color_is(path["color"], (0, 0, 1))]
        gray = [path for path in strokes if color_is(path["color"], (.5, .5, .5))]
        black = [path for path in strokes if color_is(path["color"], (0, 0, 0))]
        require(len(blue) == 1 and len(gray) == 3 and len(black) == (2 if edited else 1)
                and len(strokes) == len(blue) + len(gray) + len(black), "Unexpected plot and axes stroke counts")
        require(close(blue[0]["width"], 1.1955, .005), "The unchanged blue plot has the wrong width")
        segments = list(drawing_segments(blue[0]))
        require(len(segments) == 3 and segments[0][1] == segments[1][0] and segments[1][1] == segments[2][0],
                "The blue trace lost its four consecutive samples")
        points = [segments[0][0], *(segment[1] for segment in segments)]
        world = manifest["plotPoints"]
        scales = tuple((points[-1][i] - points[0][i]) / (world[-1][i] - world[0][i]) for i in range(2))
        center = tuple(points[0][i] - scales[i] * world[0][i] for i in range(2))
        require(near(scales, (2 * BP_PER_CM, -1.5 * BP_PER_CM))
                and all(near(point, tuple(center[i] + coord[i] * scales[i] for i in range(2)))
                        for point, coord in zip(points, world)), "Blue plot points do not agree with the source")
        bbox = tuple(gray[0]["rect"])
        frame_width = (manifest["bboxCm"][1][0] - manifest["bboxCm"][0][0]) * BP_PER_CM
        frame_height = (manifest["bboxCm"][1][1] - manifest["bboxCm"][0][1]) * BP_PER_CM
        require(near((bbox[2] - bbox[0], bbox[3] - bbox[1]), (frame_width, frame_height))
                and close(gray[0]["width"], .39851, .005), "Fixed outer frame moved or changed style")
        verify_rectangle(gray[0], bbox)
        cx, cy = center
        sx, sy = scales
        xmin, xmax, ymin, ymax = manifest["axisLimits"]
        bounds = (cx + sx * xmin, cy + sy * ymax, cx + sx * xmax, cy + sy * ymin)
        clips = [path for path in drawings if path["type"] == "clip"]
        require(len(clips) == 1, "Expected a single plot clip")
        verify_rectangle(clips[0], bounds)
        axes = axis_lines(black, bounds, center, edited)
        lists = ((-1.25, -.25, .75, 1.5), (-1.5, -.5, .5, 1.5)) if edited else (
                 (-1.5, -.5, .5, 1.5), (-1.25, -.25, .75, 1.25))
        ticks = tick_positions(gray[1:], bounds, center, scales, lists, edited)
        raster = page.get_pixmap(dpi=144, colorspace=pdf.csRGB, alpha=False)
        return {"producer": producer, "page_bp": tuple(page.rect), "media_box_bp": tuple(page.mediabox),
                "crop_box_bp": tuple(page.cropbox), "fixed_frame_bp": bbox, "axis_center_bp": center,
                "plot_points_bp": points, "plot_stroke_width_bp": blue[0]["width"], "plot_clip_bp": bounds,
                "axes_bp": axes, "ticks_bp": ticks, "texts": lines,
                "pixel_size": (raster.width, raster.height), "pixel_bytes": raster.samples}


def verify_vectors(raw_pdfs, manifest):
    before, edited, undo = (single_pdf(raw, manifest, phase == "edited") for phase, raw in zip(PHASES, raw_pdfs))
    for key in ("producer", "page_bp", "media_box_bp", "crop_box_bp", "pixel_size"):
        require(before[key] == edited[key] == undo[key], f"{key} changed")
    for key in ("fixed_frame_bp", "axis_center_bp", "plot_clip_bp"):
        require(near(before[key], edited[key], .005) and before[key] == undo[key], f"{key} changed")
    require(before["plot_stroke_width_bp"] == edited["plot_stroke_width_bp"] == undo["plot_stroke_width_bp"]
            and all(near(a, b, .005) for a, b in zip(before["plot_points_bp"], edited["plot_points_bp"]))
            and before["plot_points_bp"] == undo["plot_points_bp"], "The neighboring blue plot changed")
    require(before == undo, "The original vectors, glyphs, or rendered pixels did not survive Undo")
    old, new = before["pixel_bytes"], edited["pixel_bytes"]
    count = sum(old[i:i + 3] != new[i:i + 3] for i in range(0, len(old), 3))
    require(count > 0, "The published changes are invisible at 144 DPI")
    result = {phase: state.copy() for phase, state in zip(PHASES, (before, edited, undo))}
    for phase in PHASES:
        result[phase]["rgb144_sha256"] = digest(result[phase].pop("pixel_bytes"))
    return {"status": "PASS", "edited_changed_pixels_144dpi": count, "undo_changed_pixels_144dpi": 0, "phases": result}

def verify_transactions(archive, report, manifest, states, members):
    steps = manifest["steps"]
    hashes = manifest["stateSha256"]
    expected_edits = []
    snapshots = []
    screenshot_names = set()
    for index, step in enumerate(steps, 1):
        expected_edits.append({
            "ordinal": index, "axis": {"rowLabel": "\u041e\u0441\u0438 axis", "rowLine": manifest["axisLine"]},
            "option": step["key"], "field": step["label"], "commit": "\u041f\u0440\u0438\u043c\u0435\u043d\u0438\u0442\u044c",
            "before": step["before"], "entered": step["entered"], "after": step["after"],
            "draftUncommitted": True, "previousSourceSha256": hashes[index - 1], "nextSourceSha256": hashes[index],
        })
        state = len(steps) - index
        name = f"{KEY}-undo-state-{state}.tex"
        require(archive.read("evidence/" + name) == states[state], f"Undo step {index} did not save its exact prior state")
        snapshots.append({"ordinal": index, "reversedOption": steps[state]["key"], "state": state,
                          "sourceSha256": hashes[state], "snapshot": name})
        for end in ("before", "after"):
            name = f"evidence/{KEY}-apply-{index}-{end}-screen.png"
            png_dimensions(archive.read(name))
            screenshot_names.add(name)
    require(report["edits"] == expected_edits, "Absent, extra or incorrectly scoped Inspector Apply transaction")
    require(report["undoSteps"] == snapshots, "Absent, extra or incorrectly ordered Undo transaction")
    require({name for name in members if name.startswith(f"evidence/{KEY}-apply-")} == screenshot_names,
            "Unexpected Inspector before/after screenshots")
    return expected_edits, snapshots


def read_png_pixels(raw):
    pixmap = pdf.Pixmap(raw)
    if pixmap.colorspace != pdf.csRGB:
        pixmap = pdf.Pixmap(pdf.csRGB, pixmap)
    if pixmap.alpha:
        pixmap = pdf.Pixmap(pixmap, 0)
    require(pixmap.n == 3, "The native raster must decode to three RGB channels")
    return (pixmap.width, pixmap.height), pixmap.samples


def verify_native_rasters(raws, phases, report):
    require(raws[0] == raws[2] != raws[1], "The native preview PNGs did not change and restore")
    (dimensions, old), (edited_dimensions, new), (undo_dimensions, undo) = map(read_png_pixels, raws)
    require(dimensions == edited_dimensions == undo_dimensions and old == undo,
            "The native preview dimensions or Undo pixels differ")
    changed = sum(old[i:i + 3] != new[i:i + 3] for i in range(0, len(old), 3))
    require(changed > 0, "No native preview pixels changed")
    for phase, count in (("edited", changed), ("undo", 0)):
        delta = report["phases"][f"{KEY}-{phase}"]["rasterDelta"]
        require(delta == {"width": dimensions[0], "height": dimensions[1], "changedPixels": count},
                f"Native and independent PNG comparison disagree for {phase}")
        phases[phase]["changed_pixels"] = count
    return {"size": dimensions, "edited_changed_pixels": changed, "undo_changed_pixels": 0}


def verify_proof(proof_bytes, manifest_raw, manifest, states, expected):
    require(expected["source_sha"] == manifest["sourceCommit"], "The receipt refers to another commit")
    with zipfile.ZipFile(BytesIO(proof_bytes)) as archive:
        members = checked_zip(archive)
        require("evidence/results.json" in members, "The archive does not contain a native result report")
        report = read_json(archive.read("evidence/results.json"))
        require(report["status"] == "PASS" and report["step"] == "complete" and report["errors"] == [],
                f'No complete native PASS (step {report.get("step")})')
        require(archive.read("evidence/fixture-manifest.json") == manifest_raw
                and report["fixtureManifestSha256"] == REFERENCE_SHA256 and report["fixture"] == manifest,
                "The run does not identify the exact fixture manifest")
        environment = check_provenance(archive, report, expected)
        require(report["selectedCase"] == KEY and report["openMethod"] == "staged-picker-path-only"
                and set(report["opens"]) == {KEY} and set(report["pickerTraces"]) == {KEY}
                and report["pickerTrace"] is None, "Unexpected staged-picker scope")
        item = {"key": KEY, "sha256": digest(states[0])}
        opened = verify_staged_picker(report["opens"][KEY], report["pickerTraces"][KEY], environment, item)
        project = f"projects/{KEY}/{KEY}.tex"
        require({name for name in members if name.startswith("projects/")} == {project}
                and archive.read(project) == states[0], "The final saved project differs from the original CRLF source")
        edits, undo_steps = verify_transactions(archive, report, manifest, states, members)

        phase_ids = [f"{KEY}-{phase}" for phase in PHASES]
        require(set(report["phases"]) == set(phase_ids), "Absent or unexpected native phase")
        for extension in ("pdf", "fls", "tex"):
            exact = {f"evidence/{phase}.{extension}" for phase in phase_ids}
            if extension == "tex":
                exact.update("evidence/" + step["snapshot"] for step in undo_steps)
            require({name for name in members if name.startswith("evidence/") and name.endswith("." + extension)} == exact,
                    f"Unexpected evidence .{extension} files")
        require(report.get("buildRetryPolicy") == "exact-native-tex-failures-v1", "Native IPC index policy is absent")
        requests = build_ipc_by_phase(report, phase_ids)
        phases = {}
        for ordinal, (phase, phase_id, source, (ipc, retries)) in enumerate(
                zip(PHASES, phase_ids, (states[0], states[-1], states[0]), requests), 1):
            build = report["phases"][phase_id]
            require(type(build["buildOrdinal"]) is int and build["buildOrdinal"] == ordinal,
                    f"{phase_id}: nonconsecutive native Build ordinal")
            if phase == "edited":
                require(type(build["applyCount"]) is int and build["applyCount"] == len(edits),
                        "The edited Build does not include all Apply actions")
            elif phase == "undo":
                require(type(build["undoCount"]) is int and build["undoCount"] == len(undo_steps),
                        "The restored Build does not follow all Undo actions")
            phases[phase] = {**verify_build(archive, phase, build, source, ipc, environment, item), "build_retries": retries}
        require(len({record["recorder"]["job_directory"] for record in phases.values()}) == len(PHASES),
                "A Build reused a previous compiler job")
        require(phases["before"]["revision"] == phases["undo"]["revision"] ==
                phases["edited"]["revision"] - len(edits), "Each Apply must advance and each Undo must restore one revision")
        raw_pdfs = [archive.read(f"evidence/{phase}.pdf") for phase in phase_ids]
        raw_pngs = [archive.read(f"evidence/{phase}.png") for phase in phase_ids]
        return {"proof_sha256": digest(proof_bytes), "fixture": KEY,
                "platform": {key: environment[key] for key in ("os", "build", "webview", "pid")},
                "source_commit": expected["source_sha"], "open": opened, "applies": edits, "undo_steps": undo_steps,
                "build_phases": phases, "native_preview_raster": verify_native_rasters(raw_pngs, phases, report),
                "independent_pdf": verify_vectors(raw_pdfs, manifest)}


def verify_local(directory, manifest, states):
    raw_pdfs, recorders = [], {}
    for phase, source in zip(PHASES, (states[0], states[-1], states[0])):
        project = directory / phase
        require((project / "figure.tex").read_bytes() == source, f"Local {phase} source differs")
        raw = (project / "figure.fls").read_bytes()
        inputs = [line[6:] for line in raw.decode("utf-8-sig", errors="replace").splitlines() if line.startswith("INPUT ")]
        require("figure.tex" in inputs and any(ntpath.basename(line) == "xelatex.fmt" for line in inputs),
                f"Local {phase} has no matching XeLaTeX recorder")
        recorders[phase] = digest(raw)
        raw_pdfs.append((project / "figure.pdf").read_bytes())
    return {"scope": "LOCAL_XELATEX_PDF", "fixture": KEY, "pdf_sha256": dict(zip(PHASES, map(digest, raw_pdfs))),
            "recorder_sha256": recorders, "independent_pdf": verify_vectors(raw_pdfs, manifest)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--proof", type=Path, help="Original native proof ZIP")
    source.add_argument("--local", type=Path, help="Directory holding the three locally compiled fixture phases")
    parser.add_argument("--receipt", type=Path, help="Independent exact build receipt JSON, required for --proof")
    parser.add_argument("--out", type=Path, help="New ZIP with untouched native proof and verifier report")
    parser.add_argument("--report", type=Path, help="New standalone JSON report")
    args = parser.parse_args()
    try:
        for output in (args.out, args.report):
            if output:
                require(not output.exists(), f"Output already exists: {output}")
        require(not args.out or not args.report or args.out.resolve() != args.report.resolve(),
                "The ZIP and JSON report paths must differ")
        manifest_raw, manifest, states = read_reference()
        if args.proof:
            require(args.receipt, "--proof requires --receipt")
            receipt_raw = args.receipt.read_bytes()
            expected = checked_receipt(receipt_raw)
            proof_raw = args.proof.read_bytes()
            result = {"scope": "NATIVE_WIN11_WEBVIEW2_SC_PLOT_004_AXIS_SEQUENCE", "build": expected,
                      "receipt_sha256": digest(receipt_raw), **verify_proof(proof_raw, manifest_raw, manifest, states, expected)}
        else:
            require(not (args.receipt or args.out), "Local diagnostics do not use --receipt or --out")
            result = verify_local(args.local, manifest, states)
        report = json_bytes({"status": "PASS", "fixture_manifest_sha256": digest(manifest_raw), **result})
        if args.out:
            with zipfile.ZipFile(args.out, "x", zipfile.ZIP_DEFLATED) as archive:
                archive.writestr("results.json", report)
                archive.writestr("build-receipt.json", receipt_raw)
                archive.writestr("fixture-manifest.json", manifest_raw)
                archive.writestr("proofs/native-run.zip", proof_raw, compress_type=zipfile.ZIP_STORED)
            with zipfile.ZipFile(args.out) as archive:
                require(archive.testzip() is None, "Packed ZIP CRC check failed")
        if args.report:
            with args.report.open("xb") as handle:
                handle.write(report)
        sys.stdout.buffer.write(report)
        return 0
    except (ValueError, KeyError, TypeError, AttributeError, IndexError, OSError, RuntimeError, zipfile.BadZipFile) as error:
        sys.stdout.buffer.write(json_bytes({"status": "FAIL", "error": str(error)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
