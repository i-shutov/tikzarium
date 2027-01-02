"""Replay the three real PDFs and correlate the stopped XeLaTeX tree with native IPC."""

import argparse
from datetime import datetime
from hashlib import sha256
import importlib.util
import json
import ntpath
from pathlib import Path
import re
import zipfile

import pymupdf


ROOT = Path(__file__).parent
PHASES = ("A-baseline", "B-fresh", "A-recovered")
EXPECTED_COMMIT = "6064ca698927024a1c33fab684c86ac289ccac27"
HARNESS_SHA256 = "011d346750f890176aab8fc6954cc87fe79220e95b275e4297b481482caae0e0"


def verify(condition, detail):
    if not condition:
        raise ValueError(detail)


def digest(data):
    return sha256(data).hexdigest()


def timestamp(iso_date):
    return datetime.fromisoformat(iso_date.replace("Z", "+00:00")).timestamp() * 1000


def vector_geometry(pdf_by_phase):
    result = {}
    for phase in PHASES:
        is_b = phase == "B-fresh"
        color = (0.0, 0.0, 1.0) if is_b else (1.0, 0.0, 0.0)
        with pymupdf.open(stream=pdf_by_phase(phase), filetype="pdf") as doc:
            verify(len(doc) == 1, f"{phase}: expected one actual PDF page")
            page = doc[0]
            figure = [drawing for drawing in page.get_drawings() if drawing["fill"] == color]
            verify(len(figure) == 1, f"{phase}: expected one colored path")
            drawing = figure[0]
            verify([item[0] for item in drawing["items"]] == ["l"] * (3 if is_b else 4),
                   f"{phase}: expected the author triangle or rectangle")
            result[phase] = {"page_bp": list(page.rect), "bounds_bp": list(drawing["rect"]), "fill": list(color)}
    before = result["A-baseline"]["bounds_bp"]
    after = result["A-recovered"]["bounds_bp"]
    verify(all(abs(before[i] - after[i]) < 0.005 for i in (0, 1, 3)),
           "A recovery moved an unintended edge")
    delta = after[2] - before[2]
    verify(abs(delta - 72 / 2.54 * 0.5) < 0.005, "A right edge did not move right by 0.5 cm")
    return {"phases": result, "A_right_edge_delta_bp": delta}


