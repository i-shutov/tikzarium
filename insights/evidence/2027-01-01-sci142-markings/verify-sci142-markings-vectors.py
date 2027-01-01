#!/usr/bin/env python3
"""Measure the 42 moved arrowheads in native AK-F14_7 PDF phases."""

import argparse
import hashlib
import json
from math import hypot
from pathlib import Path
from zipfile import ZipFile

import pymupdf


CASE = 'AK-F14_7'
DRAW_TOLERANCE_BP = 0.008
EXPECTED_FRACTION = 0.72 - 0.84


def require(condition, message):
    if not condition:
        raise ValueError(message)


def geometry(stream):
    with pymupdf.open(stream=stream, filetype='pdf') as pdf:
        require(len(pdf) == 1, 'Expected one page')
        page = pdf[0]
        mark_pairs, other_pairs = [], []
        drawings = page.get_drawings()
        for stroke, arrow in zip(drawings, drawings[1:]):
            if stroke['type'] != 's' or arrow['type'] != 'fs':
                continue
            if len(stroke['items']) != 1 or stroke['items'][0][0] != 'l':
                continue
            if [item[0] for item in arrow['items']] != ['c', 'l', 'c']:
                continue
            pair = (tuple(stroke['items'][0][1:]), [point for item in arrow['items'] for point in item[1:]])
            if abs(stroke['width'] - 0.67 * 72 / 72.27) < 0.0001:
                mark_pairs.append(pair)
            else:
                other_pairs.append(pair)
        require(len(mark_pairs) == 42 and len(other_pairs) == 1, 'Expected 42 flow arrowheads and one other arrow')
        return {'frame': tuple(page.rect), 'marked': mark_pairs, 'other': other_pairs}


def check(before, edited, undo):
    require(before == undo, 'Undo did not reproduce the original vector geometry')
    require(before['frame'] == edited['frame'], 'The shape of the page changed')
    require(before['other'] == edited['other'], 'Unrelated arrow geometry changed')
    moves = []
    max_residual = 0.0
    for number, (a, b) in enumerate(zip(before['marked'], edited['marked']), 1):
        endpoints, points_before = a
        endpoints_after, points_after = b
        require(endpoints == endpoints_after, f'Path {number} endpoints changed')
        require(len(points_before) == len(points_after), f'Arrow {number} outline changed')
        start, end = endpoints
        dx, dy = end.x - start.x, end.y - start.y
        length = hypot(dx, dy)
        require(length > 0, f'Path {number} is degenerate')
        expected_x, expected_y = EXPECTED_FRACTION * dx, EXPECTED_FRACTION * dy
        residual = max(hypot(new.x - old.x - expected_x, new.y - old.y - expected_y)
                       for old, new in zip(points_before, points_after))
        require(residual <= DRAW_TOLERANCE_BP, f'Arrow {number} translation differs by {residual} bp')
        first_before, first_after = points_before[0], points_after[0]
        move = hypot(first_after.x - first_before.x, first_after.y - first_before.y)
        moves.append(move)
        max_residual = max(max_residual, residual)
    return {
        'status': 'PASS', 'marked_arrows': len(moves), 'other_arrows_unchanged': len(before['other']),
        'position_fraction_change': round(EXPECTED_FRACTION, 2),
        'movement_bp': [min(moves), max(moves)], 'max_translation_residual_bp': max_residual,
        'tolerance_bp': DRAW_TOLERANCE_BP, 'undo_vectors_identical': True,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof', type=Path)
    args = parser.parse_args()
    phases = ('before', 'edited', 'undo')
    with ZipFile(args.proof) as archive:
        parts = [archive.read(f'evidence/{CASE}-{phase}.pdf') for phase in phases]
    result = check(*(geometry(stream) for stream in parts))
    result['pdf_sha256'] = {phase: hashlib.sha256(stream).hexdigest() for phase, stream in zip(phases, parts)}
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == '__main__':
    main()
