#!/usr/bin/env python3
"""Verify that XeLaTeX moves both plotted strokes for each AK-F15_9 level."""

import argparse
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import re
import subprocess

from qa_sci142_levels import FIXTURE, check
from qa_sci142_tex import xelatex_command


NUMBER = r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)'
FORMULA = re.compile(
    rf'\\newcommand\{{\\EnergyAt\}}\[2\]\{{\s*({NUMBER})\s*\+\s*({NUMBER})\s*\*\s*\(#1\)'
    rf'\s*\+\s*({NUMBER})\s*\*\s*\(#2\)\s*\}}'
)
POINT = rf'\(\s*({NUMBER})\s*,\s*\{{\\EnergyAt\{{([0-9]+)\}}\{{([0-9]+)\}}\}}\s*\)'
STROKE = re.compile(rf'^([ \t]*)\\draw\[(fine|light)\]\s*{POINT}\s*--\s*{POINT};[ \t]*$', re.MULTILINE)
ROW = re.compile(
    r'^([ \t]*\\draw\[fine\][^\n]*)\n([^\n]*\$\\textit\{[0-9]+,[0-9]+\}\$\};)'
    r'\n([ \t]*\\draw\[light\][^\n]*)$',
    re.MULTILINE,
)
MEASUREMENT = re.compile(r'^TZLEVEL (fine|light) ([0-9]+) ([0-9]+) ([12]) (-?[0-9.]+)pt$', re.MULTILINE)
PT_PER_CM = Fraction('72.27') / Fraction('2.54')
TOLERANCE_PT = Fraction('0.02')
LITERAL_REFERENCE_SHA256 = 'f5b2a26471e7c24fa5881eff0d1b3f01640abb843e2809d3f1d49fe36dda175e'


def instrument(source):
    states = set()

    def trace(match):
        indent, style, first_x, n, m, second_x, second_n, second_m = match.groups()
        key = style, int(n), int(m)
        if (n, m) != (second_n, second_m) or key in states:
            raise ValueError(f'Inconsistent stroke for {key}')
        states.add(key)
        y = rf'{{\EnergyAt{{{n}}}{{{m}}}}}'
        anchor = f'TZLevels-{style}-{n}-{m}'
        original = (rf'{indent}\draw[{style}] ({first_x},{y}) coordinate ({anchor}-1)'
                    rf'--({second_x},{y}) coordinate ({anchor}-2);')
        probes = [rf'\pgfextracty{{\dimen0}}{{\pgfpointanchor{{{anchor}-{side}}}{{center}}}}'
                  rf'\typeout{{TZLEVEL {style} {n} {m} {side} \the\dimen0}}' for side in (1, 2)]
        return '\n'.join((original, *probes))

    def trace_row(row):
        first, label, second = row.groups()
        strokes = [STROKE.fullmatch(stroke) for stroke in (first, second)]
        if not all(strokes):
            raise ValueError(f'Cannot instrument level {label}')
        return '\n'.join((trace(strokes[0]), label, trace(strokes[1])))

    source = ROW.sub(trace_row, source)
    if len(states) != 110 or {state[1:] for state in states if state[0] == 'fine'} != {
            state[1:] for state in states if state[0] == 'light'}:
        raise ValueError('Expected paired strokes of 55 states')
    return source, states


def build(out, source, argv):
    out.mkdir()
    (out / 'figure.tex').write_bytes(source)
    with (out / 'stdout.log').open('wb') as log:
        subprocess.run([*argv, 'figure.tex'], cwd=out, check=True, stdout=log,
                       stderr=subprocess.STDOUT, timeout=60)
    if not (out / 'figure.pdf').stat().st_size:
        raise ValueError('XeLaTeX did not produce a PDF')


def measurements(out, source, argv, coefficients):
    traced, states = instrument(source)
    build(out, traced.encode(), argv)
    log = (out / 'figure.log').read_text(encoding='utf-8', errors='replace')
    records = MEASUREMENT.findall(log)
    observed = {(style, int(n), int(m), int(side)): Fraction(y) for style, n, m, side, y in records}
    expected = {(style, n, m, side) for style, n, m in states for side in (1, 2)}
    if set(observed) != expected or len(records) != len(expected):
        raise ValueError('XeLaTeX must emit each of the 220 stroke endpoints exactly once')
    origin, step_n, step_m = coefficients
    for (style, n, m, side), y in observed.items():
        target = (origin + step_n * n + step_m * m) * PT_PER_CM
        if abs(y - target) > TOLERANCE_PT:
            raise ValueError(f'{style} {n},{m} endpoint {side}: {float(y)} pt, expected {float(target)} pt')
    return observed


