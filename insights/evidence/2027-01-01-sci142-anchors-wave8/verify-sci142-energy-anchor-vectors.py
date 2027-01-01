#!/usr/bin/env python3
"""Check SCI142 anchor motion against the unchanged PDF geometry and native Save evidence."""

import argparse
from collections import Counter
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import BadZipFile, ZipFile

import pymupdf as pdf

ROOT = Path(__file__).resolve().parent
ORACLE_SHA = 'c77f734aac838ac034d932d8f61ddf73114eb0823d40eb8866cc2f42838af1ed'
CASES = ('AK-F12_2', 'AK-F12_3', 'AK-F12_4', 'AK-F15_5', 'AK-F15_6', 'AK-F17_1')
PHASES = ('before', 'edited', 'undo')
STYLES = ('type', 'level', 'width', 'color', 'fill', 'dashes', 'lineCap', 'lineJoin',
          'closePath', 'stroke_opacity', 'fill_opacity', 'even_odd', 'scissor')
TOLERANCE_BP = .015


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read_json(raw):
    return json.loads(raw.decode('utf-8-sig'))


def shifted(point, offset):
    return tuple(value + shift for value, shift in zip(point, offset))


def normalize(value, offset):
    if isinstance(value, pdf.Point):
        return shifted(value, offset)
    if isinstance(value, pdf.Rect):
        return shifted(value.tl, offset) + shifted(value.br, offset)
    if isinstance(value, (pdf.Quad, list, tuple)):
        return tuple(normalize(part, offset) for part in value)
    return value


def near(a, b):
    if isinstance(a, tuple) and isinstance(b, tuple):
        return len(a) == len(b) and all(near(x, y) for x, y in zip(a, b))
    return abs(a-b) <= TOLERANCE_BP if isinstance(a, float) and isinstance(b, float) else a == b


def geometry(raw, offset=(0, 0)):
    require(raw.startswith(b'%PDF-') and b'%%EOF' in raw[-1024:], 'Artifact is not a complete PDF')
    with pdf.open(stream=raw, filetype='pdf') as document:
        require(len(document) == 1, 'Expected one page')
        page = document[0]
        paths = page.get_drawings(extended=True)
        origin = next((point for path in paths for item in path.get('items', ()) for point in item[1:]
                       if isinstance(point, pdf.Point)), None)
        require(origin is not None, 'No vector origin available')
        vectors = tuple((tuple(normalize(path.get(key), offset) for key in STYLES),
                         normalize(path.get('items', ()), offset)) for path in paths)
        glyphs = [(span['font'], round(span['size'], 4), char['c'], shifted(char['origin'], offset))
                  for block in page.get_text('rawdict')['blocks'] if block['type'] == 0
                  for line in block['lines'] for span in line['spans'] for char in span['chars'] if char['c'].strip()]
        return {'frame': tuple(page.rect), 'origin': tuple(origin), 'vectors': vectors, 'glyphs': glyphs,
                'raster': sha(page.get_pixmap(dpi=144).samples)}


def moved_pairs(before, edited):
    require(Counter(g[:3] for g in before) == Counter(g[:3] for g in edited), 'Glyph content or font changed')
    if [g[:3] for g in before] == [g[:3] for g in edited]:
        return [(a, b) for a, b in zip(before, edited) if not near(a[3], b[3])]
    unmatched, moved = list(edited), []
    for glyph in before:
        match = next((i for i, other in enumerate(unmatched)
                      if glyph[:3] == other[:3] and near(glyph[3], other[3])), None)
        if match is None:
            moved.append(glyph)
        else:
            unmatched.pop(match)
    return list(zip(sorted(moved), sorted(unmatched)))


def compare(streams, oracle):
    before, edited, undo = map(geometry, streams)
    require(before == undo, 'Undo changed vector order, text, frame or rendered pixels')
    require(before['raster'] != edited['raster'], 'No visible edit')
    offset = tuple(a-b for a, b in zip(before['origin'], edited['origin']))
    if offset != (0, 0):
        edited = geometry(streams[1], offset)
    require(near(before['vectors'], edited['vectors']), 'Non-label vector changed after page-origin normalization')
    pairs = moved_pairs(before['glyphs'], edited['glyphs'])
    require(len(pairs) == oracle['glyphs_shifted'] and
            Counter(g[2] for g, _ in pairs) == Counter(oracle['changed_glyphs']), 'Unexpected moved label')
    expected = oracle['glyph_delta_y_bp']
    moves = [tuple(b-a for a, b in zip(left[3], right[3])) for left, right in pairs if left[:3] == right[:3]]
    require(len(moves) == len(pairs) and all(abs(x) <= TOLERANCE_BP and abs(y-expected) <= TOLERANCE_BP
                                             for x, y in moves), 'Label placement differs from local oracle')
    return {
        'glyphs': oracle['changed_glyphs'], 'glyphs_shifted': len(pairs),
        'delta_y_bp': round(moves[0][1], 5), 'normalization_shift_bp': [round(p, 5) for p in offset],
        'page_height_bp': [round(e['frame'][3], 3) for e in (before, edited, undo)],
        'unchanged_vectors': len(before['vectors']), 'unchanged_other_glyphs': len(before['glyphs']) - len(pairs),
        'undo_exact_geometry_text_raster': True, 'pdf_sha256': dict(zip(PHASES, map(sha, streams))),
    }


