"""Verify authoritative SV-035/SV-036 vector PDF evidence without extracting archives.

Requires Python and PyMuPDF. The result verifies PDF geometry and companion source
bytes. Verify application provenance and UI events against the native run receipt.
"""

import argparse
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
import json
from math import dist
from pathlib import Path, PurePosixPath
import re
from zipfile import ZipFile

import pymupdf

TOLERANCE_BP = 0.02
POINTS_PER_CM = 72 / 2.54
MAX_MEMBER_BYTES = 48 * 1024 * 1024
DASH = re.compile(r"\[\s*([0-9.]+)\s+([0-9.]+)\s*\]\s*([0-9.]+)")
CYLINDER_PATHS = (("f", "cclccl"), ("f", "cccc"), ("s", "cclcclcc"), ("s", "cc"))


def require(condition, explanation):
    if not condition:
        raise ValueError(explanation)


def close_enough(actual, expected, label, tolerance=TOLERANCE_BP):
    require(abs(actual - expected) <= tolerance,
            f"{label}: expected {expected:.8f}, got {actual:.8f}, tolerance {tolerance:.5f}")


def digest(data):
    return sha256(data).hexdigest()


def read_members(archive_path, names):
    names = set(names)
    found = {}

    def scan(archive, depth):
        for member in archive.infolist():
            basename = PurePosixPath(member.filename).name
            if basename not in names and not (depth == 0 and basename.endswith(".zip")):
                continue
            require(member.file_size <= MAX_MEMBER_BYTES, f"oversized member {member.filename}")
            data = archive.read(member)
            if basename in names:
                require(basename not in found, f"ambiguous member {basename} in {archive_path}")
                found[basename] = data
            else:
                with ZipFile(BytesIO(data)) as nested:
                    scan(nested, depth + 1)

    with ZipFile(archive_path) as archive:
        scan(archive, 0)
    require(names == set(found), f"{archive_path}: missing archive members {sorted(names - set(found))}")
    return found


@dataclass(frozen=True)
class PathGeometry:
    points: tuple
    rect: tuple
    color: tuple | None
    fill: tuple | None
    width: float | None
    dash: tuple | None


def interpret(drawing):
    points = tuple(tuple(point) for item in drawing["items"] for point in item[1:])
    dash = DASH.fullmatch(drawing.get("dashes") or "")
    return PathGeometry(points, tuple(drawing["rect"]), drawing.get("color"),
                        drawing.get("fill"), drawing.get("width"),
                        tuple(map(float, dash.groups())) if dash else None)


def measure_pdf(data, case, label):
    with pymupdf.open(stream=data, filetype="pdf") as document:
        require(len(document) == 1, f"{label}: expected a single-page PDF")
        page = document[0]
        require(not page.get_image_info(xrefs=True) and not page.get_images(full=True),
                f"{label}: found PDF image objects")
        drawings = page.get_drawings()
        if case == "SV-035":
            drawings = [d for d in drawings if d["type"] == "s" and
                        "".join(item[0] for item in d["items"]) == "lllllll"]
            require(len(drawings) == 2, f"{label}: expected two seven-edge arrow strokes")
            paths = tuple(sorted(map(interpret, drawings), key=lambda path: path.rect[0], reverse=True))
            for path in paths:
                close_enough(dist(path.points[0], path.points[-1]), 0, f"{label}: closed arrow")
            return paths

        path_types = tuple((d["type"], "".join(item[0] for item in d["items"])) for d in drawings)
        require(path_types == CYLINDER_PATHS, f"{label}: expected cylinder and dash topology, got {path_types}")
        paths = tuple(map(interpret, drawings))
        require(paths[-1].dash is not None, f"{label}: the two-cubic anchor arc must be dashed")
        require(page.get_text().strip() == "A", f"{label}: missing the visible cylinder label A")
        return paths


def compare_styles(actual, baseline, label):
    for index, (candidate, reference) in enumerate(zip(actual, baseline, strict=True)):
        for property_name in ("color", "fill", "dash"):
            found = getattr(candidate, property_name)
            expected = getattr(reference, property_name)
            require((found is None) == (expected is None), f"{label}: path {index} {property_name} differs")
            if expected is not None:
                for a, b in zip(found, expected, strict=True):
                    close_enough(a, b, f"{label}: path {index} {property_name}", tolerance=0.002)
        require((candidate.width is None) == (reference.width is None), f"{label}: path {index} stroke differs")
        if reference.width is not None:
            close_enough(candidate.width, reference.width, f"{label}: path {index} stroke width", tolerance=0.002)


def compare_geometry(actual, baseline, label):
    error = max(dist(a, b) for candidate, reference in zip(actual, baseline, strict=True)
                for a, b in zip(candidate.points, reference.points, strict=True))
    close_enough(error, 0, f"{label}: maximum vertex or control point error")
    compare_styles(actual, baseline, label)
    return error


def arrow_pair(paths):
    right, left = paths
    dx = right.points[0][0] - left.points[0][0]
    dy = right.points[0][1] - left.points[0][1]
    close_enough(dx, 7 * 0.8 * POINTS_PER_CM, "SV-035: arrow separation x")
    close_enough(dy, -3 * 0.8 * POINTS_PER_CM, "SV-035: arrow separation y")
    error = max(dist((a[0]-b[0], a[1]-b[1]), (dx, dy))
                for a, b in zip(right.points, left.points, strict=True))
    close_enough(error, 0, "SV-035: arrow shapes agree after translation")
    return {"translation_bp": [dx, dy], "pair_control_point_error_bp": error}


