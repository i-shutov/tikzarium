import argparse
from collections import Counter
import json
from math import hypot
from pathlib import Path
from zipfile import ZipFile

import pymupdf as pdf

PHASES = ("before", "edited", "undo")
CASES = ("AK-F9_6", "AK-F16_2", "AK-F17_6")
STYLES = ("type", "closePath", "fill", "color", "width", "lineCap", "lineJoin",
          "dashes", "even_odd", "fill_opacity", "stroke_opacity")
BP_PER_CM = 72 / 2.54
TOLERANCE = 0.02


def require(condition, message):
    if not condition:
        raise ValueError(message)


def point_close(a, b, tol=TOLERANCE):
    return hypot(a[0] - b[0], a[1] - b[1]) <= tol


def transformed(value, dx=0, dy=0):
    if isinstance(value, pdf.Point):
        return round(value.x + dx, 3), round(value.y + dy, 3)
    if isinstance(value, pdf.Rect):
        return tuple(round(v + d, 3) for v, d in zip(value, (dx, dy, dx, dy)))
    if isinstance(value, float):
        return round(value, 6)
    if isinstance(value, (list, tuple)):
        return tuple(transformed(part, dx, dy) for part in value)
    return value


def signature(path):
    return (tuple(transformed(path.get(field)) for field in STYLES),
            transformed(path["items"]))


def page_evidence(raw):
    with pdf.open(stream=raw, filetype="pdf") as doc:
        require(len(doc) == 1, "Expected a one-page PDF")
        page = doc[0]
        return {
            "paths": Counter(signature(path) for path in page.get_drawings()),
            "words": Counter((word[4], tuple(round(coord, 3) for coord in word[:4]))
                             for word in page.get_text("words")),
        }


def coordinates(path):
    return tuple(tuple(item[1:]) for item in path[1])


def is_line(path):
    return len(path[1]) == 1 and path[1][0][0] == "l"


def is_arrowhead(path):
    return path[0][0] == "fs" and tuple(item[0] for item in path[1]) == ("c", "l", "c")


def has_width(path, width):
    return path[0][4] is not None and abs(path[0][4] - width * 72 / 72.27) < 0.01


def matching_shift(a, b, dx, dy):
    if a[0] != b[0] or tuple(item[0] for item in a[1]) != tuple(item[0] for item in b[1]):
        return False
    return all(point_close((left[0] + dx, left[1] + dy), right)
               for first, second in zip(coordinates(a), coordinates(b))
               for left, right in zip(first, second))


def verify_f9(before, edited):
    original_paths, edited_paths = before["paths"], edited["paths"]
    old = list((original_paths - edited_paths).elements())
    new = list((edited_paths - original_paths).elements())
    require(len(old) == len(new) == 4 and sum(map(is_line, old)) == 2 and
            sum(map(is_arrowhead, old)) == 2,
            "AK-F9_6: expected exactly two changed stems and their heads")
    steps = []
    for path in original_paths:
        if is_line(path) and has_width(path, 2.1):
            p, q = coordinates(path)[0]
            if abs(p[1] - q[1]) <= TOLERANCE:
                steps.append(((p[0] + q[0]) / 2, p[1]))
    columns = sorted({round(x, 2) for x, _ in steps})
    require(len(steps) == 12 and len(columns) == 6, "AK-F9_6: cannot identify six ladder columns")
    u4, u5 = (min((p for p in steps if abs(p[0] - column) <= TOLERANCE),
                  key=lambda p: p[1]) for column in columns[-2:])
    dx, dy = u5[0] - u4[0], u5[1] - u4[1]
    require(point_close((dx, dy), (2.15 * BP_PER_CM, .49 * BP_PER_CM)),
            "AK-F9_6: U4 and U5 step differs from the checked source")
    for start, changed_paths in ((u4, old), (u5, new)):
        require(all(point_close(coordinates(path)[0][0], start)
                    for path in changed_paths if is_line(path)),
                "AK-F9_6: both stems must start exactly at the expected upper level")
    for path in old:
        matches = [candidate for candidate in new if matching_shift(path, candidate, dx, dy)]
        require(len(matches) == 1, "AK-F9_6: arrow geometry changed beyond the U4 -> U5 shift")
        new.remove(matches[0])
    require(before["words"] == edited["words"], "AK-F9_6: unrelated labels changed")
    return {"moved_stems": 2, "moved_heads": 2, "pdf_translation_bp": [round(dx, 3), round(dy, 3)]}


