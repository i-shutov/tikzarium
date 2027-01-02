#!/usr/bin/env python3
"""Verify the exact native SV-012 chain origin edit, PDF geometry and Undo."""

import argparse
import importlib.util
import json
import math
import ntpath
from pathlib import Path
import zipfile


HERE = Path(__file__).resolve().parent
KEY = 'SV-012'
MANIFEST_SHA = 'd697e5ff8f089b532af1b923585bcab9b53df612ee88f323721029ffe1ee2d7b'
KEY_STATES = ('before', 'edited', 'undo')


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_open(report, environment, manifest, helper):
    receipt = report['opens'][KEY]
    ticket = report['pickerTraces'][KEY]
    opened = receipt['nativeOpen']
    expected_project = helper.windows_path(ntpath.join('projects', KEY, KEY + '.tex'), environment['run'])
    require(receipt['method'] == 'staged-picker-path-only' and receipt['pickerCommand'] == 'plugin:dialog|open'
            and receipt['injectedPickerResults'] == receipt['observedNativeOpens'] == 1
            and receipt['studioPid'] == environment['pid'] and receipt['error'] is None, 'Expected one real Rust Open')
    require(ticket == {'expectedPath': receipt['stagedPath'], 'picked': 1, 'opened': 1, 'receipt': opened, 'error': None},
            'Native picker trace differs from Open')
    require(opened['command'] == 'tz_open_document' and opened['responseStatus'] == 200 and opened['responseKind'] == 'ok'
            and opened['requestedDocId'] == opened['responseDocId'] and opened['filename'] == KEY + '.tex'
            and opened['sourceSha256'] == manifest['sha256'] and opened['lineEnding'] == 'LF',
            'Rust Open did not read the untouched canonical LF source')
    require(all(helper.windows_path(path) == expected_project for path in
                (receipt['stagedPath'], opened['requestedPath'], opened['responsePath'])), 'Wrong project path for Open')


def verify_edit(report, manifest, archive, helper):
    edit = report['originEdit']
    require(edit == report['phases'][KEY + '-edited']['selection'], 'Inspector selection evidence differs')
    expected = {
        'statementId': manifest['statementId'], 'sourceLine': manifest['sourceLine'], 'anchorLine': manifest['anchorLine'],
        'target': manifest['target'], 'before': manifest['old'], 'after': manifest['new'],
        'markerRadius': manifest['markerRadius'], 'roundedCorners': manifest['roundedCorners'],
        'labels': [f'Сегмент {i} (++)' for i in range(1, 13)] + ['Начало цепочки'], 'chosenOption': '12',
    }
    require({key: value for key, value in edit.items() if key not in ('applyPress', 'selection')} == expected,
            'Unexpected checked chain origin edit')
    press = edit['applyPress']
    require(press['trusted'] is True and press['pointerType'] == 'mouse' and press['button'] == 0
            and 0 <= press['x'] < 1440 and 0 <= press['y'] < 900, 'No genuine Apply press on the visible Inspector')
    selection = edit['selection']
    require(selection['sourceLine'] == 49 and selection['sourceLineLabel'] == 'Стр. 49', 'Wrong selected source line')
    if selection['route'] == 'sketch-chain-stroke':
        pointer = selection['press']
        target = selection['candidate']
        require(pointer['trusted'] is True and pointer['hitStroke'] is True and pointer['button'] == 0
                and pointer['pointerType'] == 'mouse' and (pointer['x'], pointer['y']) == (target['x'], target['y'])
                and target['statementId'] == 'stmt-2' and target['d'].startswith('M '), 'Wrong visible chain hit')
    else:
        require(selection['route'] == 'figure-explorer-code'
                and selection['row'].endswith('[data-testid="figure-cst-row-stmt-2"][data-source-line="49"]'),
                'Wrong Figure Explorer code route')
    for state in ('before', 'draft', 'edited'):
        helper.png_dimensions(archive.read(f'evidence/{KEY}-inspector-{state}-screen.png'))
    require(report['phases'][KEY+'-undo']['undoCount'] == 1, 'The edit requires more than one Undo')
    return edit


