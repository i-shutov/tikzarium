#!/usr/bin/env python3
"""Measure the SV-011 named-line intersection and marker from vector PDFs."""

import argparse
from bisect import bisect_left
import hashlib
import json
import math
import ntpath
from pathlib import Path
import re

import pymupdf as pdf


KEY = 'SV-011'
D = 6.5
RADIUS_BP = 2 * 72 / 72.27
PGF_INTERSECTION_TOLERANCE_BP = .05
BLUE = (0, 0, 1)
RED = (1, 0, 0)
BLACK = (0, 0, 0)
DPI = 144


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def color_is(color, expected):
    return color is not None and all(abs(x - y) < 1e-6 for x, y in zip(color, expected))


def path_ends(path):
    return path['items'][0][1], path['items'][-1][-1]


def bezier(points, t):
    u = 1 - t
    weights = (u ** 3, 3 * u ** 2 * t, 3 * u * t ** 2, t ** 3)
    return pdf.Point(*(sum(weight * point[i] for point, weight in zip(points, weights)) for i in (0, 1)))


def y_on_path(path, x):
    sections = path['items']
    index = min(bisect_left([section[-1].x for section in sections], x), len(sections) - 1)
    item = sections[index]
    require(item[0] == 'c' and len(item) == 5, 'Expected one cubic stroke')
    lower, upper = 0., 1.
    for _ in range(50):
        t = (lower + upper) / 2
        if bezier(item[1:], t).x < x:
            lower = t
        else:
            upper = t
    return bezier(item[1:], (lower + upper) / 2).y


def vector_intersection(first, second):
    (l1, u1), (l2, u2) = map(path_ends, (first, second))
    lower, upper = max(l1.x, l2.x), min(u1.x, u2.x)
    difference = lambda x: y_on_path(first, x) - y_on_path(second, x)
    require(difference(lower) < 0 and difference(upper) > 0, 'Blue lines do not cross uniquely inside their sampled domains')
    for _ in range(55):
        x = (lower + upper) / 2
        if difference(x) < 0:
            lower = x
        else:
            upper = x
    x = (lower + upper) / 2
    return pdf.Point(x, y_on_path(first, x))


def chord_intersection(first, second):
    (a, b), (c, d) = map(path_ends, (first, second))
    ma, mb = (b.y - a.y) / (b.x - a.x), (d.y - c.y) / (d.x - c.x)
    cx = (c.y - a.y + ma * a.x - mb * c.x) / (ma - mb)
    return pdf.Point(cx, a.y + ma * (cx - a.x))


def expected_intersection(intercept):
    x = (intercept / 5.24 - 7.83 / 4.94) / (4.44 / 5.24 + 1.19 / 4.94)
    return pdf.Point(x, (1.19 * x + 7.83) / 4.94)


def max_deviation_from_chord(path):
    a, b = path_ends(path)
    m = (b.y - a.y) / (b.x - a.x)
    return max(abs(point.y - (a.y + m * (point.x - a.x))) / math.hypot(m, 1)
               for item in path['items'] for point in item[1:])


