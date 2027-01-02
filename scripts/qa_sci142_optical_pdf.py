#!/usr/bin/env python3
"""Measure SCI142 plate optics directly from the final PDF paths (PyMuPDF)."""

import argparse
import hashlib
import json
import math
from pathlib import Path
from zipfile import ZipFile

import pymupdf

from qa_sci142_plate import CM_TO_PT, dot, normalized, subtract, verify_geometry, verify_reflections


BP_TO_PT = 72.27 / 72
POINT_TOLERANCE = 0.02
DIRECTION_TOLERANCE = 0.001
RAY_WIDTH = 1.18 / BP_TO_PT
FRAME_WIDTH = 0.9 / BP_TO_PT
BLACK = (0.0, 0.0, 0.0)
WHITE = (1.0, 1.0, 1.0)
FIGURES = {'AK-F6_4', 'AK-F6_5'}


def point(value):
    return value.x * BP_TO_PT, -value.y * BP_TO_PT


def midpoint(a, b):
    return tuple((left + right) / 2 for left, right in zip(a, b))


def path_is(path, kind, width, operations, fill=BLACK):
    return (path['type'] == kind and path['level'] == 0
            and abs((path.get('width') or 0) - width) < 0.001
            and ''.join(item[0] for item in path['items']) == operations
            and ('s' not in kind or (path['color'], path['stroke_opacity']) == (BLACK, 1.0))
            and ('f' not in kind or (path['fill'], path['fill_opacity']) == (fill, 1.0)))


def ends(item):
    return point(item[1]), point(item[2])


def from_joint(line, joint):
    a, b = sorted(ends(line), key=lambda end: math.dist(end, joint))
    if math.dist(a, joint) > POINT_TOLERANCE:
        raise ValueError(f'Ray does not meet its joint {joint}')
    return a, b


def closed_frame(path):
    edges = [ends(item) for item in path['items']]
    if any(math.dist(edge[1], edges[(i + 1) % 4][0]) > POINT_TOLERANCE
           for i, edge in enumerate(edges)):
        raise ValueError('Optical frame does not close')
    return [edge[0] for edge in edges]


def check_arrow(path, ray):
    first, base_path, _ = path['items']
    tip = point(first[1])
    base = midpoint(*ends(base_path))
    travel = subtract(ray[1], ray[0])
    unit = normalized(travel)
    normal = unit[1], -unit[0]
    direction = normalized(subtract(tip, base))
    for location in (tip, base):
        offset = subtract(location, ray[0])
        if (abs(dot(offset, normal)) > POINT_TOLERANCE
                or not -3 <= dot(offset, unit) <= math.hypot(*travel) + 3):
            raise ValueError('Arrow is detached from its ray')
    if abs(dot(direction, normal)) > DIRECTION_TOLERANCE:
        raise ValueError('Arrow points away from its ray')
    return '+' if dot(direction, unit) > 0 else '-'


def reflection_error(ray_in, ray_out, tangent):
    unit = normalized(ray_in)
    projection = dot(unit, tangent)
    reflected = tuple(2 * projection * axis - component for axis, component in zip(tangent, unit))
    return math.dist(reflected, normalized(ray_out))


def check_visible(pixmap, segments):
    samples = pixmap.samples
    pixels_per_pt = 3 / BP_TO_PT  # 216 dpi
    for a, b in segments:
        for fraction in (0.25, 0.5, 0.75):
            x = round((a[0] + fraction * (b[0] - a[0])) * pixels_per_pt) - pixmap.x
            y = round(-(a[1] + fraction * (b[1] - a[1])) * pixels_per_pt) - pixmap.y
            if not (1 <= x < pixmap.width - 1 and 1 <= y < pixmap.height - 1):
                raise ValueError('An optical segment leaves the visible PDF page')
            if min(samples[row * pixmap.stride + column]
                   for row in range(y - 1, y + 2) for column in range(x - 1, x + 2)) > 127:
                raise ValueError('An optical segment is obscured in the rendered page')


