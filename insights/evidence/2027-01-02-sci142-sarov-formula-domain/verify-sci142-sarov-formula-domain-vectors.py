#!/usr/bin/env python3
"""Verify two SCI142 formula endpoints in original native Win11 PDFs."""

import argparse
from dataclasses import dataclass
from hashlib import sha256
import importlib.util
from io import BytesIO
import json
from pathlib import Path
import re
import sys
from zipfile import BadZipFile, ZipFile

import pymupdf as pdf

ROOT = Path(__file__).resolve().parent
ORACLE_ROOT = ROOT.parent / "sci142-sarov-domain-next"
ORACLE_SHA = "03ab5c58b134521d1acc741cff051eddb66f8969aad340046f3fee73c8faec81"
PHASES = ("before", "edited", "undo")
EXPECTED = {
    "SV-031": {"color": (0, 0, 1), "line_count": 49, "scaled_cm": 3,
               "labels": {"Z=0", "Z", "I(Z)", "I1", "Z=L1", "∼Z2", "∼Z"}},
    "SV-034": {"color": (1, 0, 0), "line_count": 149, "scaled_cm": 1.5,
               "labels": {"x", "O", "y", "y=cos(x)"}},
}
TOLERANCE_BP = .02


@dataclass(frozen=True)
class Page:
    frame: tuple
    producer: str
    paths: tuple
    text: tuple
    labels: dict
    raster_sha256: str


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(raw):
    return sha256(raw).hexdigest()


def freeze(value):
    if isinstance(value, dict):
        return tuple(sorted((key, freeze(item)) for key, item in value.items()))
    if isinstance(value, (tuple, list, pdf.Point, pdf.Rect, pdf.Quad)):
        return tuple(freeze(item) for item in value)
    if isinstance(value, float):
        return round(value, 6)
    return value


def snapshot(raw):
    require(raw.startswith(b"%PDF-") and b"%%EOF" in raw[-1024:], "Expected a complete PDF")
    with pdf.open(stream=raw, filetype="pdf") as document:
        require(len(document) == 1 and not document.is_repaired, "Expected one intact PDF page")
        producer = document.metadata.get("producer", "")
        require("dvipdfmx" in producer.casefold(), "Expected the XeLaTeX PDF producer")
        page = document[0]
        require(not page.get_image_info(), "Expected a vector page without raster images")
        frame = freeze((page.rect, page.mediabox, page.cropbox, page.rotation))
        paths = tuple(page.get_drawings(extended=True))
        spans = page.get_texttrace()
        labels = {}
        for span in spans:
            label = "".join(chr(char[0]) for char in span["chars"] if not chr(char[0]).isspace())
            labels[span["seqno"]] = labels.get(span["seqno"], "") + label
        raster = page.get_pixmap(dpi=144)
        return Page(frame, producer, paths, freeze(spans), labels, digest(raster.samples))


def is_color(path, color):
    value = path.get("color")
    return value is not None and len(value) == 3 and all(abs(a - b) < .001 for a, b in zip(value, color))


def stroke(page, color, line_count):
    hits = [(index, path) for index, path in enumerate(page.paths) if is_color(path, color)
            and path.get("type") == "s" and len(path.get("items", ())) == line_count]
    require(len(hits) == 1, f"Expected exactly one {color} stroke with {line_count} segments")
    index, path = hits[0]
    require(abs(path["width"] - .797) < .02 and path["fill"] is None,
            "The selected curve is not the expected thick unfilled stroke")
    items = path["items"]
    require(all(item[0] == "l" and len(item) == 3 for item in items)
            and all(a[-1] == b[1] for a, b in zip(items, items[1:])),
            "The sampled curve must be a contiguous polyline")
    points = tuple(freeze(point) for point in (items[0][1], *(item[-1] for item in items)))
    require(all(a[0] < b[0] for a, b in zip(points, points[1:])), "The plot sample grid is not increasing in x")
    return index, path, points


