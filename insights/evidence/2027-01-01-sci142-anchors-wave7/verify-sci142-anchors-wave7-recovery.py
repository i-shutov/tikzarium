"""Verify the completed prefix of the failed SCI142 anchor run without rewriting its evidence."""

import argparse
from io import BytesIO
import ntpath
from pathlib import Path
import re
import runpy
import sys
from types import SimpleNamespace
import zipfile


HERE = Path(__file__).resolve().parent
strict = SimpleNamespace(**runpy.run_path(str(HERE / "verify-sci142-anchors-wave7-native.py")))
COMMIT = "6a7e0245e4267f4cc3533f0867d1d1ac9eaa40e8"
FAILED_SHA256 = "d6b1e16a4688740f12ab0942de33f52f948bf1a9eff1204a1615e7a3d913ced6"
COMPLETED = strict.KEYS[:4]
RETRIES = strict.KEYS[4:]
PHASES = ("before", "edited", "undo")
FAILED_STEP = f"{RETRIES[0]}-before"
require = strict.require
checked_errors = (ValueError, KeyError, TypeError, AttributeError, IndexError, OSError, RuntimeError, zipfile.BadZipFile)


def read_archive(path):
    require(path.stat().st_size <= 64 * 1024 * 1024, f"{path.name}: archive exceeds 64 MiB")
    return path.read_bytes()


def failed_provenance(archive, report, expected):
    provenance = strict.read_json(archive.read("PROVENANCE.json"))
    launch = strict.read_json(archive.read("launch.json"))
    require(launch == report["launch"], "Launcher and report metadata disagree")
    require(report["sourceSha"] == launch["sourceSha"] == provenance["source_sha"] == expected["source_sha"],
            "Source commit mismatch")
    require(provenance["source_archive_sha256"] == expected["source_archive_sha256"], "Source archive mismatch")
    require(launch["frontendSha256"] == provenance["frontend_sha256"] == expected["frontend_sha256"],
            "Frontend bundle mismatch")
    require(launch["exeSha256"] == provenance["app_sha256"] == expected["exe_sha256"]
            and launch["additionalExeHashVerified"] is True, "Exact EXE receipt mismatch")
    require(provenance["profile"] == launch["builtProfile"] == "dev/custom-protocol"
            and provenance["cargo_exit"] == 0 and ntpath.basename(launch["exe"]).casefold() == "tikzarium-studio-tauri.exe",
            "Wrong executable or build profile")
    require(re.fullmatch(r"Microsoft Windows 11\b.*", launch["os"])
            and str(launch["build"]).isdigit()
            and int(launch["build"]) >= 22000 and launch["session"] > 0,
            "Expected an interactive Windows 11 session")
    webview = report["webview"]
    require(webview["url"] in ("http://tauri.localhost/", "https://tauri.localhost/")
            and re.fullmatch(r"(?:Edg|Chrome)/[0-9.]+", webview["browser"])
            and webview["viewport"] == [1440, 900], "Expected the native Tauri WebView2")
    cleanup = strict.read_json(archive.read("cleanup.json"))
    harness_exit = archive.read("exit-code.txt").decode("utf-8-sig").strip()
    require(cleanup == {"task_result": 1, "port_open": False, "task_registered": False}
            and harness_exit == "1", "Unexpected original workflow exit or cleanup state")
    compiler_temp = strict.windows_path(launch["compilerTemp"])
    profile, leaf = ntpath.split(compiler_temp)
    require(ntpath.isabs(compiler_temp) and leaf == "recorder-temp"
            and ntpath.basename(profile) == "webview-profile", "Unexpected private compiler directory")
    environment = {"os": launch["os"], "build": launch["build"], "webview": webview["browser"],
                   "pid": launch["launchPid"], "compilerTemp": compiler_temp, "run": ntpath.dirname(profile)}
    return environment, cleanup, int(harness_exit)