def measure(data, combiner, parameters):
    with pymupdf.open(stream=data, filetype='pdf') as pdf:
        if len(pdf) != 1:
            raise ValueError('Expected a single page')
        paths = pdf[0].get_drawings(extended=True)
        pixmap = pdf[0].get_pixmap(matrix=pymupdf.Matrix(3, 3), colorspace=pymupdf.csGRAY)
    if not paths or not path_is(paths[0], 'fs', FRAME_WIDTH, 'llll', fill=WHITE):
        raise ValueError('Missing plate polygon')
    a_low, a_high, b_high, b_low = closed_frame(paths[0])
    ray_indices = [i for i, path in enumerate(paths) if path_is(path, 's', RAY_WIDTH, 'l')]
    expected_arrows = (['+', '', '+', '+', '+', '+', '+', '+'] if combiner
                       else ['+', '', '+', '+', '-+', '-+', '-+', '', '+'])
    if len(ray_indices) != len(expected_arrows):
        raise ValueError(f'Unexpected optical ray count {len(ray_indices)}')
    lines = [paths[i]['items'][0] for i in ray_indices]
    pa, pb = sorted(ends(lines[1]))
    _, laser = from_joint(lines[0], pa)
    front = from_joint(lines[2], pa)
    rays = [(laser, pa), (pa, pb), front]
    points = {'UOutput' if combiner else 'LOutput': laser, 'PA': pa, 'PB': pb,
              'PAlow': a_low, 'PAhigh': a_high, 'PBlow': b_low, 'PBhigh': b_high}
    if combiner:
        turn = from_joint(lines[4], pb)[::-1]
        probe = from_joint(lines[3], turn[0])[::-1]
        mirrors = [path for path in paths[ray_indices[2] + 1:ray_indices[3]]
                   if path_is(path, 's', FRAME_WIDTH, 'llll')]
        if len(mirrors) != 1:
            raise ValueError('Expected one finite turning mirror')
        mirror_low, mirror_high, _, _ = closed_frame(mirrors[0])
        points.update(DOutput=probe[0], M=turn[0], MLo=mirror_low, MHi=mirror_high)
        rays.extend((probe, turn))
    else:
        rays.append(from_joint(lines[3], pb))
    points['CIn'] = from_joint(lines[len(rays)], pb)[1]
    joint = pb
    for line in lines[len(rays):]:
        ray = from_joint(line, joint)
        rays.append(ray)
        joint = ray[1]
    surfaces = [(a_low, a_high), (b_low, b_high)]
    if combiner:
        surfaces.append((points['MLo'], points['MHi']))
    check_visible(pixmap, rays + surfaces)

    measured_arrows = []
    for i, end, ray in zip(ray_indices, ray_indices[1:] + [len(paths)], rays):
        shapes = [path for path in paths[i + 1:end] if path_is(path, 'fs', RAY_WIDTH, 'clc')]
        measured_arrows.append(''.join(check_arrow(path, ray) for path in shapes))
    if measured_arrows != expected_arrows:
        raise ValueError(f'Wrong directional arrows {measured_arrows}')

    dots = [path['rect'] for path in paths[ray_indices[1] + 1:ray_indices[2]]
            if path_is(path, 'f', 0, 'cccc')]
    marked = sorted(midpoint(point(rect.tl), point(rect.br)) for rect in dots)
    if len(marked) != 2 or any(math.dist(mark, joint) > POINT_TOLERANCE
                               for mark, joint in zip(marked, (pa, pb))):
        raise ValueError('Visible plate junctions must coincide with both ray joints')

    tilt, thickness, index = parameters
    errors = verify_geometry(points, tilt, thickness, index)
    tangent = normalized(subtract(a_high, a_low))
    normal = tangent[1], -tangent[0]
    face_length = (1.64 if combiner else 1.9) * CM_TO_PT
    for name, low, high in [('A', a_low, a_high), ('B', b_low, b_high)]:
        errors[f'face_{name}_length_pt'] = abs(math.dist(low, high) - face_length)
    errors['face_spacing_pt'] = abs(dot(subtract(b_low, a_low), normal) - thickness * CM_TO_PT)
    errors['snell_exit'] = abs(index * dot(normalized(subtract(pb, pa)), tangent)
                               - dot(normalized(subtract(points['CIn'], pb)), tangent))
    if tilt == 45:
        errors['front_reflection'] = reflection_error(subtract(pa, laser), subtract(front[1], front[0]), tangent)
        if not combiner:
            rear = rays[3]
            errors['rear_reflection'] = reflection_error(
                subtract(pb, points['CIn']), subtract(rear[1], rear[0]), tangent)
    if combiner:
        errors.update(verify_reflections(points))
        errors['mirror_length_pt'] = abs(math.dist(points['MHi'], points['MLo']) - 1.14 * CM_TO_PT)
    for name, error in errors.items():
        limit = POINT_TOLERANCE if name.endswith('_pt') else DIRECTION_TOLERANCE
        if not math.isfinite(error) or error > limit:
            raise ValueError(f'{name} error {error:.6g} exceeds {limit}')
    reflection_scope = ('shown_reflected_branches' if tilt == 45
                        else 'excluded_fixed_vertical_branches_in_tilt_probe')
    return {'errors': errors, 'reflection_scope': reflection_scope,
            'ray_count': len(rays), 'arrow_directions': measured_arrows,
            'visible_samples_216_dpi': 3 * (len(rays) + len(surfaces)),
            'entry_relative_to_laser_pt': subtract(pa, laser),
            'exit_relative_to_entry_pt': subtract(pb, pa)}


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def read_proofs(proofs, alias, variant):
    stem = f'evidence/{alias}-{"variant" if variant else "canonical"}'
    members = [stem + extension for extension in ('.tex', '.pdf', '.fls')]
    matches = []
    for path in proofs:
        with ZipFile(path) as archive:
            if members[1] in archive.namelist():
                for member in members:
                    if archive.namelist().count(member) != 1:
                        raise ValueError(f'Missing or duplicate {member} in {path.name}')
                matches.append((path.name, *(archive.read(member) for member in members)))
    if len(matches) != 1:
        raise ValueError(f'Expected exactly one native proof for {alias}, found {len(matches)}')
    return matches[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fixtures', type=Path, required=True)
    parser.add_argument('--native-report', type=Path, required=True)
    parser.add_argument('--proof', type=Path, action='append', required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    fixtures = json.loads(args.fixtures.read_text(encoding='utf-8-sig'))
    native = json.loads(args.native_report.read_text(encoding='utf-8-sig'))
    if native['status'] != 'PASS' or len(fixtures) != 7 or not FIGURES <= fixtures.keys():
        raise ValueError('Expected successful native evidence for both plates and five diagnostic builds')
    results = {}
    for alias in sorted(fixtures, key=lambda key: key not in FIGURES):
        fixture = fixtures[alias]
        figure = fixture['figure']
        proof, source, pdf, recorder = read_proofs(args.proof, alias, alias != figure)
        source_hash, pdf_hash, recorder_hash = map(sha256, (source, pdf, recorder))
        checked = native['cases'][alias]
        if (checked['figure_id'] != figure or source_hash != fixture['sha256']
                or source_hash != checked['source_sha256'] or pdf_hash != checked['pdf_sha256']
                or recorder_hash != checked['recorder']['sha256']
                or fixture['dependency_sha256'] != checked['dependency_sha256']['optics-common.tex']):
            raise ValueError(f'The source, dependency or PDF evidence for {alias} disagrees with the native report')
        result = measure(pdf, figure == 'AK-F6_5', fixture['parameters'])
        result.update(archive=proof, pdf_sha256=pdf_hash, fls_sha256=recorder_hash,
                      source_sha256=source_hash, parameters=fixture['parameters'])
        if alias != figure:
            if sum(a != b for a, b in zip(result['parameters'], results[figure]['parameters'])) != 1:
                raise ValueError(f'{alias} did not vary exactly one parameter')
            baseline = results[figure]
            result['entry_displacement_pt'] = math.dist(result['entry_relative_to_laser_pt'],
                                                         baseline['entry_relative_to_laser_pt'])
            result['exit_displacement_pt'] = math.dist(result['exit_relative_to_entry_pt'],
                                                        baseline['exit_relative_to_entry_pt'])
            if result['entry_displacement_pt'] > POINT_TOLERANCE or result['exit_displacement_pt'] < 0.05:
                raise ValueError(f'{alias} changed the entry or failed to displace the exit')
        results[alias] = result
    args.out.write_text(json.dumps(results, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')


if __name__ == '__main__':
    main()