def displacements(points):
    left_x, left_y = points[0]
    return tuple((x - left_x, left_y - y) for x, y in points)


def pair_delta(before, after):
    return tuple(b - a for a, b in zip(before, after))


def max_difference(before, after):
    require(len(before) == len(after), "Vertex counts differ")
    return max(abs(a - b) for left, right in zip(before, after) for a, b in zip(left, right))


def rounded(values):
    return [round(value, 6) for value in values]


def oracle_data(path, reference):
    raw = (path / "plot-only-local-results.json").read_bytes()
    require(digest(raw) == ORACLE_SHA, "Unexpected local plot-only oracle JSON SHA-256")
    data = json.loads(raw)
    require(data["scope"] == "ISOLATED_PLOT_ONLY_NOT_FULL_FIXTURE"
            and tuple(data["cases"]) == tuple(EXPECTED), "Unexpected plot-only oracle")
    verified = {}
    local = {}
    for fig, case in data["cases"].items():
        shape = EXPECTED[fig]
        grid = {}
        artifacts = {}
        for phase in PHASES:
            item = case[phase]
            source_field = "editedSha256" if phase == "edited" else "sha256"
            require(item["original_fixture_source_sha256"] == reference[fig][source_field],
                    f"{fig}/{phase}: oracle disagrees with canonical source")
            plot = (path / "plot-only" / fig / phase / "plot.pdf").read_bytes()
            require(digest(plot) == item["extracted_plot_pdf_sha256"], f"{fig}/{phase}: plot-only PDF changed")
            page = snapshot(plot)
            require(page.raster_sha256 == item["raster"] and not page.labels and len(page.paths) == 1,
                    f"{fig}/{phase}: plot-only extraction or raster changed")
            _, _, points = stroke(page, shape["color"], shape["line_count"])
            measured = displacements(points)
            require(item["segments"] == len(points) - 1
                    and max_difference([measured[-1]], [(item["delta_x_bp"], item["delta_y_up_bp"])]) <= .00006,
                    f"{fig}/{phase}: plot-only endpoint differs from the pinned metrics")
            grid[phase] = measured
            artifacts[phase] = {"pdf_sha256": digest(plot), "raster_sha256": page.raster_sha256,
                                "vertices": len(points), "last_sample_from_left_x_y_up_bp": rounded(measured[-1])}
        require(grid["before"] == grid["undo"] != grid["edited"]
                and artifacts["before"]["raster_sha256"] == artifacts["undo"]["raster_sha256"]
                != artifacts["edited"]["raster_sha256"], f"{fig}: plot-only Undo differs")
        verified[fig] = {"grid": grid, "metrics": case}
        local[fig] = {"plot_only_phases": artifacts,
                      "edited_minus_before_x_y_up_bp": rounded(pair_delta(grid["before"][-1], grid["edited"][-1]))}
    return verified, local


