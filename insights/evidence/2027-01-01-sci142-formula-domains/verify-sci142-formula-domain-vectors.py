#!/usr/bin/env python3
"""Verify formula-domain PDF geometry and its native XeLaTeX evidence."""

import argparse
from collections import Counter
import hashlib
from io import BytesIO
import json
from math import cosh, exp
from pathlib import Path
import re
from zipfile import BadZipFile, ZipFile

import pymupdf as pdf

ROOT = Path(__file__).resolve().parent
ORACLE_SHA = 'fb717cea8b4062e2b27b817da176cfc88adb7b8ed7fcde937dbd8d70cbd455d8'
PHASES = ('before', 'edited', 'undo')
BP = 72 / 2.54
TOLERANCE = .02
FORMULAS = {
    'AK-F3_2': (1, 1, lambda t: (t, .68 + 4.45 / cosh(.94 * (t - 5.15)))),
    'AK-F5_1': (-5.35, .82, lambda t: (5.17 + .82 * t, 2.81 + 3 / (1 + t*t))),
    'AK-F6_1': (-3.72, 1, lambda t: (4.38 + t, .66 + 3.77 / (1 + t*t))),
    'AK-F6_2': (-4.75, .98, lambda t: (5.35 + .98 * t, 5.16 + .55 + 3.44 * exp(-(.35*t)**2))),
    'AK-F6_3': (-4.45, 1.03, lambda t: (5.08 + 1.03 * t, 4.68 + .52 + 1.52 * exp(-(.41*t)**2) +
                                        2.46 * exp(-((t - 1.90) / .135)**2))),
}
STYLE_KEYS = ('type', 'width', 'color', 'fill', 'dashes', 'lineCap', 'lineJoin', 'closePath',
              'even_odd', 'stroke_opacity', 'fill_opacity', 'level', 'scissor')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read_json(raw):
    return json.loads(raw.decode('utf-8-sig'))


def oracle(path):
    raw = path.read_bytes().replace(b'\r\n', b'\n')
    require(sha(raw) == ORACLE_SHA, 'Unexpected local PGF sampling oracle SHA-256')
    values = read_json(raw)
    require(values['scope'] == 'LOCAL_XELATEX_ONLY' and values['status'] == 'PASS', 'Invalid local oracle scope')
    cases = {item['id']: item for item in values['cases']}
    require(tuple(cases) == tuple(FORMULAS), 'Unexpected oracle case IDs')
    return values, cases


def freeze(value):
    if isinstance(value, (pdf.Point, pdf.Rect, pdf.Quad, list, tuple)):
        return tuple(freeze(v) for v in value)
    return round(value, 5) if isinstance(value, float) else value


def geometry(raw):
    require(raw.startswith(b'%PDF-') and b'%%EOF' in raw[-1024:], 'Artifact is not a complete PDF')
    with pdf.open(stream=raw, filetype='pdf') as document:
        require(len(document) == 1, 'Expected one page')
        producer = document.metadata.get('producer', '')
        require('dvipdfmx' in producer.lower(), 'Expected a XeLaTeX dvipdfmx PDF')
        page = document[0]
        paths = Counter((tuple(freeze(path.get(key)) for key in STYLE_KEYS), freeze(path.get('items', ())))
                        for path in page.get_drawings(extended=True))
        words = Counter((word[4], freeze(word[:4])) for word in page.get_text('words'))
        pix = page.get_pixmap(dpi=144)
        return {'frame': freeze(page.rect), 'producer': producer, 'paths': paths,
                'words': words, 'raster_sha256': sha(pix.samples)}


def delta(a, b):
    return tuple(y - x for x, y in zip(a, b))


def physical_delta(world_a, world_b):
    x, y = delta(world_a, world_b)
    return x * BP, -y * BP


def rounded(values):
    return [round(v, 5) for v in values]


