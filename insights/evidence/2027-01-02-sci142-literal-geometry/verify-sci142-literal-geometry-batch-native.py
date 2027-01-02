#!/usr/bin/env python3
"""Verify and pack native SCI142 literal geometry evidence."""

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


HERE = Path(__file__).resolve().parent
KEYS = ('AK-F9_11', 'AK-F15_8', 'AK-F15_11', 'AK-F16_4', 'AK-F17_7', 'AK-F19_1', 'AK-F19_3', 'AK-F20_5', 'SV-020')
PARTS = (KEYS[:4], KEYS[4:])
REFERENCE_SHA256 = "df96ef371e6a7ab3247530a6032977a78379a55d1ab117966fba6048e1241102"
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
    require(digest(raw) == REFERENCE_SHA256, "The staged R4 fixture manifest has changed")
    cases = {item["key"]: item for item in read_json(raw)}
    require(tuple(cases) == KEYS, "Unexpected case IDs")
    for key, item in cases.items():
        directory = HERE / "fixtures" / key
        original = (directory / "figure.tex").read_bytes()
        require(digest(original) == item["sha256"], f"{key}: changed canonical TeX")
        lines = original.split(b"\n")
        index = item["editLine"] - 1
        old_value = item["initialValue"].encode()
        new_value = item["finalValue"].encode()
        pair = item["pairText"].encode()
        raw_line = lines[index].rstrip(b"\r")
        require(raw_line == item["fromText"].encode() and raw_line.count(pair) == 1
                and pair.startswith(b"(") and pair.endswith(b")"), f"{key}: wrong scoped coordinate pair")
        values = pair[1:-1].split(b",")
        coordinate_index = item["pairIndex"]
        require(len(values) == 2 and coordinate_index in (0, 1) and values[coordinate_index] == old_value,
                f"{key}: wrong coordinate within scoped pair")
        field_offset = 1 if coordinate_index == 0 else pair.index(b",") + 1
        values[coordinate_index] = new_value
        final_pair = b"(" + b",".join(values) + b")"
        lines[index] = lines[index].replace(pair, final_pair, 1)
        require(lines[index].rstrip(b"\r") == item["toText"].encode(), f"{key}: geometry changed beyond the coordinate")
        edited = b"\n".join(lines)
        first, end = item["sourceByteSpan"]
        require(first == sum(len(line) + 1 for line in lines[:index]) + raw_line.index(pair) + field_offset
                and original[first:end] == old_value and edited == original[:first] + new_value + original[end:],
                f"{key}: source byte span does not isolate a single coordinate")
        require(digest(edited) == item["editedSha256"] and edited == (directory / "expected-edited.tex").read_bytes(),
                f"{key}: wrong coordinate edit")
        item["original"] = original
        item["edited"] = edited
    return raw, cases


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


def verify_recorder(archive, members, prefix, build, key, environment):
    member = prefix + ".fls"
    recorder = build["recorder"]
    require(recorder is not None and member in members, f"{prefix}: missing original .fls")
    raw = archive.read(member)
    require(digest(raw) == recorder["sha256"], f"{prefix}: recorder hash mismatch")
    lines = raw.decode("utf-8-sig", errors="replace").splitlines()
    pwd = next((line[4:] for line in lines if line.startswith("PWD ")), None)
    require(pwd and ntpath.isabs(windows_path(pwd)), f"{prefix}: malformed recorder PWD")
    cwd = windows_path(pwd)
    project = windows_path(ntpath.join("projects", key), environment["run"])
    inputs = {windows_path(line[6:], cwd) for line in lines if line.startswith("INPUT ")}
    filenames = {f"{key}.tex"}
    expected = {windows_path(name, project) for name in filenames}
    require(set(recorder["projectInputs"]) == filenames and expected <= inputs,
            f"{prefix}: recorder omits the exact saved source")
    job = recorder["job"]
    require(job == ntpath.basename(job) and job.endswith(".fls"), f"{prefix}: invalid recorder job")
    job_stem = ntpath.splitext(job)[0].casefold()
    outputs = {windows_path(line[7:], cwd) for line in lines if line.startswith("OUTPUT ")}
    under_temp = environment["compilerTemp"] + "\\"
    private_outputs = {path for path in outputs if path.startswith(under_temp)
                       and ntpath.basename(ntpath.dirname(path)) == "out"}
    pdf_evidence = recorder.get("pdfEvidence", "recorder-output")  # v1 capture required an OUTPUT PDF line.
    require(pdf_evidence in ("recorder-output", "same-job-pdf-header", "correlated-positive-native-ipc"),
            f"{prefix}: unexpected recorder PDF evidence")
    suffix = ".pdf" if pdf_evidence == "recorder-output" else ".log"
    require(any(ntpath.basename(path) == job_stem + suffix for path in private_outputs),
            f"{prefix}: recorder does not identify its isolated output job")
    return {"status": "PASS", "sha256": recorder["sha256"], "job": job, "pdfEvidence": pdf_evidence,
            "projectInputs": sorted(filenames)}


