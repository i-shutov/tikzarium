#!/usr/bin/env python3
"""Replay the exact Win11 WebView2 vector-node acceptance for canonical SV-035 and SV-036."""

import argparse
import importlib.util
import json
import ntpath
from pathlib import Path
from zipfile import ZipFile

vector_spec = importlib.util.spec_from_file_location('vector_geometry', Path(__file__).with_name('verify-vector-nodes-pdf.py'))
vectors = importlib.util.module_from_spec(vector_spec)
vector_spec.loader.exec_module(vectors)


MANIFEST_SHA = '9eea16d5d49b89d3b0cfd2aa5530119e09eff248f096d77d702dc818de751789'
SOURCE_SHA = 'dd6303e91606b5a07f76136edaf06750162b9f67'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def trusted(press, label):
    require(press['trusted'] is True and press['pointerType'] == 'mouse'
            and press['button'] == 0 and press['owned'] is True
            and 0 <= press['x'] < 1440 and 0 <= press['y'] < 900,
            f'{label} did not receive a genuine WebView2 pointer')


def verify_open(report, environment, key, source, helper):
    receipt = report['opens'][key]
    ticket = report['pickerTraces'][key]
    opened = receipt['nativeOpen']
    expected_project = helper.windows_path(ntpath.join('projects', key, key + '.tex'), environment['run'])
    require(receipt['method'] == 'staged-picker-path-only' and receipt['pickerCommand'] == 'plugin:dialog|open'
            and receipt['injectedPickerResults'] == receipt['observedNativeOpens'] == 1
            and receipt['studioPid'] == environment['pid'] and receipt['error'] is None, 'Expected one real Rust Open')
    require(ticket == {'expectedPath': receipt['stagedPath'], 'picked': 1, 'opened': 1, 'receipt': opened, 'error': None},
            'Native picker trace differs from Open')
    require(opened['command'] == 'tz_open_document' and opened['responseStatus'] == 200 and opened['responseKind'] == 'ok'
            and opened['requestedDocId'] == opened['responseDocId'] and opened['filename'] == key + '.tex'
            and opened['sourceSha256'] == helper.digest(source) and opened['lineEnding'] == 'LF',
            'Rust Open did not read the untouched canonical LF source')
    require(all(helper.windows_path(path) == expected_project for path in
                (receipt['stagedPath'], opened['requestedPath'], opened['responsePath'])), 'Wrong project path for Open')


def verify_macro_navigation(archive, report, item, source, helper):
    calls = [
        ('stmt-6', 55, '(7,-4)', r'Вызов \myarrow (7,-4) · исходник'),
        ('stmt-7', 56, '(0,-7)', r'Вызов \myarrow (0,-7) · исходник'),
    ]
    text = source.decode('utf-8')
    lines = text.split('\n')
    physical_line = 49
    start = len(('\n'.join(lines[:physical_line - 1]) + '\n').encode('utf-16-le')) // 2
    require(lines[physical_line - 1] == r'\def\myarrow(#1){' and
            item['definitionLine'] == physical_line and item['macro'] == r'\myarrow',
            'The native target is not the physical macro definition')
    navigation = report['macroNavigation']
    require(len(navigation) == 2 and report['cylinderEdit'] is None, 'Expected both distinct source-only macro calls')
    for measured, (statement_id, line, argument, title) in zip(navigation, calls):
        require((measured['statementId'], measured['sourceLine'], measured['argument'], measured['title']) ==
                (statement_id, line, argument, title) and lines[line - 1] == f'\\myarrow {argument};',
                'The selected Code row is not the exact canonical call')
        require(measured['definitionLabel'] == r'Определение \myarrow · стр. 49'
                and measured['expandedSketch'] is False
                and measured['sourceSha256'] == helper.digest(source),
                'Opaque macro selection expanded geometry or changed source bytes')
        trusted(measured['rowPress'], f'Call row {line}')
        trusted(measured['definitionPress'], f'Definition jump for {line}')
        require(measured['jump'] == {'line': physical_line, 'focus': True, 'selectionStart': start,
                                     'source': lines[physical_line - 1]},
                'The focused editor cursor did not land on the physical macro definition')
        for label in ('call-', 'definition-from-'):
            helper.png_dimensions(archive.read(f'evidence/SV-035-{label}{line}-screen.png'))
    return navigation


def verify_cylinder_edit(archive, report, helper):
    edit = report['cylinderEdit']
    require(report['macroNavigation'] == [] and report['phases']['SV-036-edited']['selection'] == edit,
            'Cylinder Inspector provenance mismatch')
    expected = {'route': 'figure-explorer-code → inspector-clean-primitive-card', 'statementId': 'stmt-0',
                'sourceLine': 43, 'field': 'Ширина узла', 'before': '3cm', 'after': '4cm'}
    require({key: value for key, value in edit.items() if key != 'rowPress'} == expected, 'Wrong literal cylinder width edit')
    trusted(edit['rowPress'], 'Cylinder Code row')
    for phase in ('before', 'edited'):
        helper.png_dimensions(archive.read(f'evidence/SV-036-inspector-{phase}-screen.png'))
    require(report['phases']['SV-036-undo']['undoCount'] == 1, 'Expected one independent cylinder Undo')
    return edit


