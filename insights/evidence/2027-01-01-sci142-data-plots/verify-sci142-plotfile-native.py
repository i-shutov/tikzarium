#!/usr/bin/env python3
"""Verify and pack original SCI142 Win11 data-series evidence."""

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
CASES = {"l3data143": "AK-F14_3", "l3data151": "AK-F15_1", "l3data212": "AK-F21_2"}
REFERENCE_SHA256 = "28d5a950c5894198446f0569a5809e71b35c76691db1e4ee41f4089d387443e6"
SENTINEL = "data/F20_1_heat.dat"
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
    source = {item["key"]: item for item in read_json(raw)}
    require(set(source) == set(CASES.values()), "Unexpected fixture identifiers")
    all_data = set()
    for key, item in source.items():
        directory = HERE / "fixtures" / key
        original = (directory / "figure.tex").read_bytes()
        require(digest(original) == item["sha256"], f"{key}: changed canonical TeX")
        lines = original.splitlines(keepends=True)
        index = item["line"] - 1
        before = item["fromText"].encode()
        after = item["toText"].encode()
        require(lines[index].count(before) == 1, f"{key}: ambiguous source edit")
        lines[index] = lines[index].replace(before, after)
        edited = b"".join(lines)
        require(digest(edited) == item["editedSha256"], f"{key}: wrong expected edit SHA-256")
        deps = item["dependencies"]
        require(item["target"] in deps and SENTINEL in deps, f"{key}: incomplete data set")
        require(all(re.fullmatch(r"data/[A-Za-z0-9_]+\.dat", name) for name in deps),
                f"{key}: unexpected asset paths")
        actual = {f"data/{path.name}" for path in (directory / "data").iterdir() if path.is_file()}
        require(actual == set(deps), f"{key}: copied dependency paths differ")
        for relative, expected in deps.items():
            require(digest((directory / relative).read_bytes()) == expected,
                    f"{key}: changed canonical data {relative}")
        all_data.update(deps)
        item["original"] = original
        item["edited"] = edited
    require(len(all_data - {SENTINEL}) == 13, "Expected 13 plot data files and one shared sentinel")
    return raw, source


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


def verify_recorder(archive, members, prefix, build, key, dependencies, environment):
    member = prefix + ".fls"
    recorder = build["recorder"]
    if recorder is None:
        require(member not in members, f"{prefix}: unaccounted recorder")
        return {"status": "NOT_CAPTURED"}
    raw = archive.read(member)
    require(digest(raw) == recorder["sha256"], f"{prefix}: recorder hash mismatch")
    lines = raw.decode("utf-8-sig", errors="replace").splitlines()
    pwd = next((line[4:] for line in lines if line.startswith("PWD ")), None)
    require(pwd and ntpath.isabs(windows_path(pwd)), f"{prefix}: malformed recorder PWD")
    cwd = windows_path(pwd)
    project = windows_path(ntpath.join("projects", key), environment["run"])
    inputs = {windows_path(line[6:], cwd) for line in lines if line.startswith("INPUT ")}
    filenames = {f"{key}.tex", *dependencies}
    expected = {windows_path(name, project) for name in filenames}
    require(set(recorder["projectInputs"]) == filenames and expected <= inputs,
            f"{prefix}: recorder omits the exact saved source or a data dependency")
    asset_root = ntpath.join(project, "data") + "\\"
    scoped_data = {name for name in inputs if name.startswith(asset_root) and name.endswith(".dat")}
    require(scoped_data == {windows_path(dep, project) for dep in dependencies},
            f"{prefix}: recorder has an unexpected project data file")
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
    selection = build["selection"]
    require(selection == {
        "route": "figure-explorer-code → inspector-clean-primitive-card",
        "statementId": item["statementId"], "line": item["line"],
        "resource": "\\datadir/" + PurePosixPath(item["target"]).name,
        "property": "Толщина файловой серии", "before": item["initialValue"], "after": item["finalValue"],
    }, f'{item["key"]}: wrong Inspector selection or value')


def verify_build(archive, members, key, phase, build, item, ipc, environment):
    phase_id = f"{key}-{phase}"
    prefix = f"evidence/{phase_id}"
    expected = item["edited"] if phase == "edited" else item["original"]
    source_sha = digest(expected)
    dependencies = item["dependencies"]
    require(build["dependenciesBefore"] == dependencies == build["dependenciesAfter"]
            and build["dependencyHashesVerified"] is True and build["dependenciesCount"] >= len(dependencies) + 1,
            f"{phase_id}: dependency verification or SHA-256 differs")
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
        "recorder": verify_recorder(archive, members, prefix, build, key, dependencies, environment),
    }


