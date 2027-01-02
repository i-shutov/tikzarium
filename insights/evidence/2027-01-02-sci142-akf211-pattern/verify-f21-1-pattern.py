#!/usr/bin/env python3
"""Verify the exact AK-F21_1 R4 hatch edit and one Undo on original PDFs."""

import argparse
import importlib.util
import json
from pathlib import Path
import re
import sys
from zipfile import BadZipFile, ZipFile

ROOT = Path(__file__).resolve().parent
FIGURE = 'AK-F21_1'
ORACLE_SHA = '0b674b59fdb2e7f108e0b492ee503553fc389b4cdc243d60ba870abb21f460f6'
PROOF_SCHEMA = Path('evidence/results.json').as_posix()
PHASES = ('before', 'edited', 'undo')
spec = importlib.util.spec_from_file_location('pdf_geometry', ROOT.parent / '2027-01-01-sci142-fill-pattern' / 'verify-sci142-fill-pattern-pdfs.py')
geometry = importlib.util.module_from_spec(spec)
sys.dont_write_bytecode = True
spec.loader.exec_module(geometry)
geometry.CASES = {FIGURE: ('north east lines', 'north west lines', 1, 0)}
sha = geometry.sha
read_json = geometry.read_json
require = geometry.require


def read_native(archive, expected_receipt):
    report = read_json(archive.read(PROOF_SCHEMA))
    proof = read_json(archive.read('PROVENANCE.json'))
    launch = read_json(archive.read('launch.json'))
    require(report['status'] == 'PASS' and report['step'] == 'complete' and report['errors'] == [],
            'Native scenario did not finish with PASS')
    require(all(proof[field] == expected_receipt[field]
                for field in ('source_sha', 'source_archive_sha256', 'frontend_sha256', 'app_sha256')),
            'Native provenance differs from the independent expected build receipt')
    require(report['launch'] == launch
            and proof['source_sha'] == launch['sourceSha'] == report['sourceSha']
            and proof['app_sha256'] == launch['exeSha256']
            and proof['frontend_sha256'] == launch['frontendSha256']
            and launch['additionalExeHashVerified'] is True
            and proof['profile'] == launch['builtProfile'] == 'dev/custom-protocol'
            and proof['cargo_exit'] == 0,
            'Native report, launch receipt, or build provenance differ')
    webview = report['webview']
    require(re.fullmatch(r'Microsoft Windows 11\b.*', launch['os'])
            and int(launch['build']) >= 22000 and launch['session'] > 0
            and webview['url'] in ('http://tauri.localhost/', 'https://tauri.localhost/')
            and re.fullmatch(r'(?:Edg|Chrome)/[0-9.]+', webview['browser']),
            'Expected an interactive Win11 Tauri WebView2 session')
    require(read_json(archive.read('cleanup.json')) ==
            {'task_result': 0, 'port_open': False, 'task_registered': False}
            and archive.read('exit-code.txt').decode('utf-8-sig').strip() == '0',
            'Process and task cleanup did not pass')
    return report, {
        'source_sha': proof['source_sha'], 'exe_sha256': proof['app_sha256'],
        'frontend_sha256': proof['frontend_sha256'], 'source_archive_sha256': proof['source_archive_sha256'],
        'webview': webview['browser'], 'windows_build': launch['build'],
    }


