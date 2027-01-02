#!/usr/bin/env python3
"""Verify the SV-039 named arc width and optional AK-F15_3 ellipse clip in native PDF evidence."""

import argparse
from hashlib import sha256
from io import BytesIO
import json
from math import isfinite
import ntpath
from pathlib import Path, PurePosixPath
import re
import stat
import struct
import sys
import zipfile

import pymupdf as pdf


HERE = Path(__file__).resolve().parent
REFERENCE_SHA256 = "6d14ee32fdd59d959335e5728f2c4eda831ddc0d6ce8ea740b7d1f10793714f0"
KEYS = ("SV-039", "AK-F15_3")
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
    require(manifest["schema"] == "SCI142_NATIVE_SV039_AND_CLIP_1", "Wrong fixture schema")
    require(manifest["groups"] == {"AK-PATH_BOTH": list(KEYS)}, "Wrong planned group")
    require(tuple(item["key"] for item in manifest["cases"]) == KEYS, "Wrong fixture keys")
    result = {}
    for item in manifest["cases"]:
        key = item["key"]
        directory = HERE / "fixtures" / key
        before = (directory / "figure.tex").read_bytes()
        edited = (directory / "expected-edited.tex").read_bytes()
        require(item["fixtureCommit"] == manifest["fixtureCommit"]
                and digest(before) == item["sha256"] and digest(edited) == item["editedSha256"],
                f"{key}: exact canonical or edited TeX changed")
        start, end = item["sourceByteSpan"]
        require(before[start:end] == item["initialValue"].encode()
                and edited == before[:start] + item["finalValue"].encode() + before[end:]
                and before[:start].count(b"\n") + 1 == item["line"], f"{key}: more than the chosen literal changed")
        line = item["line"] - 1
        require(before.decode().splitlines()[line] == item["fromText"]
                and edited.decode().splitlines()[line] == item["toText"], f"{key}: specified line differs")
        result[key] = {"item": item, "before": before, "edited": edited, "undo": before}
    return raw, manifest, result


def near(observed, expected, tolerance=.015):
    return len(observed) == len(expected) and all(abs(a - b) <= tolerance for a, b in zip(observed, expected))


def verify_selection(build, item):
    width = item["operation"] == "stroke-width"
    selection = build["selection"]
    route = "sketch-cst-path" if width else "figure-explorer-code"
    expected = {
        "route": route + " → inspector-clean-primitive-card",
        "operation": item["operation"], "statementId": item["statementId"], "line": item["line"],
        "field": "Локальная толщина обводки" if width else "Радиус X",
        "before": item["initialValue"], "after": item["finalValue"],
        "commit": "select-change" if width else "Применить параметры",
        "draftUncommitted": not width, "unchangedRadiusY": item.get("yRadius"),
    }
    required_keys = set(expected) | ({"hit", "svgCenterlineUnchanged"} if width else set())
    require(set(selection) == required_keys and all(selection[key] == value for key, value in expected.items()),
            "Wrong authored path owner, field, or transaction")
    if width:
        hit = selection["hit"]
        press = hit["press"]
        require(selection["svgCenterlineUnchanged"] is True and hit["target"] == "transparent-stroke"
                and hit["statementId"] == item["statementId"]
                and hit["svgPath"].startswith("M ") and hit["svgPath"].count(" A ") == 1
                and hit["fraction"] in (.32, .68, .27, .73, .41, .59),
                "Missing exact selectable Sketch arc hit or unchanged centerline")
        require(press["trusted"] is True and press["expectedStroke"] is True and press["pointerType"] == "mouse"
                and type(press["button"]) is int and press["button"] == 0
                and all(isfinite(value) for value in (press["x"], press["y"], hit["x"], hit["y"]))
                and near((press["x"], press["y"]), (hit["x"], hit["y"]), 1.5),
                "No trusted native left mouse press on the exact Sketch arc stroke")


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
    return tuple(b - a for a, b in zip(first, second, strict=True))


