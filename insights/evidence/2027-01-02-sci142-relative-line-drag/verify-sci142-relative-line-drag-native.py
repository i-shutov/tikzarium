#!/usr/bin/env python3
"""Verify whole relative line drag in the native Win11 Studio and the resulting PDF vectors."""

import argparse
from hashlib import sha256
from io import BytesIO
import json
from math import hypot, isfinite
import ntpath
from pathlib import Path, PurePosixPath
import re
import stat
import struct
import sys
import zipfile

import pymupdf as pdf


HERE = Path(__file__).resolve().parent
REFERENCE_SHA256 = "3a2f24614ee48d4f9cb6c00f424faf60683c5116d47ac1d9a5248fa093e0f441"
KEYS = ("AK-DRAG_PLUS", "AK-DRAG_PLUSPLUS", "AK-F13_13")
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


def read_reference():
    raw = (HERE / "fixtures.json").read_bytes()
    require(digest(raw) == REFERENCE_SHA256, "The exact staged fixture manifest has changed")
    manifest = read_json(raw)
    require(manifest["schema"] == "SCI142_NATIVE_RELATIVE_LINE_DRAG_1", "Wrong fixture schema")
    require(manifest["groups"] == {"AK-DRAG_BOTH": list(KEYS[:2])}, "Wrong planned synthetic group")
    require(tuple(item["key"] for item in manifest["cases"]) == KEYS, "Wrong fixture keys")
    result = {}
    for item in manifest["cases"]:
        key = item["key"]
        directory = HERE / "fixtures" / key
        before = (directory / "figure.tex").read_bytes()
        edited = (directory / "expected-edited.tex").read_bytes()
        require(digest(before) == item["sha256"] and digest(edited) == item["editedSha256"],
                f"{key}: exact canonical or edited TeX changed")
        start, end = item["sourceByteSpan"]
        require(before[start:end] == item["initialOrigin"].encode()
                and edited == before[:start] + item["editedOrigin"].encode() + before[end:]
                and before[:start].count(b"\n") + 1 == item["line"], f"{key}: more than the chosen origin changed")
        line = item["line"] - 1
        require(before.decode().splitlines()[line] == item["fromText"]
                and edited.decode().splitlines()[line] == item["toText"], f"{key}: specified line differs")
        marker = item["relativeMode"] + (" " if key in KEYS[:2] else "") + item["relativeDelta"]
        require(marker in item["fromText"] and marker in item["toText"], f"{key}: chosen relative argument changed")
        if key in KEYS[:2]:
            require(before.count(b"\r\n") == before.count(b"\n") == edited.count(b"\r\n") == edited.count(b"\n")
                    and "Неподвижная рамка".encode() in before, f"{key}: UTF-8 CRLF fixture changed")
        result[key] = {"item": item, "before": before, "edited": edited, "undo": before}
    require(result[KEYS[0]]["before"] == result[KEYS[1]]["before"], "The synthetic cases began from different sources")
    return raw, manifest, result


def near(observed, expected, tolerance):
    return len(observed) == len(expected) and all(abs(a - b) <= tolerance for a, b in zip(observed, expected))


