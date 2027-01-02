#!/usr/bin/env python3
"""Verify the sole AK-F9_3 line-82 PDF label movement."""

import argparse
from hashlib import sha256
import importlib.util
from io import BytesIO
import json
from pathlib import Path
import sys
import unicodedata
from zipfile import BadZipFile, ZipFile

import pymupdf as pdf

ROOT = Path(__file__).resolve().parent
PHASES = ("before", "edited", "undo")
LOCAL = ROOT.parent / "sci142-akf93-calc-debt" / "edge" / "AK-F9_3-L82"
LOCAL_PDF = (
    "69de79955257ef5d94b3993fa61d4e047708bf8d36c8441cb1cb078adc06af2f",
    "fd09482ac54d17e5f4190efb21df1ebd50be77a7c63d8c01b0256eae06f56f75",
    "d409e158a2a6f3b0bf320f444ff0ef35e248eed0b7bd0f242f3ab114517c61ad",
)
LABEL = "ΔE2,-1"
OTHER_LABELS = ("ΔE1,0", "ΔE3,-2")
EXPECTED_SHIFT = (0, 4.393)
SAME_LABEL_TOLERANCE_BP = .001
ORACLE_TOLERANCE_BP = .02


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


def normalized_label(spans):
    text = "".join(chr(char[0]) for span in spans for char in span["chars"])
    return "".join(unicodedata.normalize("NFKC", text).replace("−", "-").split())


def page_snapshot(raw):
    require(raw.startswith(b"%PDF-") and b"%%EOF" in raw[-1024:], "Expected a complete PDF")
    with pdf.open(stream=raw, filetype="pdf") as document:
        require(len(document) == 1 and not document.is_repaired, "Expected one intact PDF page")
        producer = document.metadata.get("producer", "")
        require("dvipdfmx" in producer.casefold(), "Expected the XeLaTeX PDF producer")
        page = document[0]
        require(not page.get_image_info(), "Expected a vector page without raster images")
        frame = freeze((page.rect, page.cropbox, page.mediabox, page.rotation))
        paths = freeze(page.get_drawings(extended=True))
        by_order = {}
        for span in page.get_texttrace():
            by_order.setdefault(span["seqno"], []).append(span)
        labels = {number: normalized_label(spans) for number, spans in by_order.items()}
        raster = page.get_pixmap(dpi=144)
        return {"frame": frame, "producer": producer, "paths": paths, "spans": by_order, "labels": labels,
                "raster_sha256": digest(raster.samples)}


def point_delta(first, second):
    return tuple(b - a for a, b in zip(first, second, strict=True))


def near(actual, expected, tolerance):
    return all(abs(a - b) <= tolerance for a, b in zip(actual, expected, strict=True))


def move_target(old, new):
    require(len(old) == len(new), "The D2 formula glyph spans changed")
    deltas = []
    for before, after in zip(old, new, strict=True):
        span_style = lambda span: {key: value for key, value in span.items() if key not in ("bbox", "chars")}
        require(freeze(span_style(before)) == freeze(span_style(after)), "The D2 label font or glyph style changed")
        require(len(before["chars"]) == len(after["chars"]), "The D2 label glyph count changed")
        for (u1, g1, origin_1, bbox_1), (u2, g2, origin_2, bbox_2) in zip(before["chars"], after["chars"], strict=True):
            require((u1, g1) == (u2, g2), "The D2 glyph identity changed")
            delta = point_delta(origin_1, origin_2)
            require(near(point_delta(bbox_1, bbox_2), delta * 2, SAME_LABEL_TOLERANCE_BP),
                    "The D2 glyph was not rigidly translated")
            deltas.append(delta)
    require(bool(deltas) and all(near(delta, deltas[0], SAME_LABEL_TOLERANCE_BP) for delta in deltas),
            "D2 glyph origins do not move together")
    require(near(deltas[0], EXPECTED_SHIFT, ORACLE_TOLERANCE_BP),
            f"Unexpected translation of the D2 label: {deltas[0]}")
    return deltas