def rect_span(path):
    x0, y0, x1, y1 = path.rect
    return (x1 - x0, y1 - y0)


def verify_cylinder_change(before, edited):
    compare_styles(edited, before, "SV-036 width edit")
    for number, (a, b) in enumerate(zip(before, edited, strict=True)):
        start_x, start_y = rect_span(a)
        end_x, end_y = rect_span(b)
        close_enough(end_x - start_x, 0, f"SV-036 path {number}: horizontal extent preserved")
        close_enough(end_y - start_y, POINTS_PER_CM, f"SV-036 path {number}: one-centimeter height gain")
    original_offsets = [before[3].rect[i] - before[2].rect[i] for i in range(4)]
    edited_offsets = [edited[3].rect[i] - edited[2].rect[i] for i in range(4)]
    for index, (left, right) in enumerate(zip(edited_offsets, original_offsets, strict=True)):
        close_enough(left, right, f"SV-036 anchor arc: relative bound {index} preserved")
    return {
        "cylinder_before_bp": rect_span(before[2]), "cylinder_edited_bp": rect_span(edited[2]),
        "dashed_arc_before_bp": rect_span(before[3]), "dashed_arc_edited_bp": rect_span(edited[3]),
        "dashed_arc_dash_bp": edited[3].dash,
    }


def phase_payloads(args, group, phases):
    phase_names = {phase: getattr(args, f"{group}_{phase}_pdf") for phase in phases}
    phase_names = {phase: name for phase, name in phase_names.items() if name}
    pair_names = {phase: (pdf, str(PurePosixPath(pdf).with_suffix(".tex")))
                  for phase, pdf in phase_names.items()}
    files = read_members(getattr(args, group), [name for pair in pair_names.values() for name in pair])
    return {phase: (files[pdf], files[tex]) for phase, (pdf, tex) in pair_names.items()}


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--corpus-root", type=Path, required=True, help="directory with references/ and fixtures/")
    parser.add_argument("--sv035", type=Path, required=True, help="ZIP carrying canonical SV-035 PDF and TeX")
    parser.add_argument("--sv036", type=Path, required=True, help="ZIP carrying SV-036 baseline, edit and Undo")
    parser.add_argument("--sv035-before-pdf", metavar="NAME", default="SV-035-before.pdf")
    parser.add_argument("--sv035-navigated-pdf", metavar="NAME", help="optional after-navigation PDF and sibling TeX")
    parser.add_argument("--sv036-before-pdf", metavar="NAME", default="SV-036-before.pdf")
    parser.add_argument("--sv036-edited-pdf", metavar="NAME", default="SV-036-edited.pdf")
    parser.add_argument("--sv036-undo-pdf", metavar="NAME", default="SV-036-undo.pdf")
    return parser.parse_args()


def run(args):
    sr_refs = args.corpus_root / "references" / "SR"
    sr_fixtures = args.corpus_root / "fixtures" / "SR"
    report = {"scope": "PDF_VECTOR_AND_COMPANION_SOURCE", "tolerance_bp": TOLERANCE_BP}
    for case, group, phases in (
        ("SV-035", "sv035", ("before", "navigated")),
        ("SV-036", "sv036", ("before", "edited", "undo")),
    ):
        reference_path = sr_refs / f"{case}.pdf"
        reference = reference_path.read_bytes()
        original = (sr_fixtures / case / "figure.tex").read_bytes()
        payloads = phase_payloads(args, group, phases)
        before_tex = payloads["before"][1]
        require(before_tex.replace(b"\r\n", b"\n") == original.replace(b"\r\n", b"\n"),
                f"{case}: baseline TeX differs from the original figure")
        geometry = {phase: measure_pdf(pdf, case, f"{case} {phase}")
                    for phase, (pdf, _) in payloads.items()}
        reference_geometry = measure_pdf(reference, case, f"{case} reference")
        report[case] = {
            "reference_pdf_sha256": digest(reference),
            "baseline_max_control_point_error_bp": compare_geometry(geometry["before"], reference_geometry, case),
            "phases": {phase: {"pdf_sha256": digest(pdf), "tex_sha256": digest(tex), "image_objects": 0}
                       for phase, (pdf, tex) in payloads.items()},
        }
        if case == "SV-035":
            if "navigated" in geometry:
                require(payloads["navigated"][1] == before_tex,
                        "SV-035 navigation changed source bytes")
                report[case]["navigated_max_control_point_error_bp"] = compare_geometry(
                    geometry["navigated"], geometry["before"], "SV-035 navigation")
            report[case].update(arrow_pair(geometry["before"]))
        else:
            before_key = b"minimum width=3cm"
            require(before_tex.count(before_key) == 1, "SV-036: expected exactly one original width")
            require(payloads["edited"][1] == before_tex.replace(before_key, b"minimum width=4cm", 1),
                    "SV-036: Save changed bytes outside the expected minimum width")
            require(payloads["undo"][1] == before_tex, "SV-036: Undo did not restore the original bytes")
            report[case]["undo_max_control_point_error_bp"] = compare_geometry(
                geometry["undo"], geometry["before"], "SV-036 Undo")
            report[case].update(verify_cylinder_change(geometry["before"], geometry["edited"]))
    report["status"] = "PASS"
    return report


if __name__ == "__main__":
    try:
        print(json.dumps(run(parse_args()), indent=2))
    except (ValueError, OSError) as exc:
        raise SystemExit(f"FAIL: {exc}") from exc