def verify_f16(before, edited):
    original_paths, edited_paths = before["paths"], edited["paths"]
    old = list((original_paths - edited_paths).elements())
    require(len(old) == 2 and not (edited_paths - original_paths)
            and sum(map(is_line, old)) == 1 and sum(map(is_arrowhead, old)) == 1,
            "AK-F16_2: expected removal of one stem and one head")
    bands = []
    for path in original_paths:
        if is_line(path) and has_width(path, .62):
            p, q = coordinates(path)[0]
            if abs(p[1] - q[1]) <= TOLERANCE and abs(abs(p[0] - q[0]) - 2.7 * BP_PER_CM) <= TOLERANCE:
                bands.append((min(p[0], q[0]), p[1]))
    bands.sort(key=lambda row: row[1])
    require(len(bands) == 28 and all(abs(x - bands[0][0]) <= TOLERANCE for x, _ in bands),
            "AK-F16_2: cannot locate two fourteen-level bands")
    a = (bands[0][0] + (2.15 - .85) * BP_PER_CM, bands[21][1])
    def destination(x, index):
        return bands[0][0] + (x - .85) * BP_PER_CM, bands[index][1]

    def ray_on_axis(b, paths):
        dx, dy = b[0] - a[0], b[1] - a[1]
        norm = hypot(dx, dy)
        def along(p):
            return ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / norm
        def across(p):
            return abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / norm
        stems = [coordinates(path)[0] for path in paths if has_width(path, .72) and is_line(path)
                 and all(across(p) <= 0.035 for p in coordinates(path)[0])]
        tips = [coordinates(path)[0][0] for path in paths if has_width(path, .72) and is_arrowhead(path)
                and across(coordinates(path)[0][0]) <= 0.035]
        require(len(stems) == len(tips) == 1, "AK-F16_2: expected one stem and head on the ray axis")
        start, end = stems[0]
        tip = tips[0]
        require(abs(along(start) - 3.5 * 72 / 72.27) <= .05 and
                0 < along(start) < along(end) < along(tip) < norm,
                "AK-F16_2: ray direction or source clearance is wrong")
        return norm - along(tip)

    b2 = destination(2.25, 8)
    clearance = ray_on_axis(b2, old)
    for sibling in (destination(1.75, 7), destination(2.78, 9)):
        require(abs(clearance - ray_on_axis(sibling, edited_paths)) <= .05,
                "AK-F16_2: removed B2 tip clearance differs from surviving B1 or B3")
    require(before["words"] == edited["words"], "AK-F16_2: unrelated labels changed")
    return {"removed_stems": 1, "removed_heads": 1,
            "source_anchor_bp": [round(p, 3) for p in a],
            "destination_anchor_bp": [round(p, 3) for p in b2]}


def verify_f17(before, edited):
    require(before["paths"] == edited["paths"], "AK-F17_6: vector paths changed with the label")
    old = list((before["words"] - edited["words"]).elements())
    new = list((edited["words"] - before["words"]).elements())
    require(len(old) == len(new) == 1 and old[0][0] == "945" and new[0][0] == "946"
            and all(abs(a - b) <= TOLERANCE for a, b in zip(old[0][1], new[0][1])),
            "AK-F17_6: expected 945 -> 946 at the same text position")
    box = old[0][1]
    x = (box[0] + box[2]) / 2
    ticks = []
    for path in before["paths"]:
        if is_line(path) and has_width(path, .45):
            a, b = coordinates(path)[0]
            if abs(a[0] - b[0]) <= TOLERANCE and abs(a[0] - x) <= .25 and abs(max(a[1], b[1]) - box[1]) <= 3:
                ticks.append((a, b))
    require(len(ticks) == 1, "AK-F17_6: expected one unchanged central tick supporting the changed label")
    return {"before": "945", "after": "946", "unchanged_tick": ticks[0], "label_bbox_bp": box}


def run(read):
    results = {}
    checks = (verify_f9, verify_f16, verify_f17)
    for case, check in zip(CASES, checks):
        before, edited, undo = (page_evidence(read(case, phase)) for phase in PHASES)
        require(before == undo, f"{case}: Undo changed PDF geometry or labels")
        results[case] = {"status": "PASS", "undo_pdf_geometry_identical": True, **check(before, edited)}
    return results


def main():
    parser = argparse.ArgumentParser(description="Read original foreach PDF vector artifacts")
    parser.add_argument("proof", type=Path, help="Native proof ZIP or local preflight directory")
    args = parser.parse_args()
    if args.proof.is_dir():
        results = run(lambda case, phase: (args.proof / case / phase / "figure.pdf").read_bytes())
    else:
        with ZipFile(args.proof) as archive:
            require(archive.testzip() is None, "Damaged native proof ZIP")
            results = run(lambda case, phase: archive.read(f"evidence/{case}-{phase}.pdf"))
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