def compare(fig, raw_pdfs, oracle):
    shape = EXPECTED[fig]
    before, edited, undo = map(snapshot, raw_pdfs)
    require(before.frame == edited.frame == undo.frame and before.producer == edited.producer == undo.producer,
            f"{fig}: PDF frame or producer changed")
    require(before.text == edited.text == undo.text and before.labels == edited.labels == undo.labels,
            f"{fig}: a glyph, label position, or label style changed")
    require(shape["labels"] <= set(before.labels.values()), f"{fig}: expected authored text labels are missing")
    require(freeze(before.paths) == freeze(undo.paths) and before.raster_sha256 == undo.raster_sha256,
            f"{fig}: Undo did not restore vectors and pixels")
    require(before.raster_sha256 != edited.raster_sha256, f"{fig}: edit did not change visible pixels")
    n = shape["line_count"]
    index, old_path, old_points = stroke(before, shape["color"], n)
    new_index, new_path, new_points = stroke(edited, shape["color"], n)
    require(new_index == index, f"{fig}: edited stroke changed painting order")
    require(freeze(before.paths[:index] + before.paths[index + 1:]) ==
            freeze(edited.paths[:index] + edited.paths[index + 1:]), f"{fig}: axes or another path changed")
    stroke_style = lambda path: {key: value for key, value in path.items() if key not in ("rect", "items")}
    require(freeze(stroke_style(old_path)) == freeze(stroke_style(new_path)), f"{fig}: edited stroke styling changed")
    require(old_points[0] == new_points[0], f"{fig}: left endpoint moved")
    axes = sum(path["type"] == "s" and is_color(path, (.5, .5, .5)) for path in before.paths)
    require(axes == 4, f"{fig}: the two grey axes and their two arrowheads were not identified")
    cosine = None
    if fig == "SV-034":
        _, cos_path, cos_points = stroke(before, (0, 0, 1), 149)
        require(cos_path["seqno"] + 1 in before.labels
                and before.labels[cos_path["seqno"] + 1] == "y=cos(x)",
                "SV-034: inline label was not identified directly after the cosine stroke")
        cosine = {"unchanged": True, "vertices": len(cos_points), "label": "y=cos(x)",
                  "stroke_seqno": cos_path["seqno"], "label_seqno": cos_path["seqno"] + 1}
    native_grid = {"before": displacements(old_points), "edited": displacements(new_points)}
    oracle_grid = oracle["grid"]
    grid_error = max(max_difference(native_grid[phase], oracle_grid[phase]) for phase in ("before", "edited"))
    delta = pair_delta(native_grid["before"][-1], native_grid["edited"][-1])
    metrics = oracle["metrics"]
    expected_delta = tuple(metrics["edited"][name] - metrics["before"][name] for name in ("delta_x_bp", "delta_y_up_bp"))
    require(grid_error <= TOLERANCE_BP and max(abs(a - b) for a, b in zip(delta, expected_delta)) <= TOLERANCE_BP,
            f"{fig}: native sample grid deviates by {grid_error:.6f} bp from the independent plot-only oracle")
    return {
        "producer": before.producer, "samples": n + 1, "unchanged_paths": len(before.paths) - 1,
        "unchanged_axis_strokes_and_arrowheads": axes, "unchanged_text_labels": list(before.labels.values()),
        "neighboring_cosine": cosine, "left_endpoint_pdf_bp": list(old_points[0]),
        "last_sample_pdf_bp": {"before": list(old_points[-1]), "edited": list(new_points[-1]), "undo": list(old_points[-1])},
        "edited_minus_before_x_y_up_bp": rounded(delta), "expected_plot_only_x_y_up_bp": rounded(expected_delta),
        "inferred_last_formula_x": {phase: round(grid[-1][0] / (shape["scaled_cm"] * 72 / 2.54), 6)
                                    for phase, grid in native_grid.items()},
        "max_sample_grid_error_bp": round(grid_error, 6), "undo_vectors_text_and_raster_identical": True,
        "pymupdf_raster_sha256": dict(zip(PHASES, (before.raster_sha256, edited.raster_sha256, undo.raster_sha256))),
    }