def measurements(raw, intercept):
    with pdf.open(stream=raw, filetype='pdf') as document:
        require(len(document) == 1, 'Expected a single-page SV-011 PDF')
        page = document[0]
        paths = page.get_drawings()
        blues = [path for path in paths if path['type'] == 's' and color_is(path['color'], BLUE)]
        require(len(blues) == 2, 'Expected exactly two blue plot paths')
        require(all(len(path['items']) == 149 and all(item[0] == 'c' for item in path['items'])
                    and bool(path['dashes'].strip().split(']')[0].lstrip('[').strip()) for path in blues),
                'Blue paths must retain 149 cubic segments and a dash pattern')
        first, = (path for path in blues if path_ends(path)[1].y > path_ends(path)[0].y)
        second, = (path for path in blues if path_ends(path)[1].y < path_ends(path)[0].y)
        red_curve, = (path for path in paths if path['type'] == 's' and color_is(path['color'], RED))
        marker, = (path for path in paths if path['type'] == 'f' and color_is(path['fill'], RED))
        require(len(marker['items']) == 4 and all(item[0] == 'c' for item in marker['items']),
                'Red marker must be an un-stroked four-cubic vector path')
        bbox = marker['rect']
        center = (bbox.tl + bbox.br) / 2
        radii = [bbox.width / 2, bbox.height / 2]
        require(max(abs(radius - RADIUS_BP) for radius in radii) < 0.003, 'Marker is not a circle of radius 2 TeX pt')
        crossing = vector_intersection(first, second)
        chord_crossing = chord_intersection(first, second)
        require(abs(center - crossing) < PGF_INTERSECTION_TOLERANCE_BP, 'Red marker does not coincide with the blue cubic intersection')
        require(abs(crossing - chord_crossing) < .02, 'Blue chord approximation is unexpectedly poor')
        (a, b) = path_ends(second)
        sx = (b.x - a.x) / D
        y_start, y_end = 7.83 / 4.94, (1.19 * D + 7.83) / 4.94
        sy = (b.y - a.y) / (y_end - y_start)
        origin = pdf.Point(a.x, a.y - y_start * sy)
        def normalize(point):
            return pdf.Point((point.x - origin.x) / sx, (point.y - origin.y) / sy)
        drawn_x_axis, = (path for path in paths if path['type'] == 's' and color_is(path['color'], BLACK)
                         and path['rect'].width > 100 and path['rect'].height < .01)
        drawn_origin, _ = path_ends(drawn_x_axis)
        require(abs(origin - drawn_origin) < .02, 'Line-derived affine origin does not agree with the drawn axes')
        predicted = expected_intersection(intercept)
        mark_data = normalize(center)
        crossing_data = normalize(crossing)
        require(abs(mark_data - predicted) < .002 and abs(crossing_data - predicted) < .002,
                'SVG-independent normalized marker and line crossing disagree with source equations')
        first_data = [normalize(point) for point in path_ends(first)]
        first_expected = [pdf.Point(x, (intercept - 4.44 * x) / 5.24) for x in (2.5, 6.5)]
        require(all(abs(point - expected) < .002 for point, expected in zip(first_data, first_expected)),
                'Changed blue stroke endpoints disagree with the source formula')
        guide, = (path for path in paths if path['type'] == 's' and color_is(path['color'], BLACK)
                  and path['rect'].width < .01 and len(path['items']) == 1 and path['width'] > .7)
        guide_data = sorted((normalize(point) for point in path_ends(guide)), key=lambda point: point.y)
        require(all(abs(point - pdf.Point(3.92, y)) < .002 for point, y in zip(guide_data, (0, 3.5))),
                'The fixed Ropt guide changed in axis coordinates')
        normalized_red = [tuple(normalize(point)) for segment in red_curve['items'] for point in segment[1:]]
        pixmap = page.get_pixmap(dpi=DPI, colorspace=pdf.csRGB, alpha=False)
        return {
            'intercept': intercept, 'page_size_bp': [page.rect.width, page.rect.height],
            'text': page.get_text().split(), 'marker_center_bp': list(center), 'marker_radii_bp': radii,
            'blue_cubic_crossing_bp': list(crossing), 'blue_endpoint_chord_crossing_bp': list(chord_crossing),
            'marker_to_cubic_crossing_bp': abs(center - crossing),
            'cubic_to_chord_crossing_bp': abs(crossing - chord_crossing),
            'blue_path_endpoints_bp': [[list(point) for point in path_ends(path)] for path in (first, second)],
            'blue_stroke_widths_bp': [path['width'] for path in (first, second)],
            'blue_dash_patterns': [path['dashes'] for path in (first, second)],
            'edited_blue_endpoints_axis_data': [list(point) for point in first_data],
            'fixed_ropt_guide_axis_data': [list(point) for point in guide_data],
            'blue_max_chord_deviation_bp': [max_deviation_from_chord(path) for path in (first, second)],
            'line2_affine_bp_per_data_unit': [sx, sy], 'line2_affine_origin_bp': list(origin),
            'drawn_axis_origin_bp': list(drawn_origin), 'center_axis_data': list(mark_data),
            'blue_cubic_crossing_axis_data': list(crossing_data),
            'analytic_intersection_axis_data': list(predicted), 'baseline_red_curve_controls': normalized_red,
            'rgb_dimensions': [pixmap.width, pixmap.height], 'rgb_sha256': digest(pixmap.samples),
        }, (pixmap.width, pixmap.height, pixmap.samples)