def verify_selection(build, item):
    require(build["selection"] == {
        "route": "figure-explorer-code → inspector-clean-primitive-card", "statementId": item["statementId"],
        "line": item["line"], "editLine": item["editLine"], "field": "clean-prim-field-" + item["fieldKey"],
        "commit": "Enter", "draftUncommitted": True, "heading": item["heading"],
        "ownerBefore": item["ownerFields"], "ownerAfter": item["ownerFields"],
        "before": item["initialValue"], "entered": item["finalValue"], "after": item["finalValue"],
    }, f'{item["key"]}: wrong geometry, ownership or Enter transaction')


def verify_open(evidence, environment):
    require(evidence["status"] == "PASS" and evidence["action"] == "open" and evidence["studioPid"] == environment["pid"]
            and evidence["exe"] == "tikzarium-studio-tauri.exe"
            and evidence["studioSession"] == evidence["helperSession"] > 0
            and evidence["windowStation"] == "winsta0" and evidence["helperDesktop"] == "default"
            and evidence["filenameCandidatesUnder1148"] == 1 and evidence["verifiedIdOk"] is True
            and evidence["filenameVerified"] is True and evidence["submitted"] is True and evidence["dialogClosed"] is True,
            "The native Open dialog receipt is missing or out of scope")
    require((evidence["filenameMethod"], evidence["submitMethod"]) in (
        ("SendInput", "SendInput/Enter"), ("SendInput", "WM_COMMAND/IDOK"), ("WM_SETTEXT", "WM_COMMAND/IDOK"),
    ), "Unexpected native Open dialog method")
    return evidence


def verify_build(archive, members, key, phase, build, item, ipc, environment):
    phase_id = f"{key}-{phase}"
    prefix = f"evidence/{phase_id}"
    expected = item["edited"] if phase == "edited" else item["original"]
    source_sha = digest(expected)
    require(build["dependencyHashesVerified"] is True and build["dependenciesCount"] >= 1,
            f"{phase_id}: native source provenance verification failed")
    revision = str(build["revision"])
    require(re.fullmatch(r"\d+", revision)
            and re.search(rf"Актуален\s*·\s*ревизия #{revision}\b", build["freshness"])
            and "XeLaTeX" in build["freshness"] and "XeLaTeX" in build["engineLabel"],
            f"{phase_id}: PDF freshness does not match the saved revision")
    require(ipc["ok"] is True and ipc["sourceDigest"] == source_sha
            and str(ipc["revision"]) == revision and ipc["status"] == 200
            and ipc["responseHasPdf"] is True and ipc["responseHasRaster"] is True
            and ipc["dependencyHashesVerified"] is True and ipc["dependenciesCount"] == build["dependenciesCount"],
            f"{phase_id}: missing successful matching native Build IPC")
    source, pdf, raster = (archive.read(f"{prefix}.{extension}") for extension in ("tex", "pdf", "png"))
    require(source == expected and build["sourceSha256"] == source_sha,
            f"{phase_id}: exact saved TeX differs")
    require(pdf.startswith(b"%PDF-") and b"%%EOF" in pdf[-1024:] and digest(pdf) == build["pdfSha256"],
            f"{phase_id}: PDF signature, trailer, or digest differs")
    require(png_dimensions(raster) == build["dimensions"] and digest(raster) == build["rasterSha256"],
            f"{phase_id}: displayed PNG hash or dimensions differ")
    info = archive.read(f"{prefix}-pdfinfo.txt").decode("utf-8-sig", errors="replace")
    require(re.search(r"^Pages:\s+1\s*$", info, re.MULTILINE), f"{phase_id}: PDF is not one page")
    png_dimensions(archive.read(f"{prefix}-screen.png"))
    if phase in ("edited", "undo"):
        require(build["savedBeforeBuild"] is True, f"{phase_id}: missing Save before Build")
    if phase == "edited":
        verify_selection(build, item)
    if phase == "undo":
        require(type(build["undoCount"]) is int and build["undoCount"] == 1, f"{phase_id}: expected one Undo")
    return {
        "source_sha256": source_sha, "pdf_sha256": build["pdfSha256"], "raster_sha256": build["rasterSha256"],
        "revision": int(revision), "raster_dimensions": build["dimensions"],
        "recorder": verify_recorder(archive, members, prefix, build, key, environment),
    }