def native_check(report, prefix, archive, key, phase, raw_pdf, expected):
    identity = f'{key}-{phase}'
    state = report['phases'][identity]
    revision = str(state['revision'])
    version = state['engineLabel']
    require(sha(raw_pdf) == state['pdfSha256'] and state['sourceSha256'] == expected,
            f'{identity}: PDF or source digest differs from its receipt')
    require('XeLaTeX' in version and 'XeLaTeX' in state['freshness'] and
            re.search(rf'Актуален\s*·\s*ревизия #{revision}\b', state['freshness']),
            f'{identity}: missing fresh XeLaTeX receipt')
    if phase == 'undo':
        require(type(state['undoCount']) is int and state['undoCount'] == 1, 'Expected one Undo transaction')
    fls = archive.read(f'{prefix}evidence/{identity}.fls')
    require(sha(fls) == state['recorder']['sha256'] and re.search(
            rb'^INPUT [^\r\n]*[\\/]xelatex\.fmt\r?$', fls, re.MULTILINE | re.IGNORECASE),
            f'{identity}: missing original XeLaTeX recorder')
    return version


def archive_runs(path):
    with ZipFile(path) as outer:
        nested = [name for name in outer.namelist() if re.fullmatch(r'proofs/run-[0-9]+\.zip', name)]
        if not nested:
            yield outer, path.name
        else:
            for name in nested:
                with ZipFile(BytesIO(outer.read(name))) as child:
                    yield child, f'{path.name}:{name}'


def verify(paths, cases, oracle_path, local):
    raw = oracle_path.read_bytes().replace(b'\r\n', b'\n')
    require(sha(raw) == ORACLE_SHA, 'Unexpected local geometry oracle SHA-256')
    values = {item['id']:item for item in read_json(raw)['cases']}
    require(tuple(values) == CASES, 'Unexpected oracle IDs')
    result = {'status':'FAIL','scope':'LOCAL_SMOKE' if local else 'NATIVE_PDF_GEOMETRY',
              'oracle_sha256':ORACLE_SHA,'archive_sha256':{},'cases':{},'errors':{}}
    builds = set()
    for path in paths:
        result['archive_sha256'][path.name] = sha(path.read_bytes())
        for archive, label in archive_runs(path):
            names = archive.namelist()
            require(len(names) == len(set(names)) and archive.testzip() is None, f'{label}: repeated ZIP names or CRC failure')
            prefix, report, identity = '', None, {}
            if not local:
                reports = [name for name in names if re.fullmatch(r'(?:.*/)?evidence/results\.json', name)]
                require(len(reports) == 1, f'{label}: expected exactly one original results.json')
                prefix = reports[0].removesuffix('evidence/results.json')
                report = read_json(archive.read(reports[0]))
                launch = read_json(archive.read(prefix + 'launch.json'))
                provenance = read_json(archive.read(prefix + 'PROVENANCE.json'))
                require(report['launch'] == launch and provenance['source_sha'] == launch['sourceSha'] == report['sourceSha']
                        and provenance['app_sha256'] == launch['exeSha256'] and int(launch['build']) >= 22000,
                        f'{label}: launch does not match native provenance')
                identity = {'source_sha':launch['sourceSha'], 'exe_sha256':launch['exeSha256']}
                builds.add(tuple(identity.values()))
            for case in cases:
                stems = [f'{prefix}evidence/{case}-{phase}' for phase in PHASES]
                if not any(stem + '.pdf' in names for stem in stems):
                    continue
                require(case not in result['cases'] and case not in result['errors'], f'{case}: duplicate proof')
                try:
                    streams, engines = [], set()
                    for stem, phase in zip(stems, PHASES):
                        expected = values[case]['phases'][phase]['source_sha256']
                        require(sha(archive.read(stem + '.tex')) == expected, f'{case}-{phase}: unexpected saved source')
                        payload = archive.read(stem + '.pdf')
                        if report is not None:
                            engines.add(native_check(report, prefix, archive, case, phase, payload, expected))
                        streams.append(payload)
                    require(len(engines) <= 1, f'{case}: XeLaTeX engine changed between phases')
                    result['cases'][case] = {**compare(streams, values[case]), **identity,
                                             'engine':next(iter(engines),'local XeLaTeX'), 'archive':label}
                except (ValueError, KeyError, TypeError, RuntimeError) as error:
                    result['errors'][case] = str(error)
    require(len(builds) <= 1, 'Different native source/exe pairs used')
    for case in cases:
        if case not in result['cases'] and case not in result['errors']:
            result['errors'][case] = 'No original PDF evidence found'
    if not result['errors']:
        result['status'] = 'PASS'
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof', type=Path, nargs='+')
    parser.add_argument('--case', action='append', choices=CASES)
    parser.add_argument('--oracle', type=Path, default=ROOT/'local-preflight-results.json')
    parser.add_argument('--local-smoke', action='store_true', help='Geometry only, from separate local XeLaTeX builds')
    args = parser.parse_args()
    try:
        result = verify(args.proof, list(dict.fromkeys(args.case or CASES)), args.oracle, args.local_smoke)
    except (OSError, ValueError, KeyError, TypeError, BadZipFile) as error:
        result = {'status':'FAIL','errors':{'archive':str(error)}}
    print(json.dumps(result, indent=2, allow_nan=False))
    return 0 if result['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