def compare_vectors(fig, streams, item):
    baseline, edited, undo = map(geometry, streams)
    require(baseline == undo, 'Undo differs in original vectors, text or raster')
    require(all(baseline[k] == edited[k] for k in ('frame', 'producer', 'words')), 'Page frame, engine or text changed')
    require(baseline['raster_sha256'] != edited['raster_sha256'], 'Edit did not change visible pixels')
    old, new = baseline['paths'], edited['paths']
    removed, added = list((old - new).elements()), list((new - old).elements())
    require(len(removed) == len(added) == 1, f'Expected one changed curve, got {len(removed)} → {len(added)}')
    (old_style, old_data), (new_style, new_data) = removed[0], added[0]
    require(old_style == new_style and old_style[0] == 's', 'The selected stroke style was changed')
    require(len(old_data) == len(new_data) == item['path_pieces'], 'The expected sample count was changed')
    require(old_data[0][1] == new_data[0][1], 'The start point was changed')
    require(old_data[-1][0] in ('c', 'l') and new_data[-1][0] in ('c', 'l'), 'Unknown curve end instruction')

    left = old_data[0][1]
    endpoints = {'before': old_data[-1][-1], 'edited': new_data[-1][-1]}
    lower, x_scale, formula = FORMULAS[fig]
    peg = item['pgf_final_sample']
    result = {}
    residuals = []
    for phase in ('before', 'edited'):
        measured = delta(left, endpoints[phase])
        predicted = physical_delta(formula(lower), formula(peg[phase]))
        residuals.extend(abs(a-b) for a,b in zip(measured, predicted))
        result[phase] = round(lower + measured[0] / (x_scale * BP), 6)
    observed = delta(endpoints['before'], endpoints['edited'])
    expected = physical_delta(formula(peg['before']), formula(peg['edited']))
    residuals.extend(abs(a-b) for a,b in zip(observed, expected))
    worst = max(residuals)
    require(worst <= TOLERANCE, f'PDF endpoint residual {worst:.5f} bp exceeds the sampled grid tolerance')
    return {
        'pdf_producer': baseline['producer'],
        'samples': item['path_pieces'] + 1, 'unchanged_neighbor_vectors': sum((old & new).values()),
        'unchanged_start_pdf_bp': left, 'right_end_pdf_bp': endpoints,
        'observed_delta_pdf_bp': rounded(observed), 'expected_pgf_delta_pdf_bp': rounded(expected),
        'nominal_domain_delta_pdf_bp': item['nominal_domain_delta_bp'],
        'oracle_pgf_final_samples': peg, 'inferred_pdf_final_samples': result,
        'max_grid_error_bp': round(worst, 5), 'undo_vectors_text_and_raster_identical': True,
        'pdf_sha256': dict(zip(PHASES, map(sha, streams))),
    }


def native_build(archive, prefix, report, key, phase, raw_pdf, item):
    name = f'{key}-{phase}'
    record = report['phases'][name]
    directory = f'{prefix}evidence/{name}'
    raw_tex = archive.read(directory + '.tex')
    raw_fls = archive.read(directory + '.fls')
    source_sha = item['phases'][phase]['source_sha256']
    require(sha(raw_tex) == source_sha == record['sourceSha256'], f'{name}: saved source SHA disagrees')
    require(sha(raw_pdf) == record['pdfSha256'], f'{name}: PDF was swapped or receipt does not match')
    revision = str(record['revision'])
    version = record['engineLabel']
    require('XeLaTeX' in version and 'XeLaTeX' in record['freshness'] and
            re.search(rf'Актуален\s*·\s*ревизия #{revision}\b', record['freshness']),
            f'{name}: missing fresh XeLaTeX build label')
    require(sha(raw_fls) == record['recorder']['sha256'] and
            re.search(rb'^INPUT [^\r\n]*[\\/]xelatex\.fmt\r?$', raw_fls, flags=re.MULTILINE | re.IGNORECASE),
            f'{name}: expected an original XeLaTeX .fls')
    events = [event for event in report['nativeIpc'] if event.get('command') == 'tz_render_pdf_underlay'
              and event.get('ok') is True and event.get('sourceDigest') and event.get('responseHasPdf') is True]
    number = record['buildOrdinal']
    require(type(number) is int and 1 <= number <= len(events), f'{name}: wrong native Build ordinal')
    event = events[number - 1]
    require(event['status'] == 200 and event['sourceDigest'] == source_sha and str(event['revision']) == revision and
            event['dependencyHashesVerified'] is True and record['dependencyHashesVerified'] is True,
            f'{name}: wrong native revision or PDF IPC')
    return version


