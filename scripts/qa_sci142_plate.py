#!/usr/bin/env python3
"""Verify SCI142 plate intersections, refraction and reflection using XeLaTeX coordinates."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess
from qa_sci142_tex import xelatex_command


FIXTURES = Path(__file__).resolve().parents[1] / 'roadmap/Tikzarium_Scientific_142_R4/fixtures/AK'
PARAMETERS = re.compile(r'^([ \t]*)\\PlateParameters\{([0-9.]+)\}\{([0-9.]+)\}\{([0-9.]+)\}[ \t]*$',
                        re.MULTILINE)
POINTS = ('LOutput', 'PA', 'PB', 'PAlow', 'PAhigh', 'PBlow', 'PBhigh', 'CIn')
COORDINATE = re.compile(r'^TZPLATE ([A-Za-z]+) (-?[0-9.]+)pt,(-?[0-9.]+)pt\s*$', re.MULTILINE)
RAY_COORDINATE = re.compile(r'^TZPLATE END (\w+) ([A-Za-z]+) (-?[0-9.]+)pt,(-?[0-9.]+)pt$', re.MULTILINE)
RAYS = {'incident': r'\draw[ray] (LOutput)--(PA);', 'inside': r'\draw[beam] (PA)--(PB);',
        'outgoing': r'\draw[pair] (PB)--(CIn);'}
COMBINING_RAYS = {'incident': r'\draw[ray] (UOutput)--(PA);', 'inside': RAYS['inside'],
                  'probe': r'\draw[ray] (DOutput)--(M);', 'reflected': r'\draw[ray] (M)--(PB);',
                  'outgoing': r'\draw[ray] (PB)--(CIn);'}
COMBINING_POINTS = ('UOutput', *POINTS[1:], 'DOutput', 'M', 'MLo', 'MHi')
CM_TO_PT = 72.27 / 2.54


def subtract(a, b):
    return a[0] - b[0], a[1] - b[1]


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1]


def normalized(ray):
    length = math.hypot(*ray)
    if length <= 0.02:
        raise ValueError('Degenerate reflection ray')
    return ray[0] / length, ray[1] / length


def verify_reflections(points):
    mirror_tangent = normalized(subtract(points['MHi'], points['MLo']))
    plate_tangent = normalized(subtract(points['PBhigh'], points['PBlow']))
    incoming_probe = subtract(points['M'], points['DOutput'])
    turned_probe = subtract(points['PB'], points['M'])
    combined_ray = subtract(points['CIn'], points['PB'])
    if incoming_probe[0] <= 0 or abs(incoming_probe[1]) > 0.02:
        raise ValueError('The lower probe does not travel right from the laser to the mirror')
    if turned_probe[1] <= 0 or abs(turned_probe[0]) > 0.02:
        raise ValueError('The turned probe does not travel up from the mirror to the plate')
    local_mirror = subtract(points['M'], points['MLo'])
    mirror_normal = mirror_tangent[1], -mirror_tangent[0]
    if not 0 <= dot(local_mirror, mirror_tangent) <= math.dist(points['MHi'], points['MLo']):
        raise ValueError('Reflection outside the finite turning mirror')
    errors = {'mirror_intersection_pt': abs(dot(local_mirror, mirror_normal))}
    for label, incoming, outgoing, tangent in [
        ('mirror', incoming_probe, turned_probe, mirror_tangent),
        ('combiner', turned_probe, combined_ray, plate_tangent),
    ]:
        unit = normalized(incoming)
        projection = dot(unit, tangent)
        reflected = tuple(2 * projection * axis - component for axis, component in zip(tangent, unit))
        errors[f'{label}_reflection'] = math.dist(reflected, normalized(outgoing))
    for name, error in errors.items():
        if error > (0.02 if name.endswith('_pt') else 0.001):
            raise ValueError(f'{name} error {error:.6g} exceeds tolerance')
    return errors


def verify_geometry(points, tilt, thickness, index):
    if not (0 < tilt < 90 and 0 < thickness and 1 <= index
            and all(math.isfinite(value) for point in points.values() for value in point)):
        raise ValueError('Invalid plate parameters or coordinates')
    tangent = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))
    normal = tangent[1], -tangent[0]
    incident = subtract(points['PA'], points['UOutput' if 'UOutput' in points else 'LOutput'])
    inside = subtract(points['PB'], points['PA'])
    outgoing = subtract(points['CIn'], points['PB'])
    distance = dot(inside, normal)
    sine_incident = dot(incident, tangent) / math.hypot(*incident)
    sine_refracted = dot(inside, tangent) / math.hypot(*inside)
    errors = {
        'normal_thickness_pt': abs(distance - thickness * CM_TO_PT),
        'snell': abs(sine_incident - index * sine_refracted),
        'horizontal_incident_pt': abs(incident[1]),
        'horizontal_outgoing_pt': abs(outgoing[1]),
    }
    for face, crossing in [('A', points['PA']), ('B', points['PB'])]:
        from_low = subtract(crossing, points[f'P{face}low'])
        edge = subtract(points[f'P{face}high'], points[f'P{face}low'])
        errors[f'face_{face}_direction_pt'] = abs(dot(edge, normal))
        errors[f'face_{face}_intersection_pt'] = abs(dot(from_low, normal))
        length = dot(edge, tangent)
        if length <= 0.02 or not 0 <= dot(from_low, tangent) <= length:
            raise ValueError(f'Intersection outside face {face}')
    if incident[0] <= 0 or distance <= 0 or outgoing[0] <= 0:
        raise ValueError('Ray travels in the wrong direction')
    for name, error in errors.items():
        # PGF trigonometry and TeX dimension conversions are fixed-precision.
        if error > (0.001 if name == 'snell' else 0.02):
            raise ValueError(f'{name} error {error:.6g} exceeds tolerance')
    return errors


def emit_point(point, label):
    return (rf'\pgfextractx{{\dimen0}}{{\pgfpointanchor{{{point}}}{{center}}}}'
            rf'\pgfextracty{{\dimen2}}{{\pgfpointanchor{{{point}}}{{center}}}}'
            rf'\typeout{{TZPLATE {label} \the\dimen0,\the\dimen2}}')


def ray_endpoints(ray):
    return re.findall(r'\(([A-Za-z]+)\)', ray)


def instrument(source, rays, points):
    for label, ray in rays.items():
        pattern = rf'^([ \t]*{re.escape(ray)})[ \t]*$'
        lines = [rf'\typeout{{TZPLATE RAY {label}}}']
        lines.extend(emit_point(point, f'END {label} {point}') for point in ray_endpoints(ray))
        if label == 'outgoing':
            lines.extend(emit_point(point, point) for point in points)
        source, count = re.subn(pattern, lambda match: match[1] + '\n' + '\n'.join(lines),
                                source, count=2, flags=re.MULTILINE)
        if count != 1:
            raise ValueError(f'Unrecognized {label} ray')
    return source


def verify_ray_endpoints(tex_log, rays, points):
    recorded = RAY_COORDINATE.findall(tex_log)
    expected = [(label, point) for label, ray in rays.items() for point in ray_endpoints(ray)]
    if [(label, point) for label, point, _, _ in recorded] != expected:
        raise ValueError('Missing or duplicated ray endpoints')
    for label, point, x, y in recorded:
        if math.dist((float(x), float(y)), points[point]) > 0.02:
            raise ValueError(f'{label} did not meet the recorded {point} anchor')


def render(source, dependency, name, parameters, out, engine, rays, expected_points):
    run = out / name
    run.mkdir()
    command = r'\PlateParameters' + ''.join('{' + str(value) + '}' for value in parameters)
    if name != 'baseline':
        source = PARAMETERS.sub(lambda match: match[1] + command, source, count=1)
    (run / 'figure.tex').write_text(source, encoding='utf-8', newline='\n')
    (run / 'optics-common.tex').write_bytes(dependency)
    with (run / 'stdout.log').open('wb') as log:
        subprocess.run([*engine, '-recorder', 'figure.tex'], cwd=run,
                       stdout=log, stderr=subprocess.STDOUT, check=True, timeout=60)
    if (run / 'figure.pdf').stat().st_size == 0:
        raise ValueError(f'{name} produced no PDF')
    recorder = (run / 'figure.fls').read_text(encoding='utf-8', errors='replace')
    expected_input = (run / 'optics-common.tex').resolve()
    if not any((run / line[6:]).resolve() == expected_input
               for line in recorder.splitlines() if line.startswith('INPUT ')):
        raise ValueError(f'{name} did not read the recorded optical dependency')
    tex_log = (run / 'figure.log').read_text(encoding='utf-8', errors='replace')
    if re.findall(r'^TZPLATE RAY (\w+)$', tex_log, re.MULTILINE) != list(rays):
        raise ValueError(f'{name} did not execute all required ray statements exactly once in order')
    matches = COORDINATE.findall(tex_log)
    if sorted(point for point, _, _ in matches) != sorted(expected_points):
        raise ValueError(f'{name} did not emit all coordinates exactly once')
    points = {point: (float(x), float(y)) for point, x, y in matches}
    verify_ray_endpoints(tex_log, rays, points)
    errors = verify_geometry(points, *parameters)
    if 'M' in points:
        errors.update(verify_reflections(points))
    return {'parameters': list(parameters), 'points_pt': points,
            'errors': errors}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--engine', default='xelatex')
    parser.add_argument('--case', choices=['AK-F6_4', 'AK-F6_5'], default='AK-F6_4')
    args = parser.parse_args()
    args.out.mkdir(parents=True)
    directory = FIXTURES / args.case.removeprefix('AK-')
    fixture = (directory / 'figure.tex').read_bytes()
    common = (directory / 'optics-common.tex').read_bytes()
    source = fixture.decode('utf-8-sig').replace('\r\n', '\n')
    combined = args.case == 'AK-F6_5'
    rays, points = (COMBINING_RAYS, COMBINING_POINTS) if combined else (RAYS, POINTS)
    result = {'id': args.case, 'level': 'L4', 'source_sha256': hashlib.sha256(fixture).hexdigest(),
              'dependency_sha256': hashlib.sha256(common).hexdigest(), 'runs': {}}
    try:
        engine = xelatex_command(args.engine)
        source = instrument(source, rays, points)
        inputs = PARAMETERS.findall(source)
        if len(inputs) != 1:
            raise ValueError('Expected exactly one literal plate parameter declaration')
        tilt, thickness, index = map(float, inputs[0][1:])
        trials = {
            'baseline': (tilt, thickness, index),
            'thickness': (tilt, thickness + 0.12, index), 'index': (tilt, thickness, index + 0.2),
        }
        # AK-F6_5 combines a vertical probe with the horizontal output at a 45-degree face.
        if not combined:
            trials['tilt'] = (tilt + 8, thickness, index)
        for name, parameters in trials.items():
            trial = render(source, common, name, parameters, args.out, engine, rays, points)
            if name != 'baseline':
                baseline = result['runs']['baseline']['points_pt']
                coordinates = trial['points_pt']
                if math.dist(coordinates['PA'], baseline['PA']) > 0.02 or math.dist(coordinates['PB'], baseline['PB']) < 0.05:
                    raise ValueError(f'{name} did not preserve entrance and move exit')
            result['runs'][name] = trial
        result['status'] = 'PASS'
    except (ValueError, ArithmeticError, subprocess.SubprocessError, OSError) as exc:
        result.update(status='FAIL', reason=str(exc))
    (args.out / 'result.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(result))
    return 0 if result['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