def verify_proof(proof_bytes, reference, expected):
    with zipfile.ZipFile(BytesIO(proof_bytes)) as archive:
        members = checked_zip(archive)
        if "evidence/results.json" not in members:
            first_line = ""
            if "launcher-error.txt" in members:
                message = archive.read("launcher-error.txt").decode("utf-8-sig", errors="replace")
                first_line = next((line.strip() for line in message.splitlines() if line.strip()), "")[:240]
            raise ValueError("No native evidence report" + (f". Launcher: {first_line}" if first_line else ""))
        report = read_json(archive.read("evidence/results.json"))
        require(report["status"] == "PASS" and report["step"] == "complete" and report["errors"] == [],
                f'No complete native PASS (step {report.get("step")})')
        environment = check_provenance(archive, report, expected)
        fixtures = report["fixtures"]
        keys = tuple(fixture["key"] for fixture in fixtures)
        require(keys == KEYS or keys in PARTS or (len(keys) == 1 and keys[0] in KEYS), "Unexpected fixture order or scope")
        require(set(report["opens"]) == set(keys), "Incomplete receipts for the native Open dialogs")
        phase_names = ("before", "edited", "undo")
        expected_ids = {f"{key}-{phase}" for key in keys for phase in phase_names}
        require(set(report["phases"]) == expected_ids, "Absent or unexpected phase")
        require({name for name in members if name.endswith(".pdf")} == {f"evidence/{id}.pdf" for id in expected_ids},
                "Unexpected set of authored PDFs")
        requests = [event for event in report["nativeIpc"] if event["command"] == ENGINE and "sourceDigest" in event]
        require(len(requests) == len(expected_ids), "Unexpected number of native renderer responses")
        accepted_cases = {}
        for case_index, (fixture, key) in enumerate(zip(fixtures, keys)):
            item = reference[key]
            expected_fixture = {name: item[name] for name in (
                "key", "sha256", "editedSha256", "fixtureCommit", "statementId", "line", "editLine", "tool",
                "fieldKey", "initialValue", "finalValue",
            )}
            require(fixture == expected_fixture, f"{key}: incorrect fixture metadata")
            require(archive.read(f"projects/{key}/{key}.tex") == item["original"], f"{key}: final project bytes changed")
            open_receipt = verify_open(report["opens"][key], environment)
            accepted = {}
            for index, phase in enumerate(phase_names):
                ordinal = case_index * len(phase_names) + index + 1
                build = report["phases"][f"{key}-{phase}"]
                require(build["buildOrdinal"] == ordinal, f"{key}: nonconsecutive positive Build ordinals")
                accepted[phase] = verify_build(archive, members, key, phase, build, item, requests[ordinal - 1], environment)
            before, edited, undo = (accepted[phase] for phase in phase_names)
            require(before["raster_sha256"] == undo["raster_sha256"] != edited["raster_sha256"]
                    and before["raster_dimensions"] == undo["raster_dimensions"],
                    f"{key}: the edit did not change and one Undo did not restore the raster")
            for phase in ("edited", "undo"):
                delta = report["phases"][f"{key}-{phase}"]["rasterDelta"]
                dimensions = [max(a, b) for a, b in zip(before["raster_dimensions"], accepted[phase]["raster_dimensions"])]
                changed = delta["changedPixels"]
                require([delta["width"], delta["height"]] == dimensions
                        and (0 < changed <= delta["width"] * delta["height"] if phase == "edited" else changed == 0),
                        f"{key}: invalid {phase} pixel difference")
                accepted[phase]["changed_pixels"] = changed
            require(before["revision"] == undo["revision"] < edited["revision"],
                    f"{key}: Undo did not restore the original source revision")
            accepted_cases[key] = {"status": "PASS", "fixture_id": key, "line": item["line"], "statement_id": item["statementId"],
                "edit_line": item["editLine"], "field": item["fieldKey"], "tool": item["tool"],
                "value_before": item["initialValue"], "value_after": item["finalValue"], "owner_fields": item["ownerFields"],
                "open": open_receipt, "phases": accepted}
        return {"sha256": digest(proof_bytes), "fixture_ids": list(keys), "cases": accepted_cases,
                "platform": {key: environment[key] for key in ("os", "build", "webview", "pid")}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--proof", type=Path, action="append", required=True, help="Native proof ZIP, repeat for one-case runs")
    parser.add_argument("--receipt", type=Path, required=True, help="Independent exact build receipt JSON")
    parser.add_argument("--out", type=Path, required=True, help="New ZIP with original proofs and results.json")
    parser.add_argument("--report", type=Path, help="Optional separate JSON report file")
    args = parser.parse_args()
    try:
        require(not args.out.exists(), f"Output already exists: {args.out}")
        if args.report is not None:
            require(args.report.resolve() != args.out.resolve() and not args.report.exists(),
                    f"Report path aliases ZIP output or already exists: {args.report}")
        reference_raw, cases = read_reference()
        receipt_raw = args.receipt.read_bytes()
        expected = checked_receipt(receipt_raw)
        proofs = []
        verified = {}
        indexed = {}
        for number, path in enumerate(args.proof, start=1):
            require(path.stat().st_size <= 64 * 1024 * 1024, f"{path.name}: archive exceeds 64 MiB")
            raw = path.read_bytes()
            try:
                native = verify_proof(raw, cases, expected)
            except (ValueError, KeyError, TypeError, AttributeError, IndexError, OSError, RuntimeError, zipfile.BadZipFile) as error:
                raise ValueError(f"{path.name}: {error}") from error
            native_cases = native.pop("cases")
            require(not (native_cases.keys() & verified.keys()), f"{path.name}: duplicate fixture coverage")
            verified.update(native_cases)
            member = f"proofs/run-{number}.zip"
            indexed[member] = native
            proofs.append((member, raw))
        require(set(verified) == set(KEYS), f"Missing fixtures: {', '.join(sorted(set(KEYS) - set(verified)))}")
        result = {"status": "PASS", "build": expected, "receipt_sha256": digest(receipt_raw),
                  "fixture_manifest_sha256": digest(reference_raw),
                  "positive_builds": sum(len(case["phases"]) for case in verified.values()),
                  "verified_recorders": sum(build["recorder"]["status"] == "PASS" for case in verified.values()
                                            for build in case["phases"].values()),
                  "archives": indexed, "cases": verified}
        result_raw = json_bytes(result)
        output = BytesIO()
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("results.json", result_raw)
            archive.writestr("build-receipt.json", receipt_raw)
            archive.writestr("fixture-manifest.json", reference_raw)
            for member, raw in proofs:
                archive.writestr(member, raw, compress_type=zipfile.ZIP_STORED)
        with zipfile.ZipFile(output) as archive:
            require(archive.testzip() is None, "Final ZIP CRC check failed")
        with args.out.open("xb") as handle:
            handle.write(output.getvalue())
        if args.report is not None:
            with args.report.open("xb") as handle:
                handle.write(result_raw)
        sys.stdout.buffer.write(result_raw)
        return 0
    except (ValueError, KeyError, TypeError, AttributeError, IndexError, OSError, RuntimeError, zipfile.BadZipFile) as error:
        sys.stdout.buffer.write(json_bytes({"status": "FAIL", "error": str(error)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