def verify_native(args, geometry, helper):
    canonical = args.canonical.read_bytes()
    offsets, vertices, z0, edited = geometry.parse_source(canonical)
    with zipfile.ZipFile(args.proof) as archive:
        members = helper.checked_zip(archive)
        report = helper.read_json(archive.read('evidence/results.json'))
        require(report['status'] == 'PASS' and report['step'] == 'complete' and report['errors'] == [],
                'No complete native PASS ' + str(report.get('failure')))
        manifest_raw = archive.read('evidence/fixture-manifest.json')
        manifest = helper.read_json(manifest_raw)
        require(manifest['schema'] == 'SCI142_NATIVE_SV012_CHAIN_ORIGIN_1'
                and report['fixtureManifestSha256'] == helper.digest(manifest_raw) == MANIFEST_SHA
                and report['fixtures'] == manifest['figures'], 'Native fixture manifest mismatch')
        item, = manifest['figures']
        require(item['key'] == KEY and item['sha256'] == helper.digest(canonical)
                and item['editedSha256'] == helper.digest(edited), 'Native fixture states are not exact canonical copies')
        receipt = helper.checked_receipt(args.receipt.read_bytes())
        environment = helper.check_provenance(archive, report, receipt)
        verify_open(report, environment, item, helper)
        edit = verify_edit(report, item, archive, helper)
        project = f'projects/{KEY}/{KEY}.tex'
        require({name for name in members if name.startswith('projects/')} == {project}
                and archive.read(project) == canonical, 'The final on-disk project is not the canonical source')
        phases = [f'{KEY}-{state}' for state in KEY_STATES]
        require(set(report['phases']) == set(phases), 'Unexpected or missing native phase')
        require(report['buildRetryPolicy'] == 'exact-native-tex-failures-v1', 'Unexpected native retry policy')
        requests = helper.build_ipc_by_phase(report, phases)
        builds = {}
        pdfs = {}
        rasters = {}
        for ordinal, (state, phase, source, move, (ipc, retries)) in enumerate(
                zip(KEY_STATES, phases, (canonical, edited, canonical), ((0, 0), geometry.MOVE, (0, 0)), requests), 1):
            build = report['phases'][phase]
            require(type(build['buildOrdinal']) is int and build['buildOrdinal'] == ordinal, 'Unexpected Build ordinal')
            builds[state] = {**helper.verify_build(archive, state, build, source, ipc, environment, item),
                             'build_retries': retries}
            pdfs[state], rasters[state] = geometry.measurements(archive.read(f'evidence/{phase}.pdf'), vertices, z0, move)
        require(len({build['recorder']['job_directory'] for build in builds.values()}) == 3, 'Reused compiler job')
        revisions = [builds[state]['revision'] for state in KEY_STATES]
        require(revisions[0] == revisions[2] == revisions[1] - 1, 'The revision sequence does not describe one Apply and one Undo')
        before, changed, undo = (builds[state] for state in KEY_STATES)
        require(before['raster_sha256'] == undo['raster_sha256'] != changed['raster_sha256'], 'Native PNG failed to change and recover')
        require(geometry.raster_tuple(rasters['before']) == geometry.raster_tuple(rasters['undo']) !=
                geometry.raster_tuple(rasters['edited']), 'The original vector PDF raster did not change and recover')
        geometry.verify_translation(pdfs['before'], pdfs['edited'])
        result = {'relative_offsets_cm': offsets, 'phases': pdfs}
        return {
            'status': 'PASS', 'fixture': KEY, 'scope': 'NATIVE_WIN11_WEBVIEW2_SV012_CHAIN_ORIGIN',
            'archive_sha256': helper.digest(args.proof.read_bytes()), 'native_commit': receipt['source_sha'],
            'platform': {key: environment[key] for key in ('os', 'build', 'webview')},
            'revisions': revisions, 'inspector_edit': edit, 'builds': builds, 'raster_dpi': geometry.DPI,
            'undo_raster_different_pixels': 0, 'pdf_geometry': result,
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof', type=Path)
    parser.add_argument('receipt', type=Path)
    parser.add_argument('canonical', type=Path)
    parser.add_argument('axis_helper', type=Path)
    args = parser.parse_args()
    helper = load_module('axis_evidence', args.axis_helper)
    geometry = load_module('sv012_geometry', HERE / 'verify-sv012-chain-geometry.py')
    print(json.dumps(verify_native(args, geometry, helper), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
