#!/usr/bin/env python3
"""Measure canonical SV-012 and verify a later exact translation of its rounded chain."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import re
from zipfile import ZipFile

import pymupdf as pdf


UNIT = 72 / 2.54
POINTS_PER_TEX_POINT = 72 / 72.27
GEOMETRY_TOLERANCE_CM = .002
BLACK = (0., 0., 0.)
GRAY = (.5, .5, .5)
BLUE = (0., 0., 1.)
MOVE = (.5, .5)
AXIS_ORIGIN = (-2., 0.)
DPI = 144


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def near(actual, expected, message, tolerance=GEOMETRY_TOLERANCE_CM):
    require(math.dist(actual, expected) < tolerance, f'{message}: expected {expected} and observed {actual}')


def one(matches, label):
    values = list(matches)
    require(len(values) == 1, f'Expected one {label}, found {len(values)}')
    return values[0]


def close_color(actual, expected):
    return actual is not None and math.dist(actual, expected) < .001


def dashed(path):
    return bool(path['dashes'].partition(']')[0].lstrip('[').strip())


def straight(path):
    return len(path['items']) == 1 and path['items'][0][0] == 'l'


def horizontal(path):
    return path['rect'].height < .01 and path['rect'].width > 1


def vertical(path):
    return path['rect'].width < .01 and path['rect'].height > 1


def point_lists(path, to_cm):
    return [[to_cm(point) for point in item[1:]] for item in path['items']]


def parse_source(canonical):
    source = canonical.decode('utf-8')
    match = re.search(r'\\draw \[rounded corners=8pt\]\s*\((6,0)\)([\s\S]*?);', source)
    require(match is not None and source.count('\\draw [rounded corners=8pt]') == 1, 'Expected exactly one rounded chain')
    offsets = [[float(x), float(y)] for x, y in re.findall(r'-- \+\+\(\s*(-?[\d.]+),\s*(-?[\d.]+)\)', match[2])]
    require(len(offsets) == 13 and match[2].count('++') == len(offsets), 'Expected thirteen plain relative legs')
    require('node[pos=0.4] (z0) {}' in match[2] and
        r'\draw[fill] (z0) circle [radius=3pt];' in source and
        r'\draw[dashed] (z0 |- 0,6.5) node (a) {} -- (z0 |- xline) node[below] {$R_1$};' in source and
        r'\draw[dashed] (z0) -- (z0 -| yline) node(b)[left] {$n_0$};' in source and
        r'\draw[<-] ($(a)+(-1,0)$) -- ($(a)+(1,0)$);' in source and
        r'\draw[->] ($(b)+(1,3)$) -- ($(b)+(1,0.3)$);' in source and
        r'\draw[blue, thick] [domain=-1:6, samples=50] plot (\x, {4/(\x+2)});' in source,
        'Expected exact author node, circle, guide, arrow and curve expressions')
    vertices = [(6., 0.)]
    for dx, dy in offsets:
        x, y = vertices[-1]
        vertices.append((x + dx, y + dy))
    i = match[2].index('node[pos=0.4] (z0) {}')
    z0_leg = match[2][:i].count('++')
    a, b = vertices[z0_leg - 1:z0_leg + 1]
    near(a, (2.,3.), 'z0 nominal start')
    near(b, (3.,3.), 'z0 nominal end')
    z0 = [x + .4 * (y - x) for x, y in zip(a, b)]
    replaced = source[:match.start(1)] + '6.5,0.5' + source[match.end(1):]
    return offsets, vertices, z0, replaced.encode('utf-8')


def measurements(raw, vertices, z0, phase_move):
    with pdf.open(stream=raw, filetype='pdf') as document:
        require(len(document) == 1, 'Expected one readable SV-012 page')
        page = document[0]
        paths = page.get_drawings()
        gray = [path for path in paths if path['type'] == 's' and close_color(path['color'], GRAY)]
        x_axis = one((path for path in gray if straight(path) and horizontal(path)), 'gray horizontal axis')
        y_axis = one((path for path in gray if straight(path) and vertical(path)), 'gray vertical axis')
        origin = x_axis['items'][0][1]
        near(origin, y_axis['items'][0][1], 'shared gray axis origin in bp', .01)
        def to_cm(point):
            return ((point.x - origin.x) / UNIT + AXIS_ORIGIN[0], (origin.y - point.y) / UNIT)
        blue = one((path for path in paths if path['type'] == 's' and close_color(path['color'], BLUE)), 'blue sample curve')
        require(len(blue['items']) == 49 and all(item[0] == 'l' for item in blue['items']), 'Blue curve must retain 50 author samples')
        blue_cm = point_lists(blue, to_cm)
        near(blue_cm[0][0], (-1, 4), 'blue curve data-domain start')
        near(blue_cm[-1][-1], (6, .5), 'blue curve data-domain end')
        black = [path for path in paths if path['type'] == 's' and close_color(path['color'], BLACK)]
        chain = one((path for path in black if ''.join(item[0] for item in path['items']) == 'lc' * 12 + 'l'),
                    '13-leg rounded chain')
        require(not dashed(chain), 'Rounded chain unexpectedly dashed')
        rounded = [chain['items'][index] for index in range(0, 25, 2)]
        exact_vertices = [to_cm(rounded[0][1])]
        cuts = []
        for i, (pre, post) in enumerate(zip(rounded, rounded[1:])):
            prev_is_vertical = abs(pre[1].x - pre[-1].x) < .001
            next_is_vertical = abs(post[1].x - post[-1].x) < .001
            require(prev_is_vertical != next_is_vertical, 'Rounded chain is not alternating axis-aligned legs')
            x = pre[-1].x if prev_is_vertical else post[1].x
            y = post[1].y if prev_is_vertical else pre[-1].y
            corner = pdf.Point(x, y)
            exact_vertices.append(to_cm(corner))
            cuts.append([abs(corner - pre[-1]), abs(corner - post[1])])
            require(all(abs(distance - 8 * POINTS_PER_TEX_POINT) < .02 for distance in cuts[-1]),
                    f'Corner {i+1} no longer has the 8pt trimming distance')
        exact_vertices.append(to_cm(rounded[-1][-1]))
        dx, dy = phase_move
        for index, (actual, (x, y)) in enumerate(zip(exact_vertices, vertices)):
            near(actual, (x + dx, y + dy), f'Author rounded chain vertex {index}')
        circle = one((path for path in paths if path['type'] == 'fs' and close_color(path['fill'], BLACK)
                      and len(path['items']) == 4 and all(item[0] == 'c' for item in path['items'])), 'black circle at z0')
        c = circle['rect']
        center = (c.tl + c.br) / 2
        circle_xy = to_cm(center)
        r = (c.width / 2, c.height / 2)
        near(r, (3 * POINTS_PER_TEX_POINT, 3 * POINTS_PER_TEX_POINT), '3pt radius in bp', .004)
        target_z0 = (z0[0] + dx, z0[1] + dy)
        near(circle_xy, target_z0, 'z0 circle center')
        guides = [path for path in black if straight(path) and dashed(path)]
        guide_v = one((path for path in guides if vertical(path)), 'vertical dashed guide')
        guide_h = one((path for path in guides if horizontal(path)), 'horizontal dashed guide')
        gvt, gvb = map(to_cm, guide_v['items'][0][1:])
        ghr, ghl = map(to_cm, guide_h['items'][0][1:])
        near(gvt, (target_z0[0], 6.5), 'vertical guide fixed top on moving x')
        near(gvb, (target_z0[0], 0), 'vertical guide fixed x-axis ordinate')
        near(ghl, (-2, target_z0[1]), 'horizontal guide anchored to y axis')
        near((ghr[1], ghl[1]), (target_z0[1], target_z0[1]), 'horizontal guide on marker ordinate')
        gap = (circle_xy[0] - ghr[0]) * UNIT
        near((gap,), (3.5198,), 'horizontal start keeps the empty-node border clearance in bp', .02)
        solids = [path for path in black if straight(path) and not dashed(path)]
        arrow_a = one((path for path in solids if horizontal(path)), 'horizontal arrow tied to a')
        arrow_b = one((path for path in solids if vertical(path)), 'vertical arrow tied to b')
        arrow_tips = [path for path in black if len(path['items']) == 2 and
                      all(item[0] == 'c' for item in path['items'])]
        tip_a = one((path for path in arrow_tips if abs(to_cm(path['rect'].tl)[1] - 6.5) < .12), 'left arrow tip')
        tip_b = one((path for path in arrow_tips if abs(to_cm(path['rect'].tl)[1] - (target_z0[1] + .3)) < .12), 'down arrow tip')
        return {
            'page_size_bp': [page.rect.width, page.rect.height], 'pdf_sha256': digest(raw),
            'axis_origin_pdf_bp': list(origin), 'bp_per_cm': UNIT, 'labels': page.get_text().split(),
            'rounded_path_item_count': len(chain['items']), 'relative_leg_count': len(rounded),
            'chain_drawings_cm': point_lists(chain, to_cm), 'chain_vertices_cm': exact_vertices,
            'corner_cuts_bp': cuts, 'z0_center_cm': circle_xy, 'z0_center_pdf_bp': list(center), 'z0_radius_bp': r,
            'z0_circle_drawings_cm': point_lists(circle, to_cm),
            'vertical_dashed_guide_cm': [gvt, gvb], 'horizontal_dashed_guide_cm': [ghr, ghl],
            'horizontal_start_clearance_bp': gap, 'guide_dash_commands': [guide_v['dashes'], guide_h['dashes']],
            'a_arrow_cm': point_lists(arrow_a, to_cm), 'a_arrow_tip_cm': point_lists(tip_a, to_cm),
            'b_arrow_cm': point_lists(arrow_b, to_cm), 'b_arrow_tip_cm': point_lists(tip_b, to_cm),
            'gray_axes_and_tips_cm': [point_lists(path, to_cm) for path in gray],
            'gray_axis_endpoints_cm': [point_lists(x_axis, to_cm)[0], point_lists(y_axis, to_cm)[0]],
            'blue_curve_cm': blue_cm, 'blue_curve_sample_count': len(blue['items']) + 1,
        }, page.get_pixmap(dpi=DPI, colorspace=pdf.csRGB, alpha=False)


def verify_translation(before, after):
    require(before['labels'] == after['labels'], 'Scientific labels changed')
    require(before['guide_dash_commands'] == after['guide_dash_commands'], 'Guide dash appearance changed')
    def deltas(reference, actual, shift, label):
        require(len(reference) == len(actual), f'{label} segment count changed')
        for index, (first, second) in enumerate(zip(reference, actual)):
            require(len(first) == len(second), f'{label} geometry structure changed')
            for (x, y), observed in zip(first, second):
                near(observed, (x + shift[0], y + shift[1]), f'{label} segment {index}')
    for key in ('chain_drawings_cm', 'z0_circle_drawings_cm'):
        deltas(before[key], after[key], MOVE, key)
    for endpoint, (x, y) in enumerate(before['vertical_dashed_guide_cm']):
        near(after['vertical_dashed_guide_cm'][endpoint], (x + MOVE[0], y), 'vertical guide moves x only')
    ghr, ghl = before['horizontal_dashed_guide_cm']
    near(after['horizontal_dashed_guide_cm'][0], (ghr[0] + MOVE[0], ghr[1] + MOVE[1]), 'horizontal guide moving marker end')
    near(after['horizontal_dashed_guide_cm'][1], (ghl[0], ghl[1] + MOVE[1]), 'horizontal guide fixed gray axis end')
    for key in ('a_arrow_cm', 'a_arrow_tip_cm'):
        deltas(before[key], after[key], (MOVE[0], 0), key)
    for key in ('b_arrow_cm', 'b_arrow_tip_cm'):
        deltas(before[key], after[key], (0, MOVE[1]), key)
    for a, b in zip(before['gray_axes_and_tips_cm'], after['gray_axes_and_tips_cm']):
        deltas(a, b, (0, 0), 'Gray axis/arrow')
    deltas(before['blue_curve_cm'], after['blue_curve_cm'], (0, 0), 'Blue function curve')


def raster_tuple(pixmap):
    return pixmap.width, pixmap.height, pixmap.samples


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('canonical', type=Path)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--prefix', default='evidence/sv012')
    parser.add_argument('--future', action='store_true', help='Require the new translation rather than old axis-height evidence')
    args = parser.parse_args()
    canonical = args.canonical.read_bytes()
    offsets, vertices, z0, edited = parse_source(canonical)
    report = {'case': 'SV-012', 'source_sha256': digest(canonical), 'planned_source_sha256': digest(edited),
              'relative_offsets_cm': offsets, 'relative_chain_vertices_before_cm': vertices,
              'relative_chain_vertices_edited_cm': [(x + MOVE[0], y + MOVE[1]) for x, y in vertices],
              'z0_before_cm': z0, 'z0_edited_cm': (z0[0] + MOVE[0], z0[1] + MOVE[1]), 'raster_dpi': DPI}
    with ZipFile(args.archive) as archive:
        require(archive.testzip() is None, 'Archive CRC failed')
        names = {path.replace('\\', '/'): path for path in archive.namelist()}
        read = lambda suffix: archive.read(names[args.prefix + '-' + suffix])
        before, before_raster = measurements(read('before.pdf'), vertices, z0, (0, 0))
        undo, undo_raster = measurements(read('undo.pdf'), vertices, z0, (0, 0))
        require(read('before.tex') == read('undo.tex') == canonical, 'Historical/native baseline and recovered source differ')
        require(raster_tuple(before_raster) == raster_tuple(undo_raster), 'Undo raster did not match exactly')
        report.update(before=before, undo=undo, authority_archive_sha256=digest(args.archive.read_bytes()))
        if args.future:
            require(read('edited.tex') == edited, 'Compiled edit does not touch only the first literal anchor')
            moved, moved_raster = measurements(read('edited.pdf'), vertices, z0, MOVE)
            verify_translation(before, moved)
            require(raster_tuple(moved_raster) != raster_tuple(before_raster), 'Edited raster stayed unchanged')
            report.update(edited=moved, status='PASS_FUTURE_TRANSLATION_GEOMETRY')
        else:
            old_axis_edit, old_raster = measurements(read('edited.pdf'), vertices, z0, (0, 0))
            try:
                measurements(read('edited.pdf'), vertices, z0, MOVE)
            except ValueError as error:
                report['old_axis_edit_rejected_as_translation'] = str(error)
            else:
                raise ValueError('Historical axis-only edit incorrectly passed as chain translation')
            require(raster_tuple(old_raster) != raster_tuple(before_raster), 'Historical changed axis raster stayed unchanged')
            report.update(old_axis_edit=old_axis_edit, status='PASS_HISTORICAL_BASELINE_ONLY')
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