def snapshot(raw):
    with pdf.open(stream=raw, filetype="pdf") as document:
        require(len(document) == 1 and not document.is_repaired, "Expected one intact vector page")
        producer = document.metadata.get("producer", "")
        require("dvipdfmx" in producer.casefold(), "Expected an original XeLaTeX PDF")
        page = document[0]
        require(not page.get_image_info(), "Unexpected bitmap in vector proof")
        return {"frame": freeze((page.rect, page.cropbox, page.mediabox, page.rotation)), "producer": producer,
                "paths": page.get_drawings(extended=True), "text": page.get_texttrace()}


def same_item_geometry(before, after, offset):
    if isinstance(before, pdf.Point):
        return isinstance(after, pdf.Point) and near(difference(tuple(before), tuple(after)), offset)
    if isinstance(before, pdf.Rect):
        return isinstance(after, pdf.Rect) and near(difference(tuple(before), tuple(after)), offset * 2)
    if isinstance(before, pdf.Quad):
        return isinstance(after, pdf.Quad) and same_item_geometry(tuple(before), tuple(after), offset)
    if isinstance(before, (tuple, list)):
        return isinstance(after, (tuple, list)) and len(before) == len(after) and all(
            same_item_geometry(old, new, offset) for old, new in zip(before, after)
        )
    return freeze(before) == freeze(after)


def same_glyphs(before, after, offset):
    if len(before) != len(after):
        return False
    for old, new in zip(before, after):
        style = lambda span: {key: value for key, value in span.items() if key not in ("bbox", "chars")}
        if freeze(style(old)) != freeze(style(new)) or len(old["chars"]) != len(new["chars"]):
            return False
        for (u1, glyph1, origin1, bbox1), (u2, glyph2, origin2, bbox2) in zip(old["chars"], new["chars"]):
            if (u1, glyph1) != (u2, glyph2) or not near(difference(origin1, origin2), offset) \
                    or not near(difference(bbox1, bbox2), offset * 2):
                return False
    return True


def match_path(old, new, offset, ignore=frozenset()):
    geometry = {"items", "rect", "scissor"}
    styles = lambda path: {key: value for key, value in path.items() if key not in geometry | ignore}
    return freeze(styles(old)) == freeze(styles(new)) and all(
        same_item_geometry(old.get(field), new.get(field), offset) for field in geometry - ignore
    )


