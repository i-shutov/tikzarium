#!/usr/bin/env python3
"""Check four SCI142 foreach range geometry invariants in actual one-page PDFs."""

import argparse
from collections import Counter
import hashlib
import json
from math import atan2, degrees
from pathlib import Path
from zipfile import BadZipFile, ZipFile

import pymupdf as pdf

PHASES = ('before', 'edited', 'undo')
BP_PER_CM = 72 / 2.54
BP_TOLERANCE = 0.02
PATH_STYLE = ('type', 'width', 'color', 'fill', 'dashes', 'closePath', 'even_odd',
              'lineCap', 'lineJoin', 'stroke_opacity', 'fill_opacity', 'level', 'scissor')
LEVEL = PATH_STYLE.index('level')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def close(actual, expected, tolerance=BP_TOLERANCE):
    return abs(actual - expected) <= tolerance


def frozen(value):
    if isinstance(value, (pdf.Point, pdf.Rect, pdf.Quad, list, tuple)):
        return tuple(frozen(part) for part in value)
    if isinstance(value, float):
        return round(value, 5)
    return value


def signature(path):
    return tuple(frozen(path.get(key)) for key in PATH_STYLE), frozen(path.get('items', ()))


def page_geometry(raw):
    with pdf.open(stream=raw, filetype='pdf') as document:
        require(len(document) == 1, 'Expected one page')
        page = document[0]
        paths = page.get_drawings(extended=True)
        words = Counter((word[4], frozen(word[:4])) for word in page.get_text('words'))
        return frozen(page.rect), words, [signature(path) for path in paths]


def straight(paths, width, dx, dy=None):
    records = []
    for path in paths:
        style, items = path
        if style[0] != 's' or not close(style[1], width * 72 / 72.27, .003):
            continue
        if len(items) != 1 or items[0][0] != 'l':
            continue
        _, start, end = items[0]
        if close(end[0] - start[0], dx) and (dy is None or close(end[1] - start[1], dy)):
            records.append((start, end, path))
    return records


def verify_f139(before, removed):
    strokes = straight(before, .65, 2.05 * BP_PER_CM, 0)
    require(len(strokes) == 22, 'Expected 22 continuum strokes of width .65pt')
    bottom_to_top = sorted(strokes, key=lambda row: -row[0][1])
    origin_y = bottom_to_top[0][0][1] + .15 * BP_PER_CM
    intended_y = [base + .115 * index for base in (.15, 1.72) for index in range(11)]
    for (start, end, _), y in zip(bottom_to_top, intended_y):
        require(close(start[1], origin_y - y * BP_PER_CM), f'Wrong continuum height near {y}')
        require(close(start[0], bottom_to_top[0][0][0]) and close(end[0], bottom_to_top[0][1][0]),
                'Continuum stroke endpoints no longer align')
    require(removed == Counter(row[2] for row in bottom_to_top[9:11]), 'Removed paths differ from the last two lower strokes')
    return {'lower_strokes': [11, 9], 'upper_strokes': [11, 11], 'removed_heights_cm': [1.185, 1.30]}


def verify_f146(before, removed):
    scale = .013 * BP_PER_CM
    clips = [(index, path) for index, path in enumerate(before) if path[0][0] == 'clip']
    require(len(clips) == 1, 'Expected one hatch clip')
    clip_index, (clip_style, clip_items) = clips[0]
    require(tuple(item[0] for item in clip_items) == ('l',) * 4, 'Expected the closed hatch quadrilateral')
    vertex_coords = [(184, 161), (511, 161), (540, 212), (202, 245)]
    anchor = clip_items[0][1]
    ox, oy = anchor[0] - 184 * scale, anchor[1] - 161 * scale
    for _, start, end in clip_items:
        require(all(close(raw[0], ox + x * scale) and close(raw[1], oy + y * scale)
                    for raw, (x, y) in ((start, vertex_coords[0]), (end, vertex_coords[1]))),
                'Hatch clip vertex transformed differently')
        vertex_coords = vertex_coords[1:] + vertex_coords[:1]
    scoped = []
    for path in before[clip_index + 1:]:
        if path[0][LEVEL] <= clip_style[LEVEL]:
            break
        scoped.append(path)
    strokes = straight(scoped, .37, -102 * scale, 102 * scale)
    require(len(strokes) == 76, 'Expected all 76 hatch strokes inside the exact PDF clip')
    t_by_path = {}
    for number, (start, end, path) in enumerate(strokes):
        t = 12 * number
        require(close(start[0], ox + t * scale) and close(start[1], oy + 150 * scale) and
                close(end[0], ox + (t - 102) * scale) and close(end[1], oy + 252 * scale),
                f'Hatch endpoint formula changed at t={t}')
        t_by_path[path] = t
    require(removed == Counter(path for path, t in t_by_path.items() if t > 552),
            'Removed paths differ from the 29 final arithmetic samples')

    clip_sums = [((start[0] - ox) + (start[1] - oy)) / scale - 150 for _, start, _ in clip_items]
    inside_clip = [t for t in t_by_path.values() if min(clip_sums) < t < max(clip_sums)]
    visible_removals = [t for t in inside_clip if t > 552]
    require(len(inside_clip) == 34 and visible_removals == [564, 576, 588, 600], 'Visible hatch delta differs')
    return {'generated_strokes': [76, 47], 'visible_strokes': [34, 30], 'visible_removed_t': visible_removals}