def verified_case(archive, members, report, key, item, requests, case_index, environment):
    require(archive.read(f"projects/{key}/{key}.tex") == item["original"], f"{key}: final project bytes changed")
    open_receipt = strict.verify_open(report["opens"][key], environment)
    builds = {}
    for index, phase in enumerate(PHASES):
        ordinal = case_index * len(PHASES) + index + 1
        build = report["phases"][f"{key}-{phase}"]
        require(build["buildOrdinal"] == ordinal, f"{key}: unexpected Build ordinal")
        builds[phase] = strict.verify_build(archive, members, key, phase, build, item, requests[ordinal - 1], environment)
    before, edited, undo = (builds[phase] for phase in PHASES)
    require(before["raster_sha256"] == undo["raster_sha256"] != edited["raster_sha256"]
            and before["raster_dimensions"] == undo["raster_dimensions"]
            and before["revision"] == undo["revision"] < edited["revision"],
            f"{key}: raster change or one-Undo restoration disagrees")
    for phase in ("edited", "undo"):
        delta = report["phases"][f"{key}-{phase}"]["rasterDelta"]
        width, height = (max(a, b) for a, b in zip(before["raster_dimensions"], builds[phase]["raster_dimensions"]))
        changed = delta["changedPixels"]
        require([delta["width"], delta["height"]] == [width, height]
                and (0 < changed <= width * height if phase == "edited" else changed == 0),
                f"{key}: invalid {phase} pixel difference")
        builds[phase]["changed_pixels"] = changed
    return {"status": "PASS", "fixture_id": key, "line": item["line"], "statement_id": item["statementId"],
            "anchor_before": item["initialValue"], "anchor_after": item["finalValue"], "node_label": item["label"],
            "package_object_id": item["packageObjectId"], "open": open_receipt, "phases": builds}


