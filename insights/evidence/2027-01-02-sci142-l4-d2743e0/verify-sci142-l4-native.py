#!/usr/bin/env python3
"""Verify and pack exact SCI142 L4 Native Win11 Open and Build evidence."""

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
REFERENCE_SHA256 = "f5a135b85a8822451ccc3d847ae8e03bec09feb912d973ee482eec700a27d9ce"
KEY = r"(?:AK|SV)-[A-Z0-9_]+"
RESOURCE = r"(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\.(?:tex|tikz|dat|csv|pdf|png|jpg|jpeg)"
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
    require(manifest["schema"] == "SCI142_NATIVE_L4_BASELINE_1", "Unexpected fixture manifest schema")
    require(re.fullmatch(r"[a-f0-9]{40}", manifest["sourceCommit"]), "Invalid manifest source commit")
    require(re.fullmatch(r"[a-f0-9]{64}", manifest["r4ManifestSha256"]), "Invalid R4 manifest hash")
    cases = {item["key"]: item for item in manifest["cases"]}
    require(len(cases) == len(manifest["cases"]), "Duplicate fixture alias")
    for group, aliases in manifest["groups"].items():
        require(re.fullmatch(KEY, group) and group not in cases and 0 < len(aliases) <= 4
                and len(set(aliases)) == len(aliases) and set(aliases) <= cases.keys(), "Invalid bounded group")
    for key, item in cases.items():
        require(re.fullmatch(KEY, key), "Invalid fixture alias")
        base = cases[item["figureId"]]
        require(base["mode"] == "canonical" and base["sha256"] == item["canonicalSha256"]
                and base["r4SourcePath"] == item["r4SourcePath"], f"{key}: wrong canonical owner")
        require((item["mode"] == "canonical" and key == item["figureId"])
                or (item["mode"] == "variant" and key != item["figureId"]
                    and item["sha256"] != item["canonicalSha256"]
                    and item["variantDescription"] and item["variantProvenance"]), f"{key}: wrong attributed source")
        directory = HERE / "fixtures" / key
        source = (directory / "figure.tex").read_bytes()
        require(digest(source) == item["sha256"], f"{key}: exact source changed")
        source.decode("utf-8")
        for path, sha in item["dependencies"].items():
            require(re.fullmatch(RESOURCE, path) and digest((directory/path).read_bytes()) == sha,
                    f"{key}: wrong exact dependency {path}")
    return raw, manifest, cases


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


def verify_build(archive, prefix, build, item, ipc, environment):
    key = item["key"]
    expected = (HERE / "fixtures" / key / "figure.tex").read_bytes()
    source_sha = item["sha256"]
    dependencies = item["dependencies"]
    require(dependencies == build["dependenciesBefore"] == build["dependenciesAfter"]
            and build["dependencyHashesVerified"] is True and build["dependenciesCount"] >= len(dependencies) + 1,
            f"{prefix}: native source and dependency verification failed")
    revision = str(build["revision"])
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
    project_source = archive.read(f"projects/{key}/{key}.tex")
    require(project_source == expected, f"{prefix}: the end-of-run project source is different")
    for name, sha in dependencies.items():
        file = f"projects/{key}/{name}"
        require(archive.read(file) == (HERE / "fixtures" / key / name).read_bytes() and
                digest(archive.read(file)) == sha, f"{prefix}: the end-of-run dependency differs: {name}")
    return {
        "source_sha256": source_sha, "pdf_sha256": build["pdfSha256"], "raster_sha256": build["rasterSha256"],
        "revision": int(revision), "raster_dimensions": build["dimensions"], "freshness": build["freshness"],
        "build_ordinal": build["buildOrdinal"], "engine": build["engineLabel"], "diagnostics": build["diagnostics"],
        "dependency_sha256": dependencies, "dependencies_count": build["dependenciesCount"],
        "dependency_hashes_verified": True, "recorder": verify_recorder(archive, prefix, build, item, environment),
    }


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
        require(all(key in reference for key in keys), "Unknown native group or figure alias")
        require(report["fixtures"] == [reference[key] for key in keys], "Wrong native fixture order or metadata")
        open_method = report.get("openMethod", "native-dialog")
        require(open_method in ("native-dialog", "staged-picker-path-only"), "Unexpected Open method")
        picker_traces = grouped_picker_traces(report, selection, keys) if open_method == "staged-picker-path-only" else {}
        require(set(report["opens"]) == set(keys), "Incomplete receipts for native Open")
        phase_ids = [f'{key}-{reference[key]["mode"]}' for key in keys]
        require(set(report["phases"]) == set(phase_ids), "Absent or unexpected native phase")
        for extension in ("pdf", "fls", "tex"):
            require({name for name in members if name.startswith("evidence/") and name.endswith("." + extension)}
                    == {f"evidence/{id}.{extension}" for id in phase_ids}, f"Unexpected evidence .{extension} files")
        require({name for name in members if name.startswith("projects/")} == {
            f"projects/{key}/{path}" for key in keys for path in (f"{key}.tex", *reference[key]["dependencies"])
        }, "Unexpected or missing staged project files")
        requests = build_ipc_by_phase(report, phase_ids)
        verified = {}
        for ordinal, (key, phase_id, (ipc, retries)) in enumerate(zip(keys, phase_ids, requests), 1):
            item = reference[key]
            build = report["phases"][phase_id]
            require(build["buildOrdinal"] == ordinal, f"{key}: nonconsecutive native Build ordinal")
            if open_method == "staged-picker-path-only":
                open_receipt = verify_staged_picker(report["opens"][key], picker_traces[key], environment, item)
            else:
                open_receipt = verify_open(report["opens"][key], environment)
            prefix = "evidence/" + phase_id
            validated = verify_build(archive, prefix, build, item, ipc, environment)
            verified[key] = {"status": "PASS", "figure_id": item["figureId"], "alias": key, "mode": item["mode"],
                             "r4_source_path": item["r4SourcePath"], "canonical_source_sha256": item["canonicalSha256"],
                             "artifacts_prefix": prefix, "open_method": open_method, "open": open_receipt,
                             "build_retries": retries, **validated}
        require(len({case["recorder"]["job_directory"] for case in verified.values()}) == len(verified),
                "A native recorder job directory was reused")
        return {"sha256": digest(proof_bytes), "fixture_aliases": keys, "open_method": open_method, "cases": verified,
                "platform": {key: environment[key] for key in ("os", "build", "webview", "pid")}}