def native_identity(archive, prefix, report):
    require(str(report['webview']['url']).startswith(('http://tauri.localhost/', 'https://tauri.localhost/')),
            'Native WebView was not identified')
    launch = read_json(archive.read(prefix + 'launch.json'))
    provenance = read_json(archive.read(prefix + 'PROVENANCE.json'))
    require(report['launch'] == launch and provenance['source_sha'] == launch['sourceSha'] == report['sourceSha']
            and provenance['app_sha256'] == launch['exeSha256'] and int(launch['build']) >= 22000,
            'Native launch does not match its provenance')
    return {'source_sha': report['sourceSha'], 'exe_sha256': launch['exeSha256']}


def checked_names(archive):
    names = archive.namelist()
    require(len(names) == len(set(names)) and archive.testzip() is None, 'Repeated ZIP entries or CRC failure')
    return names


def runs(path):
    with ZipFile(path) as outer:
        names = checked_names(outer)
        nested = [name for name in names if re.fullmatch(r'proofs/run-[0-9]+\.zip', name)]
        if not nested:
            yield outer, path.name
        else:
            for name in nested:
                with ZipFile(BytesIO(outer.read(name))) as child:
                    yield child, f'{path.name}:{name}'


def verify(paths, chosen, oracle_path, local):
    local_manifest, cases = oracle(oracle_path)
    result = {'status': 'FAIL', 'scope': 'LOCAL_SMOKE' if local else 'NATIVE_VECTOR_CHECK',
              'oracle_sha256': ORACLE_SHA, 'archive_sha256': {}, 'cases': {}, 'errors': {}}
    require(not local or (len(paths) == 1 and sha(paths[0].read_bytes()) == local_manifest['archive_sha256']),
            'The local smoke must use the exact preflight archive')
    builds = set()
    for path in paths:
        result['archive_sha256'][path.name] = sha(path.read_bytes())
        for archive, label in runs(path):
            names = checked_names(archive)
            report = None
            if local:
                prefix = ''
                identity = {}
            else:
                roots = [name for name in names if re.fullmatch(r'(?:.*/)?evidence/results\.json', name)]
                require(len(roots) == 1, f'{label}: expected exactly one original results.json')
                prefix = roots[0].removesuffix('evidence/results.json')
                report = read_json(archive.read(roots[0]))
                identity = native_identity(archive, prefix, report)
                builds.add(tuple(identity.values()))
            for fig in chosen:
                if not any(f'{prefix}evidence/{fig}-{phase}.pdf' in names for phase in PHASES):
                    continue
                require(fig not in result['cases'] and fig not in result['errors'], f'{fig}: repeated figures across runs')
                try:
                    streams = [archive.read(f'{prefix}evidence/{fig}-{phase}.pdf') for phase in PHASES]
                    if local:
                        require([sha(stream) for stream in streams] ==
                                [cases[fig]['phases'][phase]['pdf_sha256'] for phase in PHASES],
                                f'{fig}: local baseline PDFs do not match the oracle')
                        engine = 'local XeLaTeX'
                    else:
                        versions = {native_build(archive, prefix, report, fig, phase, raw, cases[fig])
                                    for phase, raw in zip(PHASES, streams)}
                        require(len(versions) == 1, 'XeLaTeX version changed across phases')
                        engine = versions.pop()
                    result['cases'][fig] = {**compare_vectors(fig, streams, cases[fig]), **identity,
                                            'engine': engine, 'source_archive':label}
                except (ValueError, KeyError, TypeError, RuntimeError) as error:
                    result['errors'][fig] = str(error)
    require(len(builds) <= 1, 'Proofs used different native builds')
    for fig in chosen:
        if fig not in result['cases'] and fig not in result['errors']:
            result['errors'][fig] = 'No original PDF evidence found'
    if not result['errors']:
        result['status'] = 'PASS'
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof', type=Path, nargs='+')
    parser.add_argument('--case', action='append', choices=FORMULAS, help='Verify an explicitly limited figure set')
    parser.add_argument('--local', action='store_true', help='Smoke-test the exact pinned local archive')
    parser.add_argument('--oracle', type=Path, default=ROOT.parent / '2027-01-01-sci142-formula-domain-preflight' / 'local-results.json')
    args = parser.parse_args()
    try:
        result = verify(args.proof, list(dict.fromkeys(args.case or FORMULAS)), args.oracle, args.local)
    except (OSError, ValueError, KeyError, TypeError, BadZipFile) as error:
        result = {'status':'FAIL','errors':{'archive':str(error)}}
    print(json.dumps(result, indent=2, allow_nan=False))
    return 0 if result['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