def verify_failed_group(raw, reference, expected):
    sha256 = strict.digest(raw)
    require(sha256 == FAILED_SHA256, "The original failed group ZIP does not match the pinned SHA-256")
    with zipfile.ZipFile(BytesIO(raw)) as archive:
        members = strict.checked_zip(archive)
        report = strict.read_json(archive.read("evidence/results.json"))
        require(report["status"] == "FAIL" and report["step"] == FAILED_STEP and report["errors"] == [],
                "The original group did not fail at the expected baseline phase")
        require(isinstance(report["failure"], str) and f"Timed out: {FAILED_STEP}:" in report["failure"],
                "The original harness failure stack differs")
        environment, cleanup, harness_exit = failed_provenance(archive, report, expected)
        names = ("key", "sha256", "editedSha256", "fixtureCommit", "statementId", "packageObjectId",
                 "line", "label", "initialValue", "finalValue")
        require(report["fixtures"] == [{field: reference[key][field] for field in names} for key in strict.KEYS],
                "Group fixture metadata differs from the original R4 sources")
        require(set(report["opens"]) == set((*COMPLETED, RETRIES[0])),
                "Unexpected Open receipts before the failed baseline")
        failed_open = strict.verify_open(report["opens"][RETRIES[0]], environment)
        phase_ids = {f"{key}-{phase}" for key in COMPLETED for phase in PHASES}
        require(set(report["phases"]) == phase_ids, "Unexpected or incomplete successful phases in the failed group")
        for suffix in (".pdf", ".fls"):
            require({name for name in members if name.endswith(suffix)} == {f"evidence/{id}{suffix}" for id in phase_ids},
                    f"Unexpected set of native {suffix} files")
        require(f"projects/{RETRIES[1]}/{RETRIES[1]}.tex" not in members, "The sixth case unexpectedly staged an input")
        failed_project = f"projects/{RETRIES[0]}/{RETRIES[0]}.tex"
        if failed_project in members:
            require(archive.read(failed_project) == reference[RETRIES[0]]["original"], "Failed baseline input changed")
        requests = [event for event in report["nativeIpc"] if event["command"] == strict.ENGINE]
        require(len(requests) == len(phase_ids) + 1, "Unexpected number of original renderer responses")
        rejected = requests[-1]
        require(rejected["status"] == 200 and rejected["ok"] is False
                and rejected["sourceDigest"] == reference[RETRIES[0]]["sha256"]
                and rejected["responseHasPdf"] is False and rejected["responseHasRaster"] is False
                and rejected["diagnostic"] == "TeX engine exceeded timeout of 45s",
                "The original baseline rejection differs")
        accepted = {key: verified_case(archive, members, report, key, reference[key], requests, index, environment)
                    for index, key in enumerate(COMPLETED)}
        failure = {"sha256": sha256, "status": report["status"], "step": report["step"], "harness_exit_code": harness_exit,
                   "cleanup": cleanup, "harness_failure": report["failure"], "native_rejection": rejected,
                   "failed_case_open": failed_open, "rejected_case": RETRIES[0], "unattempted_case": RETRIES[1],
                   "verified_completed_cases": list(COMPLETED),
                   "failed_engine_log_sha256": strict.digest(archive.read("failed-engine.log"))}
        return failure, accepted


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--failed-group", type=Path, required=True, help="Original failed group ZIP")
    parser.add_argument("--proof", "--one-shot", dest="retries", type=Path, action="append", default=[],
                        help="Complete one-case proof for AK-F10_3 or AK-F11_3 (repeatable)")
    parser.add_argument("--receipt", type=Path, required=True, help="Independent exact build receipt")
    parser.add_argument("--out", type=Path, help="Optional new archive keeping raw source ZIPs byte-for-byte")
    parser.add_argument("--report", type=Path, help="Optional new JSON report")
    args = parser.parse_args()
    try:
        paths = [path for path in (args.out, args.report) if path is not None]
        require(len(set(path.resolve() for path in paths)) == len(paths) and not any(path.exists() for path in paths),
                "Output path already exists or aliases another output")
        require(len(args.retries) <= len(RETRIES), "At most one one-shot per outstanding case")
        reference_raw, reference = strict.read_reference()
        receipt_raw = args.receipt.read_bytes()
        expected = strict.checked_receipt(receipt_raw)
        require(expected["source_sha"] == COMMIT, "Expected the exact 6a7e024 build receipt")
        group_raw = read_archive(args.failed_group)
        original_group, accepted = verify_failed_group(group_raw, reference, expected)
        proofs = {"proofs/original-failed-group.zip": group_raw}
        retry_reports = {}
        for path in args.retries:
            raw = read_archive(path)
            native = strict.verify_proof(raw, reference, expected)
            require(len(native["fixture_ids"]) == 1, f"{path.name}: expected an isolated one-shot proof")
            key, = native["fixture_ids"]
            require(key in RETRIES and key not in accepted, f"{path.name}: unexpected or repeated retry {key}")
            accepted.update(native["cases"])
            member = f"proofs/retry-{key}.zip"
            proofs[member] = raw
            retry_reports[key] = {"status": "PASS", "member": member, "sha256": native["sha256"], "platform": native["platform"]}
        pending = [key for key in RETRIES if key not in accepted]
        result = {"status": "PARTIAL" if pending else "VERIFIED_WITH_FAILED_GROUP",
                  "original_group": original_group, "retry_runs": retry_reports, "build": expected,
                  "complete_case_coverage": not pending, "pending_cases": pending,
                  "receipt_sha256": strict.digest(receipt_raw), "fixture_manifest_sha256": strict.digest(reference_raw),
                  "positive_builds": sum(len(case["phases"]) for case in accepted.values()),
                  "verified_recorders": sum(len(case["phases"]) for case in accepted.values()), "cases": accepted}
        output = strict.json_bytes(result)
        if args.out:
            packed = BytesIO()
            with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as archive:
                archive.writestr("results.json", output)
                archive.writestr("build-receipt.json", receipt_raw)
                archive.writestr("fixture-manifest.json", reference_raw)
                for member, raw in proofs.items():
                    archive.writestr(member, raw, compress_type=zipfile.ZIP_STORED)
            with zipfile.ZipFile(packed) as archive:
                require(archive.testzip() is None, "Aggregate archive failed CRC")
            with args.out.open("xb") as file:
                file.write(packed.getvalue())
        if args.report:
            with args.report.open("xb") as file:
                file.write(output)
        sys.stdout.buffer.write(output)
        return 2 if pending else 0
    except checked_errors as error:
        sys.stdout.buffer.write(strict.json_bytes({"status": "FAIL", "error": str(error)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