def compare_vectors(raw_pdfs):
    before, edited, undo = map(page_snapshot, raw_pdfs)
    require(before["frame"] == edited["frame"] and before["producer"] == edited["producer"], "Page frame or engine changed")
    require(before["paths"] == edited["paths"] and len(before["paths"]) > 0, "A drawn path changed")
    require(before["labels"] == edited["labels"], "The authored labels or painting order changed")
    require(freeze(before) == freeze(undo), "Undo did not restore vectors, glyph origins, and raster")
    require(before["raster_sha256"] != edited["raster_sha256"], "The edit did not change visible pixels")
    positions = [number for number, text in before["labels"].items() if text == LABEL]
    require(len(positions) == 1 and set(OTHER_LABELS) <= set(before["labels"].values()),
            "Expected the three original delta-energy labels")
    target = positions[0]
    old = before["spans"][target]
    new = edited["spans"][target]
    other = lambda page: {index: spans for index, spans in page["spans"].items() if index != target}
    require(freeze(other(before)) == freeze(other(edited)), "Another label changed")
    deltas = move_target(old, new)
    return {"target": LABEL, "line": 82, "unchanged_neighboring_labels": OTHER_LABELS,
            "unchanged_paths": len(before["paths"]), "unchanged_other_text_runs": len(before["labels"]) - 1,
            "moving_glyphs": len(deltas), "first_origin_baseline_bp": freeze(old[0]["chars"][0][2]),
            "first_origin_edited_bp": freeze(new[0]["chars"][0][2]), "glyph_shifts_x_y_down_bp": freeze(deltas),
            "expected_shift_from_local_x_y_down_bp": EXPECTED_SHIFT, "producer": before["producer"],
            "undo_paths_labels_and_raster_identical": True,
            "pdf_sha256": dict(zip(PHASES, map(digest, raw_pdfs))),
            "pymupdf_raster_sha256": {phase: snap["raster_sha256"] for phase, snap in zip(PHASES, (before, edited, undo))}}


def native_verifier():
    sys.dont_write_bytecode = True
    path = ROOT / "verify-sci142-akf93-calc-native.py"
    spec = importlib.util.spec_from_file_location("akf93_native", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--proof", type=Path, help="Original native proof ZIP")
    parser.add_argument("--receipt", type=Path, help="Independent exact build receipt JSON")
    parser.add_argument("--local", action="store_true", help="Verify the pinned preflight PDFs only")
    parser.add_argument("--local-dir", type=Path, default=LOCAL)
    parser.add_argument("--out", type=Path, help="New standalone JSON report")
    args = parser.parse_args()
    if args.local and (args.proof or args.receipt):
        parser.error("--local and native proof inputs are mutually exclusive")
    if not args.local and not (args.proof and args.receipt):
        parser.error("native comparison needs --proof and --receipt")
    try:
        native = native_verifier()
        manifest, fixture, sources = native.read_reference()
        if args.local:
            streams = []
            for phase, subdir, expected in zip(PHASES, ("baseline", "edited", "undo"), LOCAL_PDF):
                run = args.local_dir / subdir
                require((run / "figure.tex").read_bytes() == sources[phase], f"Wrong local {phase} input")
                raw = (run / "figure.pdf").read_bytes()
                require(digest(raw) == expected, f"Wrong local {phase} PDF hash")
                streams.append(raw)
            result = {"scope": "LOCAL_XELATEX_PREFLIGHT_ONLY", **compare_vectors(streams)}
        else:
            raw = args.proof.read_bytes()
            exact = native.checked_receipt(args.receipt.read_bytes())
            proof = native.verify_proof(raw, manifest, fixture, sources, exact)
            with ZipFile(BytesIO(raw)) as archive:
                streams = [archive.read(proof["phases"][phase]["artifacts_prefix"] + ".pdf") for phase in PHASES]
            result = {"scope": "NATIVE_WIN11_VECTOR_AND_BUILD_VERIFIED", "build": exact,
                      "proof_sha256": proof["sha256"], **compare_vectors(streams)}
        result["status"] = "PASS"
        encoded = (json.dumps(result, indent=2, allow_nan=False) + "\n").encode()
        if args.out:
            with args.out.open("xb") as file:
                file.write(encoded)
        sys.stdout.buffer.write(encoded)
        return 0
    except (OSError, ValueError, KeyError, TypeError, IndexError, RuntimeError, BadZipFile) as error:
        print(json.dumps({"status": "FAIL", "error": str(error)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
