#!/usr/bin/env python3
"""Measure the exact SCI142 wave9 anchor glyphs in local and original native PDFs."""
import argparse
from collections import Counter
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import ZipFile

import pymupdf as pdf

ROOT = Path(__file__).resolve().parent
CASES = ("AK-F6_7", "AK-F9_10", "AK-F11_4", "AK-F13_13", "AK-F15_10",
         "AK-F16_1", "AK-F17_3", "AK-F17_5", "AK-F20_4")
PHASES = ("before", "edited", "undo")
STYLES = ("type", "level", "width", "color", "fill", "dashes", "lineCap", "lineJoin",
          "closePath", "stroke_opacity", "fill_opacity", "even_odd", "scissor")
TOLERANCE_BP = .015
ORACLE_CONTENT_SHA256 = "3a5d5b240a978c5221e0102f922edeafe629e93fa19c1dfb608f40ec0c795457"
NU = chr(0x1D708)
MU = chr(0x1D707)
ENERGY = chr(0x1D438)
GLYPHS = {
    "AK-F6_7": NU + ",\u0441\u043c\u22121",
    "AK-F9_10": ENERGY + "1",
    "AK-F11_4": chr(0x1D44A),
    "AK-F13_13": MU + ENERGY,
    "AK-F15_10": ENERGY + "".join(chr(n) for n in (0x1D45B, 0x1D45A, 0x1D458)),
    "AK-F16_1": "|1,1\u27e9",
    "AK-F17_3": chr(0x1D70C) + "\u0411(" + chr(0x1D43D) + ")",
    "AK-F17_5": NU + "2,cm\u22121",
    "AK-F20_4": chr(0x1D435),
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_json(raw):
    return json.loads(raw.decode("utf-8-sig"))


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def shifted(point, offset):
    return tuple(value + shift for value, shift in zip(point, offset))


def normalize(value, offset):
    if isinstance(value, pdf.Point):
        return shifted(value, offset)
    if isinstance(value, pdf.Rect):
        return shifted(value.tl, offset) + shifted(value.br, offset)
    if isinstance(value, (pdf.Quad, list, tuple)):
        return tuple(normalize(part, offset) for part in value)
    return value


def near(a, b):
    if isinstance(a, tuple) and isinstance(b, tuple):
        return len(a) == len(b) and all(near(x, y) for x, y in zip(a, b))
    return abs(a - b) <= TOLERANCE_BP if isinstance(a, float) and isinstance(b, float) else a == b


def geometry(raw, offset=(0, 0)):
    require(raw.startswith(b"%PDF-") and b"%%EOF" in raw[-1024:], "Artifact is not a complete PDF")
    with pdf.open(stream=raw, filetype="pdf") as document:
        require(len(document) == 1, "Expected one page")
        page = document[0]
        paths = page.get_drawings(extended=True)
        origin = next((point for path in paths for item in path.get("items", ()) for point in item[1:]
                       if isinstance(point, pdf.Point)), None)
        require(origin is not None, "No vector origin available")
        vectors = tuple((tuple(normalize(path.get(key), offset) for key in STYLES),
                         normalize(path.get("items", ()), offset)) for path in paths)
        glyphs = [(span["font"], round(span["size"], 4), char["c"], shifted(char["origin"], offset))
                  for block in page.get_text("rawdict")["blocks"] if block["type"] == 0
                  for line in block["lines"] for span in line["spans"] for char in span["chars"] if char["c"].strip()]
        return {"frame": tuple(page.rect), "origin": tuple(origin), "vectors": vectors, "glyphs": glyphs,
                "raster": sha(page.get_pixmap(dpi=144).samples)}


def moved_pairs(before, edited):
    require(Counter(g[:3] for g in before) == Counter(g[:3] for g in edited), "Glyph content or font changed")
    if [g[:3] for g in before] == [g[:3] for g in edited]:
        return [(a, b) for a, b in zip(before, edited) if not near(a[3], b[3])]
    unmatched, moved = list(edited), []
    for glyph in before:
        same = next((i for i, other in enumerate(unmatched)
                     if glyph[:3] == other[:3] and near(glyph[3], other[3])), None)
        if same is None:
            moved.append(glyph)
        else:
            unmatched.pop(same)
    return list(zip(sorted(moved), sorted(unmatched)))


def original_occurrence(key, baseline, moved):
    if key not in ("AK-F13_13", "AK-F17_5"):
        return None
    symbol, count, rank = (MU, 3, 1) if key == "AK-F13_13" else (NU, 4, 0)
    candidates = sorted((g[3] for g in baseline if g[2] == symbol), key=lambda point: point[0])
    selected = [g[3] for g, _ in moved if g[2] == symbol]
    require(len(candidates) == count and len(selected) == 1 and near(selected[0], candidates[rank]),
            f"{key}: the edit moved a different occurrence of a repeated label")
    return {"count": count, "rank_from_left": rank + 1}


def measure(key, streams):
    before, edited, undo = map(geometry, streams)
    require(before == undo, f"{key}: Undo changed frame, vector paths, text, or pixels")
    require(before["raster"] != edited["raster"], f"{key}: no visible edit")
    offset = tuple(a - b for a, b in zip(before["origin"], edited["origin"]))
    aligned = geometry(streams[1], offset) if offset != (0, 0) else edited
    require(near(before["vectors"], aligned["vectors"]), f"{key}: vector geometry changed after page alignment")
    pairs = moved_pairs(before["glyphs"], aligned["glyphs"])
    require(Counter(g[2] for g, _ in pairs) == Counter(GLYPHS[key]), f"{key}: unexpected moved glyphs")
    require(all(g[:3] == h[:3] for g, h in pairs), f"{key}: the changed glyph identity differs")
    moves = [tuple(b - a for a, b in zip(g[3], h[3])) for g, h in pairs]
    dy = moves[0][1]
    require(dy < -TOLERANCE_BP and all(abs(x) <= TOLERANCE_BP and abs(y - dy) <= TOLERANCE_BP for x, y in moves),
            f"{key}: not a pure upward translation of the label")
    occurrence = original_occurrence(key, before["glyphs"], pairs)
    inverse_origin = tuple(-n for n in before["origin"])
    goal = sorted((g[0], g[1], g[2], shifted(g[3], inverse_origin)) for g, _ in pairs)
    serial_goal = [[font, size, char, [round(p, 5) for p in point]] for font, size, char, point in goal]
    return {
        "moved_glyphs": GLYPHS[key], "glyphs_shifted": len(pairs), "target_relative_glyphs": serial_goal,
        "occurrence": occurrence, "delta_y_bp": round(dy, 5),
        "normalization_shift_bp": [round(p, 5) for p in offset],
        "page_height_bp": [round(e["frame"][3], 3) for e in (before, edited, undo)],
        "unchanged_vectors": len(before["vectors"]),
        "unchanged_other_glyphs": len(before["glyphs"]) - len(pairs),
        "undo_exact_geometry_text_raster": True, "pdf_sha256": dict(zip(PHASES, map(sha, streams))),
    }


def check_oracle(key, actual, expect):
    require(actual["moved_glyphs"] == expect["moved_glyphs"] and actual["occurrence"] == expect["occurrence"],
            f"{key}: selected text identity differs from local oracle")
    require(abs(actual["delta_y_bp"] - expect["delta_y_bp"]) <= TOLERANCE_BP,
            f"{key}: label movement differs from local oracle")
    current = tuple((font, size, char, tuple(point))
                    for font, size, char, point in actual["target_relative_glyphs"])
    original = tuple((font, size, char, tuple(point))
                     for font, size, char, point in expect["target_relative_glyphs"])
    # The same glyphs and font metrics are used within each native run. Across
    # hosts, only one contiguous suffix in either mixed-script label can have
    # different horizontal spacing against the preceding text. Anchor the
    # preceding glyphs exactly and require the complete suffix to move rigidly.
    suffix_rule = {
        "AK-F6_7": ("\u22121", .5),
        "AK-F17_3": ("(" + chr(0x1D43D) + ")", .25),
    }.get(key)
    if suffix_rule is None:
        require(near(current, original), f"{key}: moved the wrong source label or used different fonts")
        return {"comparison": "exact"}

    suffix, max_dx = suffix_rule
    require([g[:3] for g in current] == [g[:3] for g in original],
            f"{key}: label identity or font changed")
    suffix_offsets = []
    for compared, local in zip(current, original):
        if local[2] not in suffix:
            require(near(compared, local), f"{key}: wrong leading label position")
            continue
        dx, dy = (a - b for a, b in zip(compared[3], local[3]))
        require(abs(dx) <= max_dx and abs(dy) <= TOLERANCE_BP, f"{key}: suffix left its expected position")
        suffix_offsets.append(dx)
    require(len(suffix_offsets) == len(suffix) and max(suffix_offsets) - min(suffix_offsets) <= TOLERANCE_BP,
            f"{key}: unexpected suffix spacing")
    return {"comparison": "anchored_suffix", "suffix": suffix,
            "native_minus_local_suffix_x_bp": round(sum(suffix_offsets) / len(suffix_offsets), 5),
            "max_suffix_difference_bp": max_dx}


def checked_fixture_manifest():
    data = (ROOT / "fixtures.json").read_bytes()
    items = {x["key"]: x for x in read_json(data)}
    require(tuple(items) == CASES, "Unexpected set or order of source fixtures")
    for key, item in items.items():
        folder = ROOT / "fixtures" / key
        require(sha((folder / "figure.tex").read_bytes()) == item["sha256"]
                and sha((folder / "expected-edited.tex").read_bytes()) == item["editedSha256"],
                f"{key}: staged source mismatch")
    return data, items


def verify_files(key, item, get_phase):
    streams = []
    summaries = {}
    for phase in PHASES:
        expected = item["editedSha256"] if phase == "edited" else item["sha256"]
        tex, payload, fls = (get_phase(phase, suffix) for suffix in ("tex", "pdf", "fls"))
        require(sha(tex) == expected, f"{key}-{phase}: saved source SHA-256 mismatch")
        require(re.search(rb"^INPUT [^\r\n]*[\\/]xelatex\.fmt\r?$", fls, re.MULTILINE | re.IGNORECASE),
                f"{key}-{phase}: no recorder evidence of XeLaTeX")
        streams.append(payload)
        summaries[phase] = {"source_sha256": expected, "pdf_sha256": sha(payload), "fls_sha256": sha(fls)}
    return {**measure(key, streams), "phases": summaries}


def make_oracle(manifest_raw, items):
    results = {}
    for key, item in items.items():
        def read(phase, suffix):
            return (ROOT / "xelatex" / key / phase / ("figure." + suffix)).read_bytes()
        results[key] = verify_files(key, item, read)
    return {"scope": "LOCAL_XELATEX_ONLY", "status": "PASS", "fixture_manifest_sha256": sha(manifest_raw),
            "cases": results}


def check_launch(archive, report, expected):
    launch = read_json(archive.read("launch.json"))
    provenance = read_json(archive.read("PROVENANCE.json"))
    exe = expected.get("exe_sha256", expected.get("app_sha256"))
    require(report["status"] == "PASS" and report["step"] == "complete" and report["errors"] == [],
            "Native archive did not end in a complete pass")
    require(launch == report["launch"] and report["sourceSha"] == launch["sourceSha"] ==
            provenance["source_sha"] == expected["source_sha"], "Exact native source commit differs")
    require(launch["exeSha256"] == provenance["app_sha256"] == exe
            and launch["additionalExeHashVerified"] is True, "Exact native executable hash differs")
    require(provenance["source_archive_sha256"] == expected["source_archive_sha256"] and
            launch["frontendSha256"] == provenance["frontend_sha256"] == expected["frontend_sha256"],
            "Native source archive or frontend hash differs")
    webview = report["webview"]
    require(re.fullmatch(r"Microsoft Windows 11\b.*", launch["os"]) and int(launch["build"]) >= 22000 and
            launch["session"] > 0 and webview["url"] in ("http://tauri.localhost/", "https://tauri.localhost/") and
            re.fullmatch(r"(?:Edg|Chrome)/[0-9.]+", webview["browser"]), "Missing native Win11 WebView2 provenance")
    return {**expected, "exe_sha256": exe, "os": launch["os"], "build": launch["build"], "webview": webview["browser"]}


def engine_receipt(key, get_phase):
    formats, producers = set(), set()
    for phase in PHASES:
        raw = get_phase(phase, "fls")
        recorded = set(re.findall(rb"^INPUT ([^\r\n]*[\\/]xelatex\.fmt)\r?$", raw,
                                  re.MULTILINE | re.IGNORECASE))
        require(len(recorded) == 1, f"{key}-{phase}: expected one actual XeLaTeX format")
        formats.update(recorded)
        with pdf.open(stream=get_phase(phase, "pdf"), filetype="pdf") as document:
            producer = document.metadata["producer"]
            require(producer and re.search(r"dvipdfmx", producer, re.IGNORECASE) and
                    document.metadata["creator"].strip().startswith("XeTeX output "),
                    f"{key}-{phase}: expected the XeTeX PDF generator")
            producers.add(producer)
    require(len(formats) == len(producers) == 1, f"{key}: actual XeLaTeX format or PDF generator changed")
    return {"format": next(iter(formats)).decode("utf-8"), "producer": next(iter(producers))}


def check_case(report, key, item, result):
    previous = None
    revisions = {}
    engines = set()
    for phase in PHASES:
        state = report["phases"][key + "-" + phase]
        values = result["phases"][phase]
        require(state["sourceSha256"] == values["source_sha256"] and state["pdfSha256"] == values["pdf_sha256"]
                and state["recorder"]["sha256"] == values["fls_sha256"],
                f"{key}-{phase}: original files disagree with the native receipts")
        revision = str(state["revision"])
        require(re.fullmatch(r"\d+", revision) and "XeLaTeX" in state["engineLabel"] and
                "XeLaTeX" in state["freshness"] and
                re.search(rf"\u0410\u043a\u0442\u0443\u0430\u043b\u0435\u043d\s*\u00b7\s*\u0440\u0435\u0432\u0438\u0437\u0438\u044f #{revision}\b", state["freshness"]),
                f"{key}-{phase}: no current XeLaTeX PDF receipt")
        require(previous is None or state["buildOrdinal"] == previous + 1,
                f"{key}-{phase}: expected consecutive native builds")
        previous = state["buildOrdinal"]
        revisions[phase] = int(revision)
        if not state["engineLabel"].endswith("XeLaTeX (-no-shell-escape)"):
            engines.add(state["engineLabel"])
        if phase != "before":
            require(state["savedBeforeBuild"] is True, f"{key}-{phase}: explicit Save is missing")
        if phase == "edited":
            selected = {
                "route": "figure-explorer-code \u2192 inspector-node-anchor",
                "statementId": item["statementId"], "packageObjectId": item["packageObjectId"],
                "line": item["line"], "label": item["label"], "property": "\u042f\u043a\u043e\u0440\u044c \u0443\u0437\u043b\u0430",
                "selection": {"line": item["line"], "title": item["title"]},
                "before": item["initialValue"], "after": item["finalValue"],
            }
            require(state["selection"] == selected, f"{key}: exact Code row or anchor differs")
        if phase == "undo":
            require(type(state["undoCount"]) is int and state["undoCount"] == 1, f"{key}: expected one Undo")
    require(revisions["before"] == revisions["undo"] < revisions["edited"] and len(engines) <= 1,
            f"{key}: stale revisions, or inconsistent XeLaTeX version receipts")
    return next(iter(engines), "XeLaTeX (-no-shell-escape)")


def checked_members(archive):
    names = archive.namelist()
    require(len(names) == len(set(names)) and archive.testzip() is None, "Repeated ZIP name or CRC failure")
    return set(names)


def archive_runs(path):
    with ZipFile(path) as outer:
        names = checked_members(outer)
        children = sorted(name for name in names if re.fullmatch(r"proofs/run-[0-9]+\.zip", name))
        if not children:
            yield outer, path.name
        else:
            for name in children:
                with ZipFile(BytesIO(outer.read(name))) as child:
                    yield child, f"{path.name}:{name}"


def verify_native(paths, expected, requested, items, oracle):
    results = {}
    archive_digests = {}
    for path in paths:
        require(path.stat().st_size <= 64 * 1024 * 1024, f"{path.name}: archive exceeds 64 MiB")
        archive_digests[path.name] = sha(path.read_bytes())
        for archive, label in archive_runs(path):
            checked_members(archive)
            report = read_json(archive.read("evidence/results.json"))
            identity = check_launch(archive, report, expected)
            original_cases = [x["key"] for x in report["fixtures"]]
            require(len(set(original_cases)) == len(original_cases) and set(original_cases) <= set(CASES),
                    f"{label}: foreign or duplicate fixture")
            for key in requested:
                if key not in original_cases:
                    continue
                require(key not in results, f"{key}: duplicate native proof")
                def read(phase, suffix):
                    return archive.read(f"evidence/{key}-{phase}.{suffix}")
                result = verify_files(key, items[key], read)
                result["local_baseline"] = check_oracle(key, result, oracle["cases"][key])
                result["engine"] = check_case(report, key, items[key], result)
                result["engine_artifacts"] = engine_receipt(key, read)
                results[key] = {**result, "build": identity, "archive": label}
    require(set(results) == set(requested), "Missing native vector proof for " + ", ".join(sorted(set(requested) - set(results))))
    return {"scope": "NATIVE_PDF_GEOMETRY", "status": "PASS", "archives_sha256": archive_digests,
            "oracle_sha256": sha((ROOT / "local-preflight-results.json").read_bytes()), "cases": results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("proof", nargs="*", type=Path, help="Original native ZIPs, or an archive containing proofs/run-N.zip")
    parser.add_argument("--receipt", type=Path, help="Independent exact build receipt required for native verification")
    parser.add_argument("--case", action="append", choices=CASES, help="Select specific figures in native proof")
    parser.add_argument("--record-local", action="store_true", help="Print a fresh oracle directly from the scratch XeLaTeX phases")
    args = parser.parse_args()
    manifest_raw, items = checked_fixture_manifest()
    if args.record_local:
        require(not args.proof and not args.receipt and not args.case, "--record-local is an all-figures local operation")
        result = make_oracle(manifest_raw, items)
    else:
        require(args.proof and args.receipt, "Provide one or more original proof ZIPs and an independent --receipt")
        oracle_raw = (ROOT / "local-preflight-results.json").read_bytes()
        oracle = read_json(oracle_raw)
        require(sha(json_bytes(oracle)) == ORACLE_CONTENT_SHA256, "Unexpected local oracle content SHA-256")
        require(oracle["status"] == "PASS" and oracle["scope"] == "LOCAL_XELATEX_ONLY" and
                oracle["fixture_manifest_sha256"] == sha(manifest_raw) and tuple(oracle["cases"]) == CASES,
                "Wrong local geometry oracle")
        requested = tuple(args.case or CASES)
        require(len(set(requested)) == len(requested), "Repeated --case")
        expected = read_json(args.receipt.read_bytes())
        result = verify_native(args.proof, expected, requested, items, oracle)
    import sys
    sys.stdout.buffer.write(json_bytes(result))


if __name__ == "__main__":
    main()
