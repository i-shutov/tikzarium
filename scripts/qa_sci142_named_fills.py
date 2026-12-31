#!/usr/bin/env python3
"""Verify that the rendered SCI142 fills respond to both named boundaries."""

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from qa_sci142_tex import xelatex_command


FIXTURES = Path(__file__).resolve().parents[1] / 'roadmap/Tikzarium_Scientific_142_R4/fixtures/SR'
DPI = 144


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f'Expected one target for {old!r}')
    return source.replace(old, new)


def count_color(ppm, color):
    with ppm.open('rb') as stream:
        if stream.readline().strip() != b'P6':
            raise ValueError('Expected a binary PPM from Poppler')
        width, height = map(int, stream.readline().split())
        if stream.readline().strip() != b'255':
            raise ValueError('Expected an 8-bit PPM from Poppler')
        pixels = stream.read()
    if len(pixels) != 3 * width * height:
        raise ValueError('Incomplete raster')
    if color == 'magenta':
        predicate = lambda r, g, b: r > 200 and g < 100 and b > 200
    elif color == 'green':
        predicate = lambda r, g, b: 100 <= r <= 160 and g > 230 and 100 <= b <= 160
    else:
        raise ValueError(f'Unknown mask color {color}')
    return sum(predicate(*rgb) for rgb in zip(pixels[::3], pixels[1::3], pixels[2::3]))


def render(out, source, engine, rasterizer, color):
    out.mkdir()
    (out / 'figure.tex').write_bytes(source)
    with (out / 'stdout.log').open('wb') as log:
        subprocess.run([*engine, 'figure.tex'], cwd=out,
                       check=True, stdout=log, stderr=subprocess.STDOUT, timeout=60)
        subprocess.run(
            [rasterizer, '-f', '1', '-l', '1', '-singlefile', '-r', str(DPI), 'figure.pdf', 'figure'],
            cwd=out, check=True, stdout=log, stderr=subprocess.STDOUT, timeout=15,
        )
    return count_color(out / 'figure.ppm', color)


def verify_case(case, out, engine, rasterizer):
    original = (FIXTURES / case / 'figure.tex').read_bytes()
    result = {'id': case, 'level': 'L4', 'source_sha256': hashlib.sha256(original).hexdigest(),
              'dpi': DPI, 'fill_pixel_count': {}}
    if case == 'SV-006':
        color = 'magenta'
        pairs = [
            ('floor line and A', {
                'floor-line': (rb'\path [name path=floor line] (3,-1) -- (4.29,-1);',
                               rb'\path [name path=floor line] (3,-.8) -- (4.29,-.8);'),
                'curve-A': (rb'{-sqrt(-ln(-\x+4.3))}', rb'{-.80*sqrt(-ln(-\x+4.3))}'),
            }),
            ('ceil line and B', {
                'ceil-line': (rb'\path [name path=ceil line] (3,1) -- (4.29,1);',
                              rb'\path [name path=ceil line] (3,.8) -- (4.29,.8);'),
                'curve-B': (rb'{sqrt(-ln(-\x+4.3))}', rb'{.80*sqrt(-ln(-\x+4.3))}'),
            }),
        ]
    elif case == 'SV-027':
        color = 'green'
        pairs = [('xaxis and S', {
            'xaxis': (rb'(0,0) -- (\pgfkeysvalueof{/pgfplots/xmax},0)',
                      rb'(0,.07) -- (\pgfkeysvalueof{/pgfplots/xmax},.07)'),
            'curve-S': (b'name path=S,thick] {smallgauss(x)};',
                        b'name path=S,thick] {.72*smallgauss(x)};'),
        })]
    counts = result['fill_pixel_count']
    try:
        for pair, trials in pairs:
            baseline = original
            pair_dir = out / pair.replace(' ', '-')
            pair_dir.mkdir()
            if case == 'SV-006':
                # Tag only the visible hatch of this pair. The other fill remains blue.
                clue = rb'\tikzfillbetween[of=' + pair.encode('ascii') + b','
                if original.count(clue) != 1:
                    raise ValueError(f'Unrecognized fill for {pair}')
                start = original.index(clue)
                end = original.index(b';', start)
                tagged = replace_once(original[start:end], b'pattern color=blue', b'pattern color=magenta')
                baseline = original[:start] + tagged + original[end:]
            elif original.count(b'fill between[of=xaxis and S]') != 1:
                raise ValueError(f'Unrecognized fill for {pair}')
            else:
                # The red curve can cover green pixels without moving the fill.
                # Keep the named geometry and suppress only that overlay in every comparison.
                baseline = replace_once(original, b'name path=S,thick]', b'name path=S,thick,draw opacity=0]')
                old, new = trials['curve-S']
                trials['curve-S'] = tuple(part.replace(b',thick]', b',thick,draw opacity=0]') for part in (old, new))
            reference = render(pair_dir / 'baseline', baseline, engine, rasterizer, color)
            counts[pair] = {'baseline': reference}
            if reference < 30:
                raise ValueError(f'Paint of {pair} is missing from the baseline raster')
            for name, (old, new) in trials.items():
                pixels = render(pair_dir / name, replace_once(baseline, old, new), engine, rasterizer, color)
                counts[pair][name] = pixels
                if abs(pixels - reference) < max(15, 0.02 * reference):
                    raise ValueError(f'No measurable fill response to {name}')
        result['status'] = 'PASS'
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        result.update(status='FAIL', reason=str(error))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--engine', default='xelatex')
    parser.add_argument('--rasterizer', default='pdftoppm')
    args = parser.parse_args()
    engine = xelatex_command(args.engine)
    args.out.mkdir(parents=True)
    results = []
    for case in ('SV-006', 'SV-027'):
        out = args.out / case
        out.mkdir()
        results.append(verify_case(case, out, engine, args.rasterizer))
    report = json.dumps(results, indent=2)
    (args.out / 'result.json').write_text(report + '\n', encoding='utf-8')
    print(report)
    return 0 if all(case['status'] == 'PASS' for case in results) else 1


if __name__ == '__main__':
    raise SystemExit(main())