def verify_selection(build, item):
    selection = build["selection"]
    expected = {"route": "sketch-clean-path-pointer-drag", "statementId": item["statementId"], "line": item["line"],
                "mode": item["relativeMode"], "relativeDelta": item["relativeDelta"], "localDeltaCm": item["localDeltaCm"],
                "worldDeltaCm": item["worldDeltaCm"], "grid": "cartesian-0.1cm", "smartSnap": False}
    require(all(selection[field] == value for field, value in expected.items()), "Wrong Canvas path, grid or requested local movement")
    hit = selection["hit"]
    matrix = hit["svgMatrix"]
    require(len(matrix) == 6 and all(isfinite(x) for x in matrix)
            and hit["transparentDragHandler"] is True and hit["svgPath"].startswith("M ")
            and hit["fraction"] in (.45, .55, .35, .65), "No exact transformed hit stroke")
    a, b, c, d, _, _ = matrix
    require(abs(a * d - b * c) > 1e-8, "Singular SVG screen matrix")
    dx, dy = item["localDeltaCm"]
    x, y = hit["from"]
    target_x, target_y = hit["to"]
    expected_screen_delta = (100 * (a * dx - c * dy), 100 * (b * dx - d * dy))
    require(all(isfinite(value) for value in (x, y, target_x, target_y, *expected_screen_delta)),
            "Nonfinite screen coordinate")
    # SVGPoint.matrixTransform returns float32 coordinates; DOMPoint returns doubles.
    screen_delta = (target_x - x, target_y - y)
    inferred_start = (target_x - expected_screen_delta[0], target_y - expected_screen_delta[1])
    float32_start = tuple(struct.unpack("f", struct.pack("f", value))[0] for value in inferred_start)
    screen_transform_matches = (near(screen_delta, expected_screen_delta, 1e-5)
                                or near((x, y), float32_start, 1e-5))
    require(screen_transform_matches and hypot(*expected_screen_delta) >= 8,
            "Pointer delta was not derived from the SVG local transform")
    relative = tuple(map(float, item["relativeDelta"][1:-1].split(",")))
    require(near(hit["localPathVector"], relative, .002), "Target line was not the authored relative segment")
    a, b, c, d, _, _ = item["ctm"]
    require(near((a * dx + c * dy, b * dx + d * dy), item["worldDeltaCm"], 1e-9),
            "Wrong expected local-to-world transform")
    events = selection["events"]
    require(len(events) >= 4 and events[0]["type"] == "pointerdown" and events[-1]["type"] == "pointerup"
            and all(event["type"] == "pointermove" and event["buttons"] == 1 for event in events[1:-1]),
            "Expected one continuous native mouse drag")
    require(events[0]["hitExpectedStroke"] is True and events[0]["buttons"] == 1 and events[-1]["buttons"] == 0
            and all(event["trusted"] is True and event["pointerType"] == "mouse"
                    and event["pointerId"] == events[0]["pointerId"] for event in events),
            "Pointer owner or native event provenance differs")
    for event, expected_point in ((events[0], hit["from"]), (events[-1], hit["to"])):
        require(near((event["x"], event["y"]), expected_point, 1.5), "Native pointer missed the planned screen point")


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
            and receipt["sourceSha256"] == item["sha256"] and receipt["lineEnding"] in ("LF", "CRLF"),
            f"{key}: genuine Rust Open receipt does not identify this fixture")
    require(all(windows_path(path) == expected_path for path in
                (evidence["stagedPath"], receipt["requestedPath"], receipt["responsePath"])),
            f"{key}: native Open used a different project path")
    return evidence


def grouped_picker_traces(report, selection, keys):
    if "pickerTraces" in report:
        traces = report["pickerTraces"]
        require(type(traces) is dict and set(traces) == set(keys) and report["pickerTrace"] is None,
                "The group did not close exactly one picker ticket per fixture")
        return traces
    require(len(keys) == 1 and selection == keys[0], "A single staged-picker proof cannot cover a group")
    return {keys[0]: report["pickerTrace"]}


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
    if phase == "edited":
        verify_selection(build, item)
    if phase == "undo":
        require(type(build["undoCount"]) is int and build["undoCount"] == 1, f"{prefix}: expected one Undo")
    recorder = verify_recorder(archive, prefix, build, {"key": key, "dependencies": {}}, environment)
    return {
        "source_sha256": source_sha, "pdf_sha256": build["pdfSha256"], "raster_sha256": build["rasterSha256"],
        "revision": int(revision), "raster_dimensions": build["dimensions"], "freshness": build["freshness"],
        "build_ordinal": build["buildOrdinal"], "engine": build["engineLabel"], "diagnostics": build["diagnostics"],
        "recorder": recorder, "artifacts_prefix": prefix,
    }



def freeze(value):
    if isinstance(value, dict):
        return tuple(sorted((key, freeze(item)) for key, item in value.items()))
    if isinstance(value, (tuple, list, pdf.Point, pdf.Rect, pdf.Quad)):
        return tuple(freeze(item) for item in value)
    if isinstance(value, float):
        return round(value, 6)
    return value