def verify_proof(proof, expected, helper):
    harness_path = ROOT / "Win11-native-build-stop-harness.zip"
    verify(digest(harness_path.read_bytes()) == HARNESS_SHA256, "Unexpected fixture harness")
    with zipfile.ZipFile(harness_path) as harness:
        a = harness.read("fixtures/stop-A.tex")
        b = harness.read("fixtures/stop-B.tex")
        suite = json.loads(harness.read("fixtures.json"))
        workload = harness.read("qa-driver-load.tex")
    with zipfile.ZipFile(proof) as archive:
        helper.checked_zip(archive)
        read = archive.read
        read_json = lambda name: json.loads(read(name).decode("utf-8-sig"))
        report = read_json("evidence/results.json")
        verify(report["status"] == "PASS" and report["step"] == "complete", "Native run did not complete")
        verify(report["sourceSha"] == EXPECTED_COMMIT, "Unexpected exact commit")
        environment = helper.check_provenance(archive, report, expected)
        if "watcher-exit.json" in archive.namelist():
            watcher_exit = read_json("watcher-exit.json")
            verify(watcher_exit["exited"] is True and watcher_exit["exitCode"] == 0
                   and isinstance(watcher_exit["watcherPid"], int) and watcher_exit["watcherPid"] > 0,
                   "The observer process itself did not exit successfully")

        heavy = a.replace(b"QaHeavy{0}", b"QaHeavy{1}")
        recovered = a.replace(b"rectangle (2.5,1.5)", b"rectangle (3.0,1.5)")
        verify(suite == read_json("evidence/fixture-manifest.json"), "Fixture manifest differs")
        sources = {
            "A-baseline.tex": a, "B-fresh.tex": b, "A-recovered.tex": recovered, "A-final-disk.tex": recovered,
            "B-final-disk.tex": b, "A-cancelled-saved.tex": heavy,
        }
        for file, content in sources.items():
            verify(read("evidence/" + file) == content, f"{file}: source bytes differ")
        for doc, source in {"A": a, "B": b}.items():
            filename = "stop-" + doc + ".tex"
            original = report["opens"][filename]
            receipt = original["nativeOpen"]
            intended = helper.windows_path(ntpath.join("projects", doc, filename), environment["run"])
            verify(original["injectedPickerResults"] == 1 and original["observedNativeOpens"] == 1
                   and receipt["sourceSha256"] == digest(source) and receipt["filename"] == filename
                   and receipt["requestedDocId"] == receipt["responseDocId"] and receipt["lineEnding"] == "LF"
                   and receipt["responseStatus"] == 200 and receipt["responseKind"] == "ok"
                   and all(helper.windows_path(path) == intended for path in
                           (receipt["requestedPath"], receipt["responsePath"], original["stagedPath"])),
                   f"{filename}: picker selection and real Open are not tied to the initial source")
        verify(read("projects/A/stop-A.tex") == recovered and read("projects/B/stop-B.tex") == b,
               "Original terminal project files differ")
        verify(read("projects/A/qa-driver-load.tex") == workload == read("evidence/qa-driver-load.tex"),
               "Actual test workload differs")

        stop = report["stop"]
        driver = read_json("process-driver.json")
        exit_state = read_json("process-exit.json")
        verify(driver == stop["driver"] and exit_state == stop["processExit"], "Raw process proof differs")
        verify(driver["studioPid"] == environment["pid"] and driver["hold"] == "none"
               and all(driver[key] == exit_state[key] for key in ("parentPid", "driverPid")),
               "Process identity or watcher mode differs")
        verify(re.fullmatch(r"(?:miktex-)?x?dvipdfmx\.exe", ntpath.basename(driver["driverExe"]), re.I)
               and re.search(r'(?:^|\s)-o\s+.+\.pdf(?:"|\s|$)', driver["driverCommandLine"], re.I)
               and "-recorder" in driver["parentCommandLine"],
               "Live driver and real XeLaTeX commands were not captured")
        verify(exit_state["parentExited"] and exit_state["driverExited"] and exit_state["studioAlive"]
               and isinstance(exit_state["driverExitCode"], int) and exit_state["driverExitCode"] != 0,
               "Watcher did not confirm both actual process exits")
        press = stop["stopPress"]
        verify(press["trusted"] and press["owned"] and press["pointerType"] == "mouse" and press["button"] == 0,
               "No trusted pointer press on the actual Stop control")
        verify(timestamp(driver["observedAt"]) <= press["atMs"]
               and min(timestamp(exit_state[k]) for k in ("parentExitAt", "driverExitAt")) >= press["atMs"] - 20,
               "Actual process exits are outside the Stop interval")
        native_requests = report["nativeRequests"]
        native_responses = report["nativeIpc"]
        cancel = stop["cancelIpc"]
        cancelled_run = stop["cancelledRender"]
        verify([entry for entry in native_requests if entry["command"] == "tz_cancel_active_build"] == [cancel["request"]],
               "Expected exactly one native Stop request")
        verify(cancel["request"]["target"] == "tex" and cancel["request"]["atMs"] >= press["atMs"]
               and cancel["response"]["value"] is True,
               "Actual native Stop did not acknowledge the TeX target")
        for exchange in (cancel, cancelled_run, stop["autoSave"], report["recovery"]["save"]):
            verify(exchange["request"] in native_requests and exchange["response"] in native_responses
                   and exchange["response"]["requestIndex"] == exchange["request"]["index"]
                   and exchange["response"]["status"] == 200 and exchange["response"]["responseKind"] == "ok",
                   "A reported native exchange is absent or mismatched")
        cancelled = cancelled_run["response"]
        verify(cancelled_run["request"]["source"].encode("utf-8") == heavy
               and cancelled["sourceDigest"] == digest(heavy) and cancelled["ok"] is False
               and cancelled["diagnostic"] == "Сборка отменена пользователем."
               and not cancelled["responseHasPdf"] and not cancelled["responseHasRaster"],
               "Cancelled build did not return the exact no-output cancellation")
        for stage, source, prior in ((stop["autoSave"], heavy, a), (report["recovery"]["save"], recovered, heavy)):
            verify(stage["request"]["source"].encode("utf-8") == source
                   and stage["request"]["expectedBaselineSha256"] == digest(prior)
                   and stage["response"]["value"]["sha256"] == digest(source), "Native Save receipt differs")
        for stage in ("uiAfterSwitchToB", "uiReturnedToA"):
            verify(not stop[stage]["rasterPresent"] and "Актуален" not in (stop[stage]["freshness"] or ""),
                   f"{stage}: an old PDF leaked into the selected document")
        for entry in report["switches"].values():
            verify(entry["keydown"]["trusted"] and entry["keydown"]["key"] in ("ArrowUp", "ArrowDown"),
                   "A document switch lacked a trusted selector keydown")
        verify(report["switches"]["A-to-B-with-unsaved-source"]["expectGuard"]
               and report["switches"]["A-to-B-with-unsaved-source"]["stayPress"]["trusted"]
               and "Несохранённые изменения в stop-A.tex" in report["switches"]["A-to-B-with-unsaved-source"]["guardText"],
               "Unsaved pending edits did not get the actual keep/discard guard")

        recorder_jobs = {}
        stopped_recorder_captured = stop["recorderStatus"] == "captured"
        verify(stopped_recorder_captured
               or stop["recorderStatus"] == "not-captured-before-kill" and not stop.get("recorder"),
               "Unexpected recorder status for the terminated process")
        verify(("evidence/A-cancelled.fls" in archive.namelist()) == stopped_recorder_captured,
               "Cancelled recorder metadata disagrees with archive entries")
        build_events = [event for event in native_responses
                        if event["command"] == "tz_render_pdf_underlay" and event.get("ok") is True]
        verify(len(build_events) == len(PHASES), "Unexpected number of real successful builds")
        for ordinal, (phase, event) in enumerate(zip(PHASES, build_events), 1):
            phase_report = report["phases"][phase]
            verify(phase_report["buildOrdinal"] == ordinal and event == native_responses[phase_report["ipcIndex"]]
                   and event["sourceDigest"] == digest(sources[phase + ".tex"])
                   and event["dependencyHashesVerified"] and event["responseHasPdf"] and event["responseHasRaster"]
                   and phase_report["pdfSha256"] == digest(read("evidence/" + phase + ".pdf")),
                   f"{phase}: original native PDF/IPC mismatch")
        recorded_phases = (*PHASES, "A-cancelled") if stopped_recorder_captured else PHASES
        for phase in recorded_phases:
            original = read("evidence/" + phase + ".fls")
            evidence = stop["recorder"] if phase == "A-cancelled" else report["phases"][phase]["recorder"]
            lines = original.decode("utf-8-sig", errors="replace").splitlines()
            cwd = next(line[4:] for line in lines if line.startswith("PWD "))
            inputs = {helper.windows_path(line[6:], cwd) for line in lines if line.startswith("INPUT ")}
            doc = "B" if phase == "B-fresh" else "A"
            project = helper.windows_path(ntpath.join("projects", doc), environment["run"])
            expected_inputs = {helper.windows_path("stop-" + doc + ".tex", project)}
            if phase == "A-cancelled":
                expected_inputs.add(helper.windows_path("qa-driver-load.tex", project))
            log_basename = ntpath.splitext(evidence["job"].lower())[0] + ".log"
            outputs = {helper.windows_path(line[7:], cwd) for line in lines if line.startswith("OUTPUT ")}
            verify(digest(original) == evidence["sha256"]
                   and {path for path in inputs if path.startswith(project + "\\")} == expected_inputs
                   and any(ntpath.basename(path) == "xelatex.fmt" for path in inputs)
                   and any(path.startswith(environment["compilerTemp"] + "\\")
                           and ntpath.basename(path) == log_basename for path in outputs),
                   f"{phase}: original recorder did not identify expected sources and real XeLaTeX output")
            recorder_jobs[phase] = evidence["sha256"]
        return {
            "status": "PASS", "environment": environment, "driver": driver, "exit": exit_state,
            "order": stop["responseOrder"], "recorderSha256": recorder_jobs,
            "stoppedRecorderStatus": stop["recorderStatus"],
            "pdfGeometry": vector_geometry(lambda phase: read("evidence/" + phase + ".pdf")),
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--proof", type=Path)
    mode.add_argument("--local-fixture", type=Path)
    parser.add_argument("--receipt", type=Path)
    parser.add_argument("--axis-helper", type=Path)
    args = parser.parse_args()
    if args.local_fixture:
        result = vector_geometry(lambda phase: (args.local_fixture / phase / "figure.pdf").read_bytes())
    else:
        if not (args.receipt and args.axis_helper):
            parser.error("--proof also requires --receipt and --axis-helper")
        spec = importlib.util.spec_from_file_location("axis_native_helper", args.axis_helper)
        helper = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(helper)
        receipt = json.loads(args.receipt.read_text(encoding="utf-8-sig"))
        expected = dict(receipt, exe_sha256=receipt.get("exe_sha256", receipt.get("app_sha256")))
        result = verify_proof(args.proof, expected, helper)
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