def verify_missing(archive, members, report, item, rejected_ipc, accepted):
    key, target = item["key"], item["target"]
    phase = report["phases"][key + "-missing"]
    undo = accepted["undo"]
    expected = item["dependencies"]
    require(phase["verifiedBefore"] == expected
            and phase["verifiedMissing"] == (expected | {target: None}),
            f"{key}: the missing phase changed an unrelated dependency")
    require(phase["rejected"] == rejected_ipc and rejected_ipc["ok"] is False
            and rejected_ipc["sourceDigest"] == item["sha256"]
            and int(rejected_ipc["revision"]) == undo["revision"]
            and rejected_ipc["responseHasPdf"] is False and rejected_ipc["responseHasRaster"] is False
            and phase["newSuccessfulIpcCount"] == 0, f"{key}: expected one native rejection for unchanged saved TeX")
    diagnostics = rejected_ipc["diagnostics"]
    require(any(issue.get("line") == item["line"] and issue.get("severity") == "error"
                and target in issue.get("message", "") for issue in diagnostics),
            f"{key}: no exact line-24 missing-data diagnostic")
    require("Показана сборка ревизии #" in phase["ui"]["staleTitle"]
            and "Показан предыдущий PDF" in phase["ui"]["freshness"], f"{key}: missing stale PDF indicator")
    require(phase["retainedLastSuccessfulPdfSha256"] == undo["pdf_sha256"],
            f"{key}: previous PDF identity differs")
    prefix = f"evidence/{key}-missing"
    require(prefix + ".pdf" not in members, f"{key}: rejection unexpectedly published a PDF")
    retained = archive.read(prefix + ".png")
    require(png_dimensions(retained) == undo["raster_dimensions"]
            and digest(retained) == phase["retainedRasterSha256"] == undo["raster_sha256"],
            f"{key}: stale preview differs from the last successful raster")
    png_dimensions(archive.read(prefix + "-screen.png"))
    require(report["restoredDependency"] == {"path": target, "sha256": expected[target]},
            f"{key}: the original .dat was not restored")
    require(accepted["recovered"]["revision"] == undo["revision"]
            and accepted["recovered"]["raster_sha256"] == undo["raster_sha256"],
            f"{key}: recovery changed TeX revision or restored pixels")
    return {"status": "PASS", "missing_path": target, "line": item["line"], "revision": undo["revision"],
            "retained_pdf_sha256": undo["pdf_sha256"], "retained_raster_sha256": undo["raster_sha256"],
            "recovered_pdf_sha256": accepted["recovered"]["pdf_sha256"], "restored_asset_sha256": expected[target]}


