#!/usr/bin/env python3
"""Verify native SCI142 local brace evidence against the pinned harness fixtures."""

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import struct
from zipfile import BadZipFile, ZipFile


HARNESS = 'Win11-native-SCI142-brace-harness.zip'
HARNESS_SHA256 = '0864a0c40efea2cf7fe130d4a114304f73602d5c6b458696496780d63820ae03'
IDS = ['AK-F14_11', 'AK-F15_2', 'AK-F15_7', 'AK-F17_2']
PHASES = ('before', 'edited', 'undo')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_json(archive, name):
    return json.loads(archive.read(name).decode('utf-8-sig'))


def clean_archive(archive):
    names = archive.namelist()
    for name in names:
        relative = PurePosixPath(name)
        require(not relative.is_absolute() and '\\' not in name and ':' not in name and '..' not in relative.parts,
                f'Unsafe archive name: {name}')
    require(len(names) == len(set(names)), 'Duplicate archive entry')
    require(archive.testzip() is None, 'Archive CRC failure')
    return names


def fixture_oracles(path):
    require(sha(path.read_bytes()) == HARNESS_SHA256, 'Unexpected harness ZIP checksum')
    with ZipFile(path) as archive:
        clean_archive(archive)
        manifest = read_json(archive, 'fixtures.json')
        require(manifest['schema'] == 'tikzarium.sci142.local-brace.v1', 'Unexpected fixture schema')
        require([item['id'] for item in manifest['fixtures']] == IDS, 'Harness fixture order differs')
        oracles = {}
        for item in manifest['fixtures']:
            inputs = (item['path'], item['editedPath'], item['undoPath'])
            sources = dict(zip(PHASES, (archive.read(name) for name in inputs)))
            hashes = (item['originalSha256'], item['editedSha256'], item['undoSha256'])
            require(tuple(map(sha, sources.values())) == hashes, f"Fixture checksum mismatch: {item['id']}")
            require(sources['before'] == sources['undo'], f"Fixture undo mismatch: {item['id']}")
            before = sources['before'].decode('utf-8').encode('utf-16-le')
            start, end = 2 * item['utf16Start'], 2 * item['utf16End']
            require(before[start:end].decode('utf-16-le') == item['initialValue'], f"Fixture span mismatch: {item['id']}")
            changed = before[:start] + item['finalValue'].encode('utf-16-le') + before[end:]
            require(changed.decode('utf-16-le').encode('utf-8') == sources['edited'], f"Fixture edit mismatch: {item['id']}")
            require(len(item['siblings']) == (2 if item['id'] == 'AK-F15_7' else 0),
                    f"Unexpected same-line sibling count: {item['id']}")
            for state, source in sources.items():
                verify_siblings(source, item, state)
            oracles[item['id']] = (item, sources)
        return manifest, oracles


def read_expected_receipt(path, profile):
    receipt = json.loads(path.read_text(encoding='utf-8-sig'))
    expected = {}
    for key, length in (('source_sha', 40), ('source_archive_sha256', 64), ('frontend_sha256', 64), ('app_sha256', 64)):
        value = receipt.get(key)
        require(isinstance(value, str) and re.fullmatch(rf'[0-9a-f]{{{length}}}', value), f'Independent receipt invalid: {key}')
        expected[key] = value
    require(receipt.get('profile') == profile and type(receipt.get('cargo_exit')) is int and receipt['cargo_exit'] == 0,
            'Independent receipt does not identify a successful required build profile')
    return {**expected, 'profile': profile, 'cargo_exit': 0}