def center(rect):
    return ((rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2)


def color_is(value, expected):
    return value is not None and near(value, expected, .001)


def verify_vectors(raw_pdfs, item):
    before, edited, undo = map(snapshot, raw_pdfs)
    require(freeze(before) == freeze(undo), "One Undo did not restore all vectors and text")
    require(before["producer"] == edited["producer"], "PDF engine changed")
    old, new = before["paths"], edited["paths"]
    require(len(old) == len(new) and len(old) > 1, "The vector path count changed")
    first = old[0]["items"][0]
    other = new[0]["items"][0]
    require(first[0] == other[0] == "l", "Expected an unchanged axis to anchor page-origin normalization")
    offset = difference(tuple(first[1]), tuple(other[1]))
    require(all(abs(value) < .5 for value in offset), "Unexpected page origin move")
    require(near(difference(before["frame"][0], edited["frame"][0]), (0, 0, 0, 0), 1.0),
            "Page frame changed beyond the local stroke allowance")
    require(same_glyphs(before["text"], edited["text"], offset), "A label or its local position changed")
    width = item["operation"] == "stroke-width"
    if width:
        targets = [i for i, path in enumerate(old) if path["type"] == "s" and color_is(path["color"], (0, 0, 1))
                   and tuple(segment[0] for segment in path["items"]) == ("c", "c")]
        require(len(targets) == 1, "Expected one blue two-cubic named arc")
        index = targets[0]
        a, b = old[index], new[index]
        require(match_path(a, b, offset, {"width"}), "Named arc geometry or another stroke parameter changed")
        before_width, edited_width = a["width"], b["width"]
        expected = (.8 * 72 / 72.27, 1.2 * 72 / 72.27)
        require(near((before_width, edited_width), expected, .006) and edited_width > before_width,
                "The named arc stroke width did not change from thick to very thick")
        for i, (first_path, second_path) in enumerate(zip(old, new)):
            if i != index:
                require(match_path(first_path, second_path, offset), "Another path or the named intersection changed")
        markers = [i for i, path in enumerate(old) if path["type"] == "f" and color_is(path["fill"], (1, 0, 0))]
        require(len(markers) == 1, "Expected the red named-intersection marker")
        marker = markers[0]
        return {"operation": item["operation"], "unchanged_neighbor_paths": len(old) - 1,
                "arc_cubic_segments": 2, "arc_centerline_unchanged": True, "page_origin_delta_bp": freeze(offset),
                "stroke_width_before_bp": round(before_width, 6), "stroke_width_edited_bp": round(edited_width, 6),
                "named_intersection_center_baseline_bp": freeze(center(old[marker]["rect"])),
                "named_intersection_center_edited_bp": freeze(center(new[marker]["rect"])),
                "named_intersection_center_preserved": True, "undo_paths_labels_and_page_identical": True}

    clips = [i for i, path in enumerate(old) if path["type"] == "clip" and
             tuple(segment[0] for segment in path["items"]) == ("c", "c", "c", "c")]
    require(len(clips) == 1, "Expected one four-cubic elliptical clipping path")
    index = clips[0]
    a, b = old[index], new[index]
    require(match_path(a, b, offset, {"items", "scissor", "rect"}), "The clip type, rule or level changed")
    ac, bc = a["scissor"], b["scissor"]
    dx = (float(item["initialValue"]) - float(item["finalValue"])) * BP_PER_CM
    require(near(difference(tuple(ac), tuple(bc)), (offset[0] + dx, offset[1], offset[0] - dx, offset[1]),
                 PDF_TOLERANCE_BP), "The real clip did not narrow by the authored X radius")
    for first_item, second_item in zip(a["items"], b["items"], strict=True):
        require(first_item[0] == second_item[0] == "c", "The clip cubic types changed")
        for first_point, second_point in zip(first_item[1:], second_item[1:], strict=True):
            ratio = float(item["finalValue"]) / float(item["initialValue"])
            expected_x = ac.x0 + ac.width / 2 + offset[0] + (first_point.x - ac.x0 - ac.width / 2) * ratio
            require(near(tuple(second_point), (expected_x, first_point.y + offset[1]), PDF_TOLERANCE_BP),
                    "A clipping control point did not preserve the elliptical formula")
    for i, (first_path, second_path) in enumerate(zip(old, new)):
        if i != index:
            require(match_path(first_path, second_path, offset), "The outer ellipse, a latitude curve or another stroke changed")
    exterior = [p for p in old if p["type"] == "fs" and color_is(p["fill"], (1, 1, 1))
                and len(p["items"]) == 4 and near(tuple(p["rect"]), tuple(ac))]
    require(len(exterior) == 1, "Expected one independent outer white ellipse")
    return {"operation": item["operation"], "unchanged_neighbor_paths": len(old) - 1,
            "outer_ellipse_and_latitude_geometry_unchanged": True, "page_origin_delta_bp": freeze(offset),
            "clip_width_before_bp": round(ac.width, 6), "clip_width_edited_bp": round(bc.width, 6),
            "clip_height_before_bp": round(ac.height, 6), "clip_height_edited_bp": round(bc.height, 6),
            "clip_narrowing_per_side_bp": round(dx, 6), "undo_paths_labels_and_page_identical": True}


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
                          "operation": item["operation"], "open_method": report["openMethod"], "open": open_receipt,
                          "selection": report["phases"][f"{key}-edited"]["selection"], "phases": phases, "vectors": vectors}
        return {"sha256": digest(proof_bytes), "fixture_aliases": keys, "cases": cases,
                "platform": {key: environment[key] for key in ("os", "build", "webview", "pid")}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--proof", type=Path, action="append", required=True, help="Original native proof ZIP")
    parser.add_argument("--receipt", type=Path, required=True, help="Independent exact build receipt JSON")
    parser.add_argument("--expect", action="append", help="Exact alias or group (default SV-039)")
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
        scope = {key for name in args.expect or ["SV-039"] for key in manifest["groups"].get(name, [name])}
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
        result = {"status": "PASS", "scope": "NATIVE_WIN11_NAMED_ARC_WIDTH_AND_CLIP_PDF", "build": expected,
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