def verify_proof(proof_bytes, item, expected):
    key = item["key"]
    negative = key == CASES["l3data143"]
    with zipfile.ZipFile(BytesIO(proof_bytes)) as archive:
        members = checked_zip(archive)
        if "evidence/results.json" not in members:
            first_line = ""
            if "launcher-error.txt" in members:
                message = archive.read("launcher-error.txt").decode("utf-8-sig", errors="replace")
                first_line = next((line.strip() for line in message.splitlines() if line.strip()), "")[:240]
            raise ValueError(f"{key}: no native evidence report" + (f". Launcher: {first_line}" if first_line else ""))
        report = read_json(archive.read("evidence/results.json"))
        require(report["status"] == "PASS" and report["step"] == "complete" and report["errors"] == [],
                f"{key}: no complete native PASS")
        environment = check_provenance(archive, report, expected)
        fixture = {name: item[name] for name in ("key", "sha256", "editedSha256", "line",
                                                   "statementId", "target", "dependencies")}
        require(report["fixtures"] == [fixture], f"{key}: wrong fixture metadata")
        project = f"projects/{key}"
        require(archive.read(f"{project}/{key}.tex") == item["original"], f"{key}: final project TeX differs")
        expected_assets = {f"{project}/{name}": checksum for name, checksum in item["dependencies"].items()}
        require({name for name in members if name.startswith(f"{project}/data/")} == set(expected_assets),
                f"{key}: saved project .dat paths differ")
        for name, checksum in expected_assets.items():
            require(digest(archive.read(name)) == checksum, f"{key}: changed saved data file {name}")
        phases = ("before", "edited", "undo", "recovered") if negative else ("before", "edited", "undo")
        expected_ids = {f"{key}-{phase}" for phase in phases}
        if negative:
            expected_ids.add(f"{key}-missing")
        require(set(report["phases"]) == expected_ids, f"{key}: absent or extra phase")
        require({name for name in members if name.endswith(".pdf")} == {f"evidence/{key}-{phase}.pdf" for phase in phases},
                f"{key}: unexpected set of authored PDFs")
        requests = [event for event in report["nativeIpc"] if event["command"] == ENGINE and "sourceDigest" in event]
        wanted = ["before", "edited", "undo", "missing", "recovered"] if negative else list(phases)
        require(len(requests) == len(wanted), f"{key}: unexpected number of native renderer responses")
        ipc_by_phase = dict(zip(wanted, requests))
        accepted = {}
        for ordinal, phase in enumerate(phases, start=1):
            build = report["phases"][f"{key}-{phase}"]
            require(build["buildOrdinal"] == ordinal, f"{key}: nonconsecutive positive Build ordinals")
            accepted[phase] = verify_build(archive, members, key, phase, build, item, ipc_by_phase[phase], environment)
        before, edited, undo = (accepted[phase] for phase in ("before", "edited", "undo"))
        require(before["raster_sha256"] == undo["raster_sha256"] != edited["raster_sha256"]
                and before["raster_dimensions"] == undo["raster_dimensions"],
                f"{key}: the edit did not change and one Undo did not restore the raster")
        for phase in ("edited", "undo"):
            delta = report["phases"][f"{key}-{phase}"]["rasterDelta"]
            positive = phase == "edited"
            expected_size = [max(a, b) for a, b in zip(before["raster_dimensions"], accepted[phase]["raster_dimensions"])]
            require([delta["width"], delta["height"]] == expected_size
                    and (0 < delta["changedPixels"] <= delta["width"] * delta["height"] if positive
                         else delta["changedPixels"] == 0), f"{key}: invalid {phase} pixel difference")
            accepted[phase]["changed_pixels"] = delta["changedPixels"]
        require(before["revision"] == undo["revision"] < edited["revision"],
                f"{key}: Undo did not restore the original source revision")
        rejection = verify_missing(archive, members, report, item, ipc_by_phase["missing"], accepted) if negative else None
        return {"status": "PASS", "archive_sha256": digest(proof_bytes), "fixture_id": key,
                "platform": {key: environment[key] for key in ("os", "build", "webview", "pid")},
                "phases": accepted, "dependencies": item["dependencies"], "missing_and_recovered": rejection}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in CASES:
        parser.add_argument(f"--{name}", type=Path, required=True, help=f"Native proof ZIP for {CASES[name]}")
    parser.add_argument("--receipt", type=Path, required=True, help="Independent exact build receipt JSON")
    parser.add_argument("--out", type=Path, required=True, help="New ZIP with original proofs and results.json")
    parser.add_argument("--report", type=Path, help="Optional separate JSON report file")
    args = parser.parse_args()
    try:
        require(not args.out.exists(), f"Output already exists: {args.out}")
        if args.report is not None:
            require(args.report.resolve() != args.out.resolve() and not args.report.exists(),
                    f"Report path aliases ZIP output or already exists: {args.report}")
        reference_raw, reference = read_reference()
        receipt_raw = args.receipt.read_bytes()
        expected = checked_receipt(receipt_raw)
        proofs = {}
        verified = {}
        for label, key in CASES.items():
            path = getattr(args, label)
            require(path.stat().st_size <= 64 * 1024 * 1024, f"{key}: archive exceeds 64 MiB")
            raw = path.read_bytes()
            try:
                verified[key] = verify_proof(raw, reference[key], expected)
            except (ValueError, KeyError, TypeError, AttributeError, IndexError, OSError, RuntimeError, zipfile.BadZipFile) as error:
                raise ValueError(f"{label} ({path.name}): {error}") from error
            proofs[label] = raw
        positive_count = sum(len(result["phases"]) for result in verified.values())
        recorder_count = sum(build["recorder"]["status"] == "PASS" for result in verified.values()
                             for build in result["phases"].values())
        result = {"status": "PASS", "build": expected, "receipt_sha256": digest(receipt_raw),
                  "fixture_manifest_sha256": digest(reference_raw), "positive_builds": positive_count,
                  "rejected_builds": 1, "verified_recorders": recorder_count, "cases": verified}
        result_raw = json_bytes(result)
        output = BytesIO()
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("results.json", result_raw)
            archive.writestr("build-receipt.json", receipt_raw)
            archive.writestr("fixture-manifest.json", reference_raw)
            for label, raw in proofs.items():
                archive.writestr(f"proofs/{label}.zip", raw, compress_type=zipfile.ZIP_STORED)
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