def raster_compare(original, candidate, rasterizer):
    images = []
    for parent in (original, candidate):
        subprocess.run([rasterizer, '-f', '1', '-l', '1', '-singlefile', '-r', '144', 'figure.pdf', 'figure'],
                       cwd=parent, check=True, timeout=15)
        with (parent / 'figure.ppm').open('rb') as ppm:
            magic = ppm.readline().strip()
            size = tuple(map(int, ppm.readline().split()))
            depth = ppm.readline().strip()
            pixels = ppm.read()
        if magic != b'P6' or depth != b'255' or len(size) != 2 or len(pixels) != size[0] * size[1] * 3:
            raise ValueError('Invalid Poppler raster')
        images.append((size, pixels))
    (size, old), (new_size, new) = images
    if new_size != size:
        raise ValueError(f'PDF raster dimensions changed: {size} to {new_size}')
    changed = sum(old[i:i + 3] != new[i:i + 3] for i in range(0, len(old), 3))
    return {'size': size, 'changed_pixels': changed, 'changed_fraction': changed / (size[0] * size[1]), 'dpi': 144}


def verify(out, candidate, reference, argv, rasterizer):
    if hashlib.sha256(reference).hexdigest() != LITERAL_REFERENCE_SHA256:
        raise ValueError('Expected the literal AK-F15_9 fixture from cae40eb')
    static = check(candidate)
    if static['status'] != 'PASS':
        raise ValueError(f'Parametric source gate failed: {static}')
    source = candidate.decode('utf-8-sig').replace('\r\n', '\n')
    matches = list(FORMULA.finditer(source))
    if len(matches) != 1:
        raise ValueError('Expected exactly one shared EnergyAt formula')
    formula = matches[0]
    coefficients = list(map(Fraction, formula.groups()))
    build(out / 'literal-reference', reference, argv)
    build(out / 'parametric', candidate, argv)
    raster = raster_compare(out / 'literal-reference', out / 'parametric', rasterizer)
    if raster['changed_fraction'] > 0.005:
        raise ValueError(f'Level diagram appearance changed beyond the raster tolerance: {raster}')
    baseline = measurements(out / 'baseline-trace', source, argv, coefficients)
    variants = []
    for index, name in [(1, 'step-n'), (2, 'step-m')]:
        begin, end = formula.span(index + 1)
        replacement = format(float(coefficients[index] + Fraction('0.01')), '.6f')
        changed_source = source[:begin] + replacement + source[end:]
        expected = coefficients.copy()
        expected[index] = Fraction(replacement)
        measured = measurements(out / name, changed_source, argv, expected)
        moved = sum(abs(y - baseline[key]) > TOLERANCE_PT for key, y in measured.items())
        expected_moved = sum(key[index] != 0 for key in baseline)
        if moved != expected_moved:
            raise ValueError(f'{name} moved {moved} endpoints, expected {expected_moved}')
        variants.append({'parameter': name, 'old': str(coefficients[index]), 'new': replacement,
                         'moved_endpoints': moved, 'unchanged_endpoints': len(baseline) - moved})
    return {'status': 'PASS', 'state_count': static['states'], 'endpoints': len(baseline),
            'static_check': static, 'raster_comparison': raster, 'independent_perturbations': variants}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--literal-reference', required=True, type=Path)
    parser.add_argument('--engine', default='xelatex')
    parser.add_argument('--rasterizer', default='pdftoppm')
    args = parser.parse_args()
    candidate, reference = FIXTURE.read_bytes(), args.literal_reference.read_bytes()
    args.out.mkdir(parents=True)
    result = {'id': 'AK-F15_9', 'level': 'L4',
              'source_sha256': hashlib.sha256(candidate).hexdigest(),
              'literal_reference_sha256': hashlib.sha256(reference).hexdigest()}
    try:
        result.update(verify(args.out, candidate, reference, xelatex_command(args.engine), args.rasterizer))
    except (ValueError, ArithmeticError, subprocess.SubprocessError, OSError) as exc:
        result.update(status='FAIL', reason=str(exc))
    report = json.dumps(result, indent=2, allow_nan=False)
    (args.out / 'result.json').write_text(report + '\n', encoding='utf-8')
    print(report)
    return 0 if result['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
