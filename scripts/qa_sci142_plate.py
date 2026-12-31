#!/usr/bin/env python3
"""Verify SCI142 AK-F6_4 plate intersections and refraction using XeLaTeX coordinates."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess
from qa_sci142_tex import xelatex_command


FIXTURE = Path(__file__).resolve().parents[1] / 'roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F6_4'
PARAMETERS = re.compile(r'^([ \t]*)\\PlateParameters\{([0-9.]+)\}\{([0-9.]+)\}\{([0-9.]+)\}[ \t]*$',
                        re.MULTILINE)
POINTS = ('LOutput', 'PA', 'PB', 'PAlow', 'PAhigh', 'PBlow', 'PBhigh', 'CIn')
COORDINATE = re.compile(r'^TZPLATE ([A-Za-z]+) (-?[0-9.]+)pt,(-?[0-9.]+)pt\s*$', re.MULTILINE)
RAYS = {'incident': r'\draw[ray] (LOutput)--(PA);', 'inside': r'\draw[beam] (PA)--(PB);',
        'outgoing': r'\draw[pair] (PB)--(CIn);'}
CM_TO_PT = 72.27 / 2.54


def subtract(a, b):
    return a[0] - b[0], a[1] - b[1]


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1]


def verify_geometry(points, tilt, thickness, index):
    if not (0 < tilt < 90 and 0 < thickness and 1 <= index
            and all(math.isfinite(value) for point in points.values() for value in point)):
        raise ValueError('Invalid plate parameters or coordinates')
    tangent = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))
    normal = tangent[1], -tangent[0]
    incident = subtract(points['PA'], points['LOutput'])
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


def instrument(source):
    for label, ray in RAYS.items():
        pattern = rf'^([ \t]*{re.escape(ray)})[ \t]*$'
        source, count = re.subn(pattern, lambda match: match[1] + rf'\typeout{{TZPLATE RAY {label}}}',
                                source, flags=re.MULTILINE)
        if count != 1:
            raise ValueError(f'Unrecognized {label} ray')
    probes = []
    for point in POINTS:
        probes.append(rf'\pgfextractx{{\dimen0}}{{\pgfpointanchor{{{point}}}{{center}}}}'
                      rf'\pgfextracty{{\dimen2}}{{\pgfpointanchor{{{point}}}{{center}}}}'
                      rf'\typeout{{TZPLATE {point} \the\dimen0,\the\dimen2}}')
    marker = r'\typeout{TZPLATE RAY outgoing}'
    return source.replace(marker, marker + '\n' + '\n'.join(probes), 1)


def render(source, dependency, name, parameters, out, engine):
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
    if re.findall(r'^TZPLATE RAY (\w+)$', tex_log, re.MULTILINE) != list(RAYS):
        raise ValueError(f'{name} did not execute all three ray statements exactly once in order')
    matches = COORDINATE.findall(tex_log)
    if sorted(point for point, _, _ in matches) != sorted(POINTS):
        raise ValueError(f'{name} did not emit all coordinates exactly once')
    points = {point: (float(x), float(y)) for point, x, y in matches}
    return {'parameters': list(parameters), 'points_pt': points,
            'errors': verify_geometry(points, *parameters)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--engine', default='xelatex')
    args = parser.parse_args()
    args.out.mkdir(parents=True)
    fixture = (FIXTURE / 'figure.tex').read_bytes()
    common = (FIXTURE / 'optics-common.tex').read_bytes()
    source = fixture.decode('utf-8-sig').replace('\r\n', '\n')
    result = {'id': 'AK-F6_4', 'level': 'L4', 'source_sha256': hashlib.sha256(fixture).hexdigest(),
              'dependency_sha256': hashlib.sha256(common).hexdigest(), 'runs': {}}
    try:
        engine = xelatex_command(args.engine)
        source = instrument(source)
        inputs = PARAMETERS.findall(source)
        if len(inputs) != 1:
            raise ValueError('Expected exactly one literal plate parameter declaration')
        tilt, thickness, index = map(float, inputs[0][1:])
        for name, parameters in {
            'baseline': (tilt, thickness, index), 'tilt': (tilt + 8, thickness, index),
            'thickness': (tilt, thickness + 0.12, index), 'index': (tilt, thickness, index + 0.2),
        }.items():
            trial = render(source, common, name, parameters, args.out, engine)
            if name != 'baseline':
                baseline = result['runs']['baseline']['points_pt']
                points = trial['points_pt']
                if math.dist(points['PA'], baseline['PA']) > 0.02 or math.dist(points['PB'], baseline['PB']) < 0.05:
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