def strict_verifier():
    sys.dont_write_bytecode = True
    path = ROOT / "verify-sci142-sarov-formula-domain-native.py"
    spec = importlib.util.spec_from_file_location("sarov_native", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def load_runs(path, strict):
    raw = path.read_bytes()
    with ZipFile(BytesIO(raw)) as archive:
        members = strict.checked_zip(archive)
        if "evidence/results.json" in members:
            return [(path.name, raw)]
        originals = sorted(key for key in members if re.fullmatch(r"proofs/run-\d+\.zip", key))
        require(originals, f"{path}: no original native proof ZIP")
        return [(f"{path.name}:{name}", archive.read(name)) for name in originals]


def native_results(proofs, receipt, strict, reference, oracle):
    results = {}
    build = strict.checked_receipt(receipt.read_bytes())
    proof_hashes = {}
    for path in proofs:
        for label, raw in load_runs(path, strict):
            verified = strict.verify_proof(raw, reference, build)
            proof_hashes[label] = verified["sha256"]
            with ZipFile(BytesIO(raw)) as archive:
                run = strict.read_json(archive.read("evidence/results.json"))
                for fig, case in verified["cases"].items():
                    require(fig not in results, f"{fig}: overlapping native coverage")
                    streams = []
                    phases = {}
                    for phase in PHASES:
                        stem = f"evidence/{fig}-{phase}"
                        raw_pdf = archive.read(stem + ".pdf")
                        raw_fls = archive.read(stem + ".fls")
                        record = run["phases"][f"{fig}-{phase}"]
                        evidence = case["phases"][phase]
                        require(re.search(rb"^INPUT [^\r\n]*[\\/]xelatex\.fmt\r?$", raw_fls, re.MULTILINE | re.IGNORECASE),
                                f"{fig}/{phase}: original recorder has no XeLaTeX format")
                        require(digest(raw_pdf) == evidence["pdf_sha256"]
                                and digest(raw_fls) == evidence["recorder"]["sha256"],
                                f"{fig}/{phase}: vector artifact disagrees with strict native proof")
                        streams.append(raw_pdf)
                        phases[phase] = {**evidence, "build_ordinal": record["buildOrdinal"], "engine": record["engineLabel"]}
                    require(len({item["engine"] for item in phases.values()}) == 1,
                            f"{fig}: engine changed between phases")
                    results[fig] = {**compare(fig, streams, oracle[fig]), "phases": phases,
                                    "proof": label, "platform": verified["platform"]}
    return results, build, proof_hashes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("proof", type=Path, nargs="*", help="Original native ZIPs, or a ZIP enclosing original runs")
    parser.add_argument("--receipt", type=Path, help="Independent exact build receipt JSON")
    parser.add_argument("--case", action="append", choices=EXPECTED, help="Allow a specific native case")
    parser.add_argument("--local", action="store_true", help="Verify only the pinned isolated-plot local oracles")
    parser.add_argument("--local-dir", type=Path, default=ORACLE_ROOT, help="Directory holding the pinned local oracle")
    parser.add_argument("--out", type=Path, help="Write the JSON report to a new file")
    args = parser.parse_args()
    if args.local and (args.proof or args.receipt or args.case):
        parser.error("--local uses only --local-dir, with optional --out")
    if not args.local and (not args.proof or not args.receipt):
        parser.error("native verification needs a proof ZIP and --receipt")
    try:
        strict = strict_verifier()
        _, reference = strict.read_reference()
        oracle, local = oracle_data(args.local_dir, reference)
        if args.local:
            result = {"status": "PASS", "scope": "ISOLATED_PLOT_ONLY_NOT_FULL_FIXTURE",
                      "plot_only_oracle_sha256": ORACLE_SHA, "cases": local}
        else:
            cases, build, proof_hashes = native_results(args.proof, args.receipt, strict, reference, oracle)
            requested = set(args.case or EXPECTED)
            require(requested <= cases.keys(), "Missing cases: " + ", ".join(sorted(requested - cases.keys())))
            result = {"status": "PASS", "scope": "NATIVE_WIN11_VECTOR_AND_BUILD_VERIFIED",
                      "build": build, "proof_sha256": proof_hashes, "plot_only_oracle_sha256": ORACLE_SHA,
                      "cases": {fig: cases[fig] for fig in EXPECTED if fig in requested}}
        payload = json.dumps(result, indent=2, allow_nan=False) + "\n"
        if args.out:
            with args.out.open("x", encoding="utf-8") as file:
                file.write(payload)
        sys.stdout.write(payload)
        return 0
    except (OSError, ValueError, KeyError, TypeError, BadZipFile, RuntimeError) as error:
        print(json.dumps({"status": "FAIL", "error": str(error)}, ensure_ascii=True))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