def difference(first, second):
    return tuple(b - a for a, b in zip(first, second))


def snapshot(raw):
    with pdf.open(stream=raw, filetype="pdf") as document:
        require(len(document) == 1 and not document.is_repaired, "Expected one intact vector page")
        producer = document.metadata.get("producer", "")
        require("dvipdfmx" in producer.casefold(), "Expected an original XeLaTeX PDF")
        page = document[0]
        require(not page.get_image_info(), "Unexpected bitmap in vector proof")
        return {"frame": freeze((page.rect, page.cropbox, page.mediabox, page.rotation)), "producer": producer,
                "paths": page.get_drawings(extended=True), "text": freeze(page.get_texttrace())}


def verify_vectors(raw_pdfs, item):
    before, edited, undo = map(snapshot, raw_pdfs)
    require(freeze(before) == freeze(undo), "One Undo did not restore all vectors and text")
    require(before["frame"] == edited["frame"] and before["producer"] == edited["producer"]
            and before["text"] == edited["text"], "Page frame, engine or neighboring labels changed")
    old, new = before["paths"], edited["paths"]
    require(len(old) == len(new), "The vector path count changed")
    changed = [index for index, (first, second) in enumerate(zip(old, new)) if freeze(first) != freeze(second)]
    require(len(changed) == 1, "The edit did not isolate one vector path")
    index = changed[0]
    start, moved = old[index], new[index]
    for path in (start, moved):
        require(path["type"] == "s" and len(path["items"]) == 1 and path["items"][0][0] == "l",
                "The changed path is not a single stroked line")
    style = lambda path: {key: value for key, value in path.items() if key not in ("rect", "items")}
    require(freeze(style(start)) == freeze(style(moved)), "The moved path's style or paint order changed")
    ink = {"red": (1, 0, 0), "blue": (0, 0, 1), "black": (0, 0, 0)}[item["color"]]
    require(near(start["color"], ink, .001), "The moved line has the wrong authored stroke color")
    original_points = tuple(freeze(point) for point in start["items"][0][1:])
    edited_points = tuple(freeze(point) for point in moved["items"][0][1:])
    world_dx, world_dy = item["worldDeltaCm"]
    expected = (world_dx * BP_PER_CM, -world_dy * BP_PER_CM)
    measured = [difference(first, second) for first, second in zip(original_points, edited_points)]
    require(all(near(delta, expected, PDF_TOLERANCE_BP) for delta in measured),
            f"Moved endpoints have the wrong PDF translation: {measured}")
    require(near(measured[0], measured[1], .005), "Both endpoints did not move together")
    world = item["worldEndpointsCm"]
    direction = difference(*world)
    require(near(difference(*original_points), (direction[0] * BP_PER_CM, -direction[1] * BP_PER_CM), PDF_TOLERANCE_BP),
            "The original stroke did not match the authored relative vector")
    if item["sourceKind"] == "synthetic_relative_segments_crlf":
        frames = [path for path in old if path["type"] == "s" and path.get("color")
                  and near(path["color"], (0, 0, 0), .001)]
        require(len(frames) == 1, "Expected the one stationary black rectangular frame")
        ref = frames[0]["rect"]
        require(near((ref.width, ref.height), (9 * BP_PER_CM,) * 2, PDF_TOLERANCE_BP),
                "Stationary frame disagrees with the source world scale")
        projected = [((px - ref.x0) / BP_PER_CM, (ref.y1 - py) / BP_PER_CM) for px, py in original_points]
        require(all(near(point, expected_world, .002) for point, expected_world in zip(projected, world)),
                "The original endpoints do not fit the fixture's nested shift/rotate/scale")
    return {"unchanged_paths": len(old) - 1, "moved_stroke_color": item["color"],
            "endpoints_before_pdf_bp": original_points, "endpoints_edited_pdf_bp": edited_points,
            "measured_deltas_pdf_bp": freeze(measured), "predicted_x_y_down_pdf_bp": freeze(expected),
            "world_delta_cm": item["worldDeltaCm"], "undo_paths_and_labels_identical": True}