def verify_launch(archive, run, report, expected, exe):
    receipt = read_json(archive, run + 'PROVENANCE.json')
    for key, value in expected.items():
        require(receipt.get(key) == value, f'Build receipt mismatch: {key}')
    launch = read_json(archive, run + 'launch.json')
    require(report.get('launch') == launch, 'Results and standalone launch receipts differ')
    for launch_key, receipt_key in (
        ('sourceSha', 'source_sha'), ('exeSha256', 'app_sha256'),
        ('sourceArchiveSha256', 'source_archive_sha256'), ('frontendSha256', 'frontend_sha256'), ('builtProfile', 'profile'),
    ):
        require(launch.get(launch_key) == expected[receipt_key], f'Launch mismatch: {launch_key}')
    require(report.get('sourceSha') == expected['source_sha'], 'Result source SHA mismatch')
    require(launch.get('additionalExeHashVerified') is True, 'Launch did not verify the pinned binary hash')
    require(int(launch['build']) >= 22000 and 'Windows 11' in launch['os'] and int(launch['session']) > 0
            and int(launch['launchPid']) > 0 and re.fullmatch(r'127\.0\.0\.1:\d+', launch['cdp']),
            'Launch is not the expected Win11 interactive desktop')
    if exe:
        with exe.open('rb') as binary:
            require(hashlib.file_digest(binary, 'sha256').hexdigest() == expected['app_sha256'], 'Supplied EXE checksum mismatch')
    webview = report['webview']
    require(bool(webview.get('browser')) and re.match(r'^https?://tauri\.localhost/', webview.get('url', '')),
            'A native WebView was not identified')


def verify_siblings(source, item, state):
    tokens = source.decode('utf-8').encode('utf-16-le')
    change = len(item['finalValue']) - len(item['initialValue'])
    for sibling in item['siblings']:
        start, end = sibling['utf16Start'], sibling['utf16End']
        require(end <= item['commandUtf16Start'] or start >= item['commandUtf16End'],
                f'{state}: sibling overlaps the selected brace command')
        shift = change if state == 'edited' and start >= item['utf16End'] else 0
        raw = tokens[2 * (start + shift):2 * (end + shift)].decode('utf-16-le')
        require(raw == sibling['command'], f'{state}: a neighboring draw statement changed')


def verify_case(archive, evidence, phases, item, sources, index):
    identity = item['id']
    rasters, revisions = {}, []
    for ordinal, state in enumerate(PHASES, start=index * 3 + 1):
        phase = identity + '-' + state
        record = phases[phase]
        require(isinstance(record, dict), f'{state}: missing phase record')
        source, raster, pdf = (archive.read(f'{evidence}{phase}.{ext}') for ext in ('tex', 'png', 'pdf'))
        require(source == sources[state], f'{state}: saved source bytes differ')
        verify_siblings(source, item, state)
        for key, content in (('sourceSha256', source), ('rasterSha256', raster), ('pdfSha256', pdf)):
            require(sha(content) == record.get(key), f'{state}: {key} mismatch')
        require(type(record.get('buildOrdinal')) is int and record['buildOrdinal'] == ordinal, f'{state}: build ordinal')
        revision = str(record['revision'])
        freshness = record.get('freshness', '')
        visible = re.search(r'Актуален\s*·\s*ревизия #(\d+)', freshness)
        require(visible and visible[1] == revision and 'XeLaTeX' in freshness,
                f'{state}: no fresh PDF for revision {revision}')
        revisions.append(int(revision))
        require(raster[:16] == b'\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR' and len(raster) >= 33,
                f'{state}: PNG header')
        size = list(struct.unpack('>II', raster[16:24]))
        require(min(size) > 1 and size == record.get('dimensions'), f'{state}: PNG dimensions')
        require(pdf.startswith(b'%PDF-') and b'%%EOF' in pdf[-1024:], f'{state}: PDF header or EOF')
        info = archive.read(f'{evidence}{phase}-pdfinfo.txt').decode('utf-8-sig')
        require(re.search(r'^Pages:[ \t]+1[ \t]*\r?$', info, re.MULTILINE), f'{state}: one-page PDF was not reported')
        rasters[state] = raster

    require(revisions[0] != revisions[1] and revisions[2] == revisions[0], 'Save/Undo source revision mismatch')
    edit, undo = (phases[identity + '-' + phase] for phase in ('edited', 'undo'))
    selection = {'route': 'figure-explorer-code \u2192 inspector-clean-primitive-card', 'line': item['line'],
                 'property': item['field'], 'before': item['initialValue'], 'after': item['finalValue'],
                 'statementId': item['statementId'], 'sameLineSiblingCount': len(item['siblings'])}
    for key, value in selection.items():
        require(edit.get('selection', {}).get(key) == value, f'Inspector selection mismatch: {key}')
    require(edit.get('savedBeforeBuild') is True and undo.get('savedBeforeBuild') is True, 'Save evidence missing')
    require(type(undo.get('undoCount')) is int and undo['undoCount'] == 1, 'Expected one Undo')
    require(rasters['before'] != rasters['edited'] and edit['rasterDelta']['changedPixels'] > 0, 'No visible edit')
    require(rasters['before'] == rasters['undo'] and undo['rasterDelta']['changedPixels'] == 0, 'Undo raster mismatch')