def verify_f149(before, removed):
    upper = straight(before, .4, .92 * BP_PER_CM, 0)
    lower = straight(before, .4, .76 * BP_PER_CM, 0)
    require(len(upper) == 56 and len(lower) == 76, 'Expected four columns with 14 and 19 strokes each')
    upper.sort(key=lambda row: (round(row[0][0], 2), -row[0][1]))
    lower.sort(key=lambda row: (round(row[0][0], 2), -row[0][1]))
    origin_x = upper[0][0][0] - (.7 - .46) * BP_PER_CM
    origin_y = upper[0][0][1] + (3.04 + 1.75) * BP_PER_CM
    for column, (x, y) in enumerate(zip((.7, 3.25, 5.8, 8.35), (3.04, 2.23, 1.41, .59))):
        for count, strokes, half_width, y_offset, spacing in (
            (14, upper, .46, 1.75, .035), (19, lower, .38, .40, .044),
        ):
            for n, (start, _, _) in enumerate(strokes[column * count:(column + 1) * count]):
                require(close(start[0], origin_x + (x - half_width) * BP_PER_CM) and
                        close(start[1], origin_y - (y + y_offset + spacing * n) * BP_PER_CM),
                        f'Wrong continuum/P-level lattice in column {column + 1}')
    require(removed == Counter(row[2] for i, row in enumerate(upper) if i % 14 >= 12),
            'Expected removal of only the final two continuum strokes in each column')
    return {'continuum_strokes_per_column': [14, 12], 'p_level_strokes_per_column': [19, 19], 'columns': 4}


def angular_samples(paths):
    rays = straight(paths, .4, .6 * 5 * BP_PER_CM)
    measured = [(degrees(atan2(start[1] - end[1], end[0] - start[0])), path, start)
                for start, end, path in rays]
    measured.sort(key=lambda hit: hit[0])
    require(len(measured) == 7, 'Expected seven baseline rays')
    origin = measured[0][2]
    for (angle, _, point), expected in zip(measured, range(-15, 16, 5)):
        require(close(angle, expected, .02), f'Unexpected baseline angle {angle}')
        require(all(close(a, b) for a, b in zip(origin, point)), 'Ray origins differ')
    return measured


def verify_sv018(before, removed):
    measured = angular_samples(before)
    require(removed == Counter([measured[-1][1]]), 'Only the +15 degree ray may disappear')
    return {'rays': [7, 6], 'removed_angle_deg': round(measured[-1][0], 4), 'arc_and_other_vectors_unchanged': True}


VERIFIERS = {'AK-F13_9': verify_f139, 'AK-F14_6': verify_f146, 'AK-F14_9': verify_f149, 'SV-018': verify_sv018}


def case_geometry(fig, files):
    before, edited, undo = map(page_geometry, files)
    require(before == undo, f'{fig}: Undo did not reproduce vector order, frame, and text')
    require(before[:2] == edited[:2], f'{fig}: frame or text was changed')
    baseline_paths, edited_paths = Counter(before[2]), Counter(edited[2])
    require(not edited_paths - baseline_paths, f'{fig}: unexpected new or moved vector')
    report = VERIFIERS[fig](before[2], baseline_paths - edited_paths)
    return {**report, 'unchanged_frame_text_and_undo': True,
            'pdf_sha256': {phase: hashlib.sha256(data).hexdigest() for phase, data in zip(PHASES, files)}}


def verify(path, chosen):
    result = {'status': 'FAIL', 'archive_sha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'cases': {}, 'errors': {}}
    with ZipFile(path) as archive:
        names = archive.namelist()
        require(len(names) == len(set(names)) and archive.testzip() is None, 'Repeated ZIP entries or CRC failure')
        proof_prefix = None
        for fig in chosen:
            try:
                files = []
                for phase in PHASES:
                    suffix = f'evidence/{fig}-{phase}.pdf'
                    matches = [name for name in names if name == suffix or name.endswith('/' + suffix)]
                    require(len(matches) == 1, f'Expected one {suffix}')
                    prefix = matches[0].removesuffix(suffix)
                    if proof_prefix is None:
                        proof_prefix = prefix
                    require(proof_prefix == prefix, 'PDFs come from different run directories')
                    files.append(archive.read(matches[0]))
                result['cases'][fig] = case_geometry(fig, files)
            except (ValueError, KeyError, RuntimeError) as error:
                result['errors'][fig] = str(error)
    if not result['errors']:
        result['status'] = 'PASS'
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof', type=Path)
    parser.add_argument('--case', action='append', choices=VERIFIERS, help='Limit to one or more specified figures')
    args = parser.parse_args()
    try:
        result = verify(args.proof, list(dict.fromkeys(args.case or VERIFIERS)))
    except (ValueError, OSError, BadZipFile) as error:
        result = {'status': 'FAIL', 'errors': {'archive': str(error)}}
    print(json.dumps(result, indent=2, allow_nan=False))
    return 0 if result['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