def expected_scope(args, manifest, reference):
    default = "all"
    requested = args.expect or [default]
    aliases = set()
    for name in requested:
        if name == "all":
            aliases.update(reference)
        elif name == "canonical":
            aliases.update(item["key"] for item in manifest["cases"] if item["mode"] == "canonical")
        elif name in manifest["groups"]:
            aliases.update(manifest["groups"][name])
        else:
            require(name in reference, f"Unknown expected scope: {name}")
            aliases.add(name)
    return aliases


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--proof", type=Path, action="append", required=True, help="Original native proof ZIP")
    parser.add_argument("--receipt", type=Path, required=True, help="Independent exact build receipt JSON")
    parser.add_argument("--expect", action="append", help="Exact expected alias/group, canonical, or all (default)")
    parser.add_argument("--out", type=Path, help="New ZIP including original proofs and results.json")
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
        require(expected["source_sha"] == manifest["sourceCommit"], "Build receipt has the wrong exact source commit")
        scope = expected_scope(args, manifest, reference)
        proofs, verified, index = [], {}, {}
        for ordinal, path in enumerate(args.proof, 1):
            raw = path.read_bytes()
            run = verify_proof(raw, manifest_raw, manifest, reference, expected)
            cases = run["cases"]
            require(not (cases.keys() & verified.keys()), f"{path.name}: duplicate fixture coverage")
            verified.update(cases)
            member = f"proofs/run-{ordinal}.zip"
            index[member] = {"source_file": path.name, **run}
            proofs.append((member, raw))
        require(verified.keys() == scope, f"Coverage mismatch; missing={sorted(scope - verified.keys())}; "
                                         f"unexpected={sorted(verified.keys() - scope)}")
        result = {"status": "PASS", "scope": "NATIVE_WIN11_BUILD_AND_RECORDER", "build": expected,
                  "receipt_sha256": digest(receipt_raw), "fixture_manifest_sha256": digest(manifest_raw),
                  "positive_builds": len(verified), "canonical_builds": sum(values["mode"] == "canonical" for values in verified.values()),
                  "variant_builds": sum(values["mode"] == "variant" for values in verified.values()),
                  "verified_recorders": len(verified),
                  "verified_retries": sum(len(values["build_retries"]) for values in verified.values()),
                  "archives": index, "cases": verified}
        result_raw = json_bytes(result)
        if args.out:
            with zipfile.ZipFile(args.out, "x", zipfile.ZIP_DEFLATED) as archive:
                archive.writestr("results.json", result_raw)
                archive.writestr("build-receipt.json", receipt_raw)
                archive.writestr("fixture-manifest.json", manifest_raw)
                for member, raw in proofs:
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