def verify(native, harness, receipt, exe, chosen=None):
    manifest, oracles = fixture_oracles(harness)
    expected = read_expected_receipt(receipt, manifest['requiredProfile'])
    selected = [chosen] if chosen else IDS
    findings = {'status': 'FAIL', 'scope': chosen or 'all-four', 'sourceSha': expected['source_sha'], 'completeCases': [], 'caseErrors': {}, 'errors': []}
    with ZipFile(native) as archive:
        names = clean_archive(archive)
        reports = [name for name in names if re.search(r'(?:^|/)evidence/results\.json$', name)]
        require(len(reports) == 1, 'Expected one evidence/results.json')
        result_name = reports[0]
        base = result_name.removesuffix('evidence/results.json')
        evidence = base + 'evidence/'
        report = read_json(archive, result_name)
        findings['nativeStatus'] = report.get('status')
        findings['nativeStep'] = report.get('step')
        try:
            verify_launch(archive, base, report, expected, exe)
        except (ValueError, KeyError, TypeError) as error:
            findings['errors'].append(f'Provenance: {error}')
            return findings
        cases = report['fixtures']
        case_ids = [case['key'] for case in cases]
        require(len(case_ids) == len(set(case_ids)) and set(case_ids) <= set(IDS), 'Invalid reported fixture list')
        phases = report['phases']
        for index, case in enumerate(cases):
            identity = case['key']
            item, sources = oracles[identity]
            try:
                require(case['sha256'] == item['originalSha256'] and case['path'] == item['path']
                        and case['line'] == item['line'] and case['projectDependencies'] == [], 'Fixture declaration mismatch')
                verify_case(archive, evidence, phases, item, sources, index)
                findings['completeCases'].append(identity)
            except (ValueError, KeyError, TypeError) as error:
                findings['caseErrors'][identity] = str(error)
        try:
            cleanup = read_json(archive, base + 'cleanup.json')
            launcher_cleanup = all(cleanup.get(key) is True for key in ('appLaunched', 'appExited', 'environmentRestored'))
            collector_cleanup = (set(cleanup) == {'task_result', 'port_open', 'task_registered'} and
                                 type(cleanup['task_result']) is int and cleanup['task_result'] == 0 and
                                 cleanup['port_open'] is False and cleanup['task_registered'] is False)
            require(launcher_cleanup or collector_cleanup, 'Cleanup incomplete')
            require(archive.read(base + 'exit-code.txt').decode('utf-8-sig').strip() == '0', 'Launcher exit code is not zero')
            require(report.get('status') == 'PASS' and report.get('step') == 'complete' and report.get('errors') == [],
                    'Native results did not reach a clean PASS')
            expected_phases = {case + '-' + phase for case in selected for phase in PHASES}
            require(case_ids == selected and set(phases) == expected_phases and findings['completeCases'] == selected,
                    f'Expected {len(selected)} complete cases and {len(expected_phases)} phases')
        except (ValueError, KeyError, TypeError) as error:
            findings['errors'].append(str(error))
        if not findings['errors'] and not findings['caseErrors']:
            findings['status'] = 'PASS'
            findings['builds'] = len(phases)
    return findings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('native_zip', type=Path)
    parser.add_argument('--harness', type=Path, default=Path(__file__).with_name(HARNESS))
    parser.add_argument('--receipt', type=Path, required=True, help='Independent receipt for the exact native build')
    parser.add_argument('--exe', type=Path, help='Optionally hash the exact executable as well as checking launch and receipt')
    parser.add_argument('--case', choices=IDS, help='Verify an intentionally isolated proof for one figure')
    args = parser.parse_args()
    try:
        result = verify(args.native_zip, args.harness, args.receipt, args.exe, args.case)
    except (ValueError, OSError, KeyError, TypeError, AttributeError, BadZipFile) as error:
        result = {'status': 'FAIL', 'completeCases': [], 'errors': [str(error)]}
    print(json.dumps({key: value for key, value in result.items() if value or key == 'completeCases'}, ensure_ascii=True))
    return 0 if result['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