def verify_case(proof, expected_candidate, corpus, key, helper):
    source = (corpus / key / 'figure.tex').read_bytes()
    require(source.endswith(b'\n') and b'\r' not in source, 'Expected original canonical source byte format')
    with ZipFile(proof) as archive:
        members = helper.checked_zip(archive)
        report = helper.read_json(archive.read('evidence/results.json'))
        require(report['status'] == 'PASS' and report['step'] == 'complete' and report['errors'] == [],
                'No complete native PASS ' + str(report.get('failure')))
        raw = archive.read('evidence/fixture-manifest.json')
        manifest = helper.read_json(raw)
        require(helper.digest(raw) == report['fixtureManifestSha256'] == MANIFEST_SHA
                and manifest['schema'] == 'SCI142_NATIVE_VECTOR_NODES_CORPUS_1'
                and manifest['sourceKind'] == 'canonical_r4' and report['selectedCase'] == key
                and report['openMethod'] == 'staged-picker-path-only'
                and set(report['opens']) == set(report['pickerTraces']) == {key}
                and report['pickerTrace'] is None,
                'Wrong fixture manifest, selected case or native Open scope')
        item, = report['fixtures']
        reference, = (entry for entry in manifest['figures'] if entry['key'] == key)
        require(item == reference and item['sha256'] == helper.digest(source), 'Native fixture is not exact canonical R4')
        env = helper.check_provenance(archive, report, expected_candidate)
        verify_open(report, env, key, source, helper)
        output_project = f'projects/{key}/{key}.tex'
        require({name for name in members if name.startswith('projects/')} == {output_project}
                and archive.read(output_project) == source, 'Recovered/native source is not exact canonical bytes')

        if key == 'SV-035':
            authored_bytes = {'canonical': source}
            ui_receipts = verify_macro_navigation(archive, report, item, source, helper)
        else:
            old = b'minimum height=4cm,minimum width=3cm,'
            new = b'minimum height=4cm,minimum width=4cm,'
            require(source.count(old) == 1, 'The width of cylinder A is ambiguous')
            edited = source.replace(old, new, 1)
            require(helper.digest(edited) == item['editedSha256'], 'Expected exact literal width edit')
            authored_bytes = {'before': source, 'edited': edited, 'undo': source}
            ui_receipts = verify_cylinder_edit(archive, report, helper)
        phase_ids = [f'{key}-{phase}' for phase in authored_bytes]
        require(set(report['phases']) == set(phase_ids) and len(phase_ids) == item['buildCount']
                and report['buildRetryPolicy'] == 'exact-native-tex-failures-v1' and report['buildRetries'] == [],
                'Unexpected phase, retry policy or hidden build retry')
        requests = helper.build_ipc_by_phase(report, phase_ids)
        builds = {}
        pdfs = {}
        for ordinal, ((phase, expected), identifier, (ipc, retries)) in enumerate(
                zip(authored_bytes.items(), phase_ids, requests), 1):
            p = report['phases'][identifier]
            require(p['buildOrdinal'] == ordinal and retries == [], 'Build did not come from the expected saved revision')
            builds[phase] = helper.verify_build(archive, phase, p, expected, ipc, env, item)
            pdfs[phase] = archive.read(f'evidence/{identifier}.pdf')
        require(len({p['recorder']['job_directory'] for p in builds.values()}) == len(phase_ids), 'Reused compiler job')
        revisions = [build['revision'] for build in builds.values()]
        require(revisions == ([1] if key == 'SV-035' else [1, 2, 1]), 'Native revision sequence mismatch')
        if key == 'SV-035':
            geometry = vectors.arrow_pdf(pdfs['canonical'])
        else:
            geometry = vectors.check_cylinder_phases(pdfs)
            native_undo = [archive.read(f'evidence/{key}-{phase}.png') for phase in ('before', 'edited', 'undo')]
            require(native_undo[0] == native_undo[2] != native_undo[1], 'Native preview PNG did not change and recover')
        return {'status': 'PASS', 'archive_sha256': helper.digest(proof.read_bytes()),
                'platform': {key: env[key] for key in ('os', 'build', 'webview')}, 'revisions': revisions,
                'native_ui': ui_receipts, 'builds': builds, 'pdf_geometry': geometry}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('sv035_proof', type=Path)
    parser.add_argument('sv036_proof', type=Path)
    parser.add_argument('receipt', type=Path)
    parser.add_argument('corpus', type=Path, help='SCI142 fixtures/SR directory')
    parser.add_argument('axis_helper', type=Path)
    args = parser.parse_args()
    spec = importlib.util.spec_from_file_location('axis_evidence', args.axis_helper)
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    receipt = helper.checked_receipt(args.receipt.read_bytes())
    require(receipt['source_sha'] == SOURCE_SHA, 'Independent receipt does not identify dd6303e')
    report = {'status': 'PASS', 'scope': 'NATIVE_WIN11_WEBVIEW2_SC_GEO_010_SV035_SV036', 'build': receipt,
              'cases': {'SV-035': verify_case(args.sv035_proof, receipt, args.corpus, 'SV-035', helper),
                        'SV-036': verify_case(args.sv036_proof, receipt, args.corpus, 'SV-036', helper)}}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