def verify_proof(proof_bytes, manifest_raw, manifest, reference, expected):
    with zipfile.ZipFile(BytesIO(proof_bytes)) as archive:
        members = checked_zip(archive)
        if "evidence/results.json" not in members:
            detail = ""
            if "launcher-error.txt" in members:
                message = archive.read("launcher-error.txt").decode("utf-8-sig", errors="replace")
                detail = next((line.strip() for line in message.splitlines() if line.strip()), "")[:240]
            raise ValueError(f"No native evidence report. Launcher: {detail}")
        report = read_json(archive.read("evidence/results.json"))
        require(report["status"] == "PASS" and report["step"] == "complete" and report["errors"] == [],
                f'No complete native PASS (step {report.get("step")})')
        require(archive.read("evidence/fixture-manifest.json") == manifest_raw
                and report["fixtureManifestSha256"] == REFERENCE_SHA256, "Native report fixture manifest mismatch")
        environment = check_provenance(archive, report, expected)
        selection = report["selectedCase"]
        keys = manifest["groups"].get(selection, [selection])
        require(all(key in reference for key in keys) and report["fixtures"] == [reference[key]["item"] for key in keys],
                "Wrong native alias or fixture order")
        require(report["openMethod"] == "staged-picker-path-only" and set(report["opens"]) == set(keys),
                "Wrong native staged-picker scope")
        picker_traces = grouped_picker_traces(report, selection, keys)
        projects = {f"projects/{key}/{key}.tex" for key in keys}
        require({name for name in members if name.startswith("projects/")} == projects, "Unexpected project files")
        phase_ids = [f"{key}-{phase}" for key in keys for phase in PHASES]
        require(set(report["phases"]) == set(phase_ids), "Absent or unexpected native phase")
        for extension in ("pdf", "fls", "tex"):
            require({name for name in members if name.startswith("evidence/") and name.endswith("." + extension)}
                    == {f"evidence/{id}.{extension}" for id in phase_ids}, f"Unexpected evidence .{extension} files")
        require(report.get("buildRetryPolicy") == "exact-native-tex-failures-v1", "Native IPC index policy is absent")
        requests = dict(zip(phase_ids, build_ipc_by_phase(report, phase_ids)))
        cases = {}
        jobs = set()
        for index, key in enumerate(keys):
            staged = reference[key]
            item = staged["item"]
            open_receipt = verify_staged_picker(report["opens"][key], picker_traces[key], environment, item)
            require(archive.read(f"projects/{key}/{key}.tex") == staged["before"], f"{key}: Undo saved source differs")
            phases = {}
            for ordinal, phase in enumerate(PHASES, 1 + index * len(PHASES)):
                phase_id = f"{key}-{phase}"
                build = report["phases"][phase_id]
                ipc, retries = requests[phase_id]
                require(build["buildOrdinal"] == ordinal, f"{phase_id}: nonconsecutive native Build ordinal")
                phases[phase] = {**verify_build(archive, phase, build, staged[phase], ipc, environment, item),
                                 "build_retries": retries}
                job = phases[phase]["recorder"]["job_directory"]
                require(job not in jobs, f"{phase_id}: reused native compiler job")
                jobs.add(job)
            before, edited, undo = (phases[phase] for phase in PHASES)
            require(before["raster_sha256"] == undo["raster_sha256"] != edited["raster_sha256"]
                    and before["raster_dimensions"] == undo["raster_dimensions"],
                    f"{key}: edit or one Undo failed the native raster comparison")
            for phase in ("edited", "undo"):
                delta = report["phases"][f"{key}-{phase}"]["rasterDelta"]
                dimensions = [max(a, b) for a, b in zip(before["raster_dimensions"], phases[phase]["raster_dimensions"])]
                changed = delta["changedPixels"]
                require([delta["width"], delta["height"]] == dimensions and type(changed) is int
                        and (0 < changed <= delta["width"] * delta["height"] if phase == "edited" else changed == 0),
                        f"{key}: invalid {phase} native pixel difference")
                phases[phase]["changed_pixels"] = changed
            require(before["revision"] == undo["revision"] < edited["revision"],
                    f"{key}: one Undo did not restore the original source revision")
            vectors = verify_vectors([archive.read(phases[phase]["artifacts_prefix"] + ".pdf") for phase in PHASES], item)
            cases[key] = {"line": item["line"], "statement_id": item["statementId"], "source_byte_span": item["sourceByteSpan"],
                          "relative_mode": item["relativeMode"], "open_method": report["openMethod"], "open": open_receipt,
                          "selection": report["phases"][f"{key}-edited"]["selection"], "phases": phases, "vectors": vectors}
        return {"sha256": digest(proof_bytes), "fixture_aliases": keys, "cases": cases,
                "platform": {key: environment[key] for key in ("os", "build", "webview", "pid")}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--proof", type=Path, action="append", required=True, help="Original native proof ZIP")
    parser.add_argument("--receipt", type=Path, required=True, help="Independent exact build receipt JSON")
    parser.add_argument("--expect", action="append", help="Exact alias or group (default AK-DRAG_BOTH)")
    parser.add_argument("--out", type=Path, help="New ZIP including the original proofs and results")
    parser.add_argument("--report", type=Path, help="New standalone JSON report")
    args = parser.parse_args()
    try:
        if args.out:
            require(not args.out.exists(), f"Output already exists: {args.out}")
        if args.report:
            require((not args.out or args.report.resolve() != args.out.resolve()) and not args.report.exists(),
                    f"Report path aliases ZIP output or already exists: {args.report}")
        manifest_raw, manifest, reference = read_reference()
        receipt_raw = args.receipt.read_bytes()
        expected = checked_receipt(receipt_raw)
        scope = {key for name in args.expect or ["AK-DRAG_BOTH"] for key in manifest["groups"].get(name, [name])}
        require(scope <= reference.keys(), "Unknown fixture scope")
        results, proofs, index = {}, {}, {}
        for ordinal, path in enumerate(args.proof, 1):
            raw = path.read_bytes()
            run = verify_proof(raw, manifest_raw, manifest, reference, expected)
            cases = run["cases"]
            require(not (cases.keys() & results.keys()), f"{path.name}: duplicate fixture coverage")
            results.update(cases)
            member = f"proofs/run-{ordinal}.zip"
            index[member] = {"source_file": path.name, **run}
            proofs[member] = raw
        require(results.keys() == scope, f"Coverage mismatch; missing={sorted(scope - results.keys())}; "
                                         f"unexpected={sorted(results.keys() - scope)}")
        count = len(PHASES) * len(results)
        result = {"status": "PASS", "scope": "NATIVE_WIN11_RELATIVE_LINE_DRAG_PDF", "build": expected,
                  "receipt_sha256": digest(receipt_raw), "fixture_manifest_sha256": digest(manifest_raw),
                  "positive_builds": count, "verified_recorders": count, "archives": index, "cases": results}
        result_raw = json_bytes(result)
        if args.out:
            with zipfile.ZipFile(args.out, "x", zipfile.ZIP_DEFLATED) as archive:
                archive.writestr("results.json", result_raw)
                archive.writestr("build-receipt.json", receipt_raw)
                archive.writestr("fixture-manifest.json", manifest_raw)
                for member, raw in proofs.items():
                    archive.writestr(member, raw, compress_type=zipfile.ZIP_STORED)
            with zipfile.ZipFile(args.out) as archive:
                require(archive.testzip() is None, "Packed ZIP CRC check failed")
        if args.report:
            with args.report.open("xb") as handle:
                handle.write(result_raw)
        sys.stdout.buffer.write(result_raw)
        return 0
    except (ValueError, KeyError, TypeError, AttributeError, IndexError, OSError, RuntimeError, zipfile.BadZipFile) as error:
        sys.stdout.buffer.write(json_bytes({"status": "FAIL", "error": str(error)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