def verify_native_phases(archive, report, saved, documents, manifests):
    labels = [f'{FIGURE}-{phase}' for phase in PHASES]
    require(set(report['phases']) == set(labels), 'Native report must have exactly the three phases')
    requests = [event for event in report['nativeIpc']
                if event['command'] == 'tz_render_pdf_underlay' and 'sourceDigest' in event]
    require(len(requests) == 3, 'Expected exactly three native Build replies')
    revisions, raster_hashes, engines = [], [], set()
    for ordinal, (phase, label, tex, raw_pdf, expected, ipc) in enumerate(
            zip(PHASES, labels, saved, documents, manifests, requests), 1):
        record = report['phases'][label]
        stem = f'evidence/{label}'
        require(record['buildOrdinal'] == ordinal, f'{label}: non-consecutive Build ordinal')
        engines.add(geometry.native_binding(archive, '', report, stem, label, raw_pdf, expected['source_sha256']))
        revision = str(record['revision'])
        require(re.fullmatch(r'\d+', revision)
                and re.search(rf'Актуален\s*·\s*ревизия #{revision}\b', record['freshness']),
                f'{label}: expected a fresh matching revision')
        require(ipc['status'] == 200 and ipc['ok'] is True and ipc['sourceDigest'] == sha(tex)
                and str(ipc['revision']) == revision
                and ipc['responseHasPdf'] is True and ipc['responseHasRaster'] is True
                and record['dependencyHashesVerified'] is True and ipc['dependencyHashesVerified'] is True,
                f'{label}: stale or unmatched native rendering reply')
        raster = archive.read(stem + '.png')
        require(raster[:8] == b'\x89PNG\r\n\x1a\n' and sha(raster) == record['rasterSha256'],
                f'{label}: native displayed PNG receipt mismatch')
        if phase != 'before':
            require(record['savedBeforeBuild'] is True, f'{label}: missing Save before Build')
        if phase == 'undo':
            require(type(record['undoCount']) is int and record['undoCount'] == 1, f'{label}: expected one Undo')
        revisions.append(int(revision))
        raster_hashes.append(sha(raster))
    require(revisions[0] == revisions[2] < revisions[1], 'Undo did not restore the original revision')
    require(raster_hashes[0] == raster_hashes[2] != raster_hashes[1], 'Displayed raster did not change and return')
    require(len(engines) == 1, 'Default compiler changed between phases')
    return {'revisions': dict(zip(PHASES, revisions)), 'engine': engines.pop(),
            'native_raster_sha256': dict(zip(PHASES, raster_hashes))}


def verify(path, receipt_path, local):
    pinned = (ROOT / 'local-builds.json').read_bytes().replace(b'\r\n', b'\n')
    require(sha(pinned) == ORACLE_SHA, 'Local expected source receipt changed')
    oracle = read_json(pinned)
    [case] = oracle['cases']
    require(case['id'] == FIGURE and case['statement_id'] == 'stmt-78' and case['line'] == 98,
            'Unexpected checked source owner')
    expected = [case['phases'][phase] for phase in PHASES]
    identity, checked = None, {}
    archive_sha = sha(path.read_bytes())
    with ZipFile(path) as archive:
        members = archive.namelist()
        require(len(members) == len(set(members)) and archive.testzip() is None, 'Invalid ZIP integrity')
        stems = [f'evidence/{FIGURE}-{phase}' for phase in PHASES]
        saved = [archive.read(stem + '.tex') for stem in stems]
        documents = [archive.read(stem + '.pdf') for stem in stems]
        start, end = case['source_span_utf8']
        old, new = (literal.encode() for literal in case['literal'])
        require(saved[0][start:end] == old
                and saved[0][:start] + new + saved[0][end:] == saved[1]
                and saved[0] == saved[2], 'Saved TeX differs outside one span, or Undo differs')
        require(all(sha(source) == item['source_sha256'] for source, item in zip(saved, expected)),
                'Saved TeX differs from the trusted R4 oracle')
        if local:
            require(archive_sha == oracle['archive_sha256']
                    and all(sha(source) == item['pdf_sha256'] for source, item in zip(documents, expected)),
                    'Invalid pinned local archive or XeLaTeX PDF')
            checked['engine'] = oracle['engine']
        else:
            report, identity = read_native(archive, read_json(receipt_path.read_bytes()))
            checked = verify_native_phases(archive, report, saved, documents, expected)
        vector = geometry.compare(FIGURE, documents)
        page, ops, _, uses, _ = geometry.read_page(documents[0])
        selection = uses[0][0]
        paint = geometry.actual_fill(ops, selection)
        vector['contour_path_operators'] = sum(op in geometry.PATH for _, op in ops[selection+1:paint])
    return {'status': 'PASS', 'scope': 'LOCAL_XELATEX_ONLY' if local else 'NATIVE_WIN11_WEBVIEW2',
            'figure': FIGURE, 'statement_id': case['statement_id'], 'source_span_utf8': [start, end],
            'source_sha256': {phase:item['source_sha256'] for phase, item in zip(PHASES, expected)},
            'original_archive_sha256': archive_sha, 'native_receipt': identity, **checked, **vector}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof', type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--receipt', type=Path, help='independently retained PROVENANCE.json from the exact native build')
    mode.add_argument('--local-smoke', action='store_true', help='use pinned local build artifacts')
    args = parser.parse_args()
    try:
        result = verify(args.proof, args.receipt, args.local_smoke)
    except (OSError, KeyError, RuntimeError, TypeError, BadZipFile, ValueError) as error:
        result = {'status': 'FAIL', 'error': str(error)}
    print(json.dumps(result, indent=2, allow_nan=False))
    return 0 if result['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