def check_phase(base, canonical, phase, intercept, source):
    src = base / phase / 'figure.tex'
    pdf_file = src.with_suffix('.pdf')
    fls = src.with_suffix('.fls')
    log = src.with_suffix('.log')
    require(src.read_bytes() == source, f'{phase}: exact source differs')
    require(log.exists() and b'Output written on figure.pdf' in log.read_bytes(), f'{phase}: missing genuine XeLaTeX output')
    fls_bytes = fls.read_bytes()
    lines = fls_bytes.decode('utf-8-sig', errors='replace').splitlines()
    formats = [line[6:] for line in lines if line.startswith('INPUT ') and ntpath.basename(line[6:]).casefold() == 'xelatex.fmt']
    require(formats and any(line.startswith('INPUT ') and ntpath.basename(line[6:]) == 'figure.tex' for line in lines),
            f'{phase}: recorder does not identify XeLaTeX and figure.tex')
    pwd = next(line[4:] for line in lines if line.startswith('PWD '))
    require(Path(pwd).resolve() == src.parent.resolve(), f'{phase}: recorder belongs to a different directory')
    raw_pdf = pdf_file.read_bytes()
    result, raster = measurements(raw_pdf, intercept)
    result.update(source_sha256=digest(source), original_source_sha256=digest(canonical),
                  pdf_sha256=digest(raw_pdf), recorder_sha256=digest(fls_bytes), log_sha256=digest(log.read_bytes()),
                  recorder_input_count=sum(line.startswith('INPUT ') for line in lines),
                  recorder_pwd=pwd)
    return result, raster


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    parser.add_argument('canonical', type=Path)
    args = parser.parse_args()
    canonical = args.canonical.read_bytes()
    require(canonical.count(b'(30.64-4.44*x)/5.24') == 1
            and canonical.count(b'(1.19*x+7.83)/4.94') == 1
            and canonical.count(b'\\coordinate (op1) at (intersection-1);') == 1
            and canonical.count(b'\\fill [red] (op1) circle (2pt);') == 1,
            'The corpus fixture does not carry the named straight-line intersection')
    edited = canonical.replace(b'(30.64-4.44*x)/5.24', b'(31.64-4.44*x)/5.24', 1)
    phases = {}
    rasters = {}
    for phase, intercept, source in [('before', 30.64, canonical), ('edited', 31.64, edited), ('undo', 30.64, canonical)]:
        phases[phase], rasters[phase] = check_phase(args.work, canonical, phase, intercept, source)
    require(rasters['before'] == rasters['undo'] != rasters['edited'],
            'The original PDF raster did not change and recover exactly')
    before, altered, undo = (phases[phase] for phase in ('before', 'edited', 'undo'))
    red = {phase: result.pop('baseline_red_curve_controls') for phase, result in phases.items()}
    require(red['before'] == red['undo'] and len(red['before']) == len(red['edited']) == 596,
            'The original red formula plot did not recover')
    require(altered['text'] == before['text'] == undo['text'], 'Scientific labels were changed')
    red_drift = max(math.dist(a, b) for a, b in zip(red['before'], red['edited']))
    require(red_drift < .002, 'The red scientific curve geometry changed after normalization')
    require(abs(pdf.Point(before['marker_center_bp']) - pdf.Point(altered['marker_center_bp'])) > 1, 'Marker stayed in place')
    report = {
        'case': KEY, 'status': 'PASS',
        'scope': 'local_native_xelatex_only',
        'raster_dpi': DPI, 'undo_raster_different_pixels': 0,
        'marker_displacement_bp': [b - a for a, b in zip(before['marker_center_bp'], altered['marker_center_bp'])],
        'marker_displacement_axis_data': [b - a for a, b in zip(before['center_axis_data'], altered['center_axis_data'])],
        'analytic_displacement_axis_data': [b - a for a, b in
            zip(before['analytic_intersection_axis_data'], altered['analytic_intersection_axis_data'])],
        'unchanged_red_curve_max_drift_axis_data': red_drift,
        'phases': phases,
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
