#!/usr/bin/env python3
"""Verify the exact native SV-011 affine-intersection edit, PDF geometry and Undo."""

import argparse
import importlib.util
import json
import math
import ntpath
from pathlib import Path
import zipfile


HERE = Path(__file__).resolve().parent
KEY = 'SV-011'
MANIFEST_SHA = '34e2c845ce5ca53011a4c8144abc61fb802a4c67844fef6e836ccb425cbc6f02'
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
    edit = report['intersectionEdit']
    require(edit == report['phases'][KEY + '-edited']['selection'], 'Inspector selection evidence differs')
    expected = {
        'label': 'Пересечение line1∩line2',
        'route': 'figure-explorer-code → inspector-package-object-card',
        'field': manifest['field'],
        'formulaLine': manifest['formulaLine'], 'intersectionLine': manifest['intersectionLine'],
        'aliasLine': manifest['aliasLine'], 'markerLine': manifest['markerLine'],
        'before': manifest['old'], 'after': manifest['new'], 'paths': manifest['paths'],
        'markerAnchor': manifest['markerAnchor'], 'intersectionAnchor': manifest['intersectionAnchor'],
        'markerRadius': manifest['markerRadius'],
    }
    require({name: value for name, value in edit.items() if name != 'applyPress'} == expected, 'Unexpected named intersection edit')
    press = edit['applyPress']
    require(press['trusted'] is True and press['pointerType'] == 'mouse' and press['button'] == 0
            and 0 <= press['x'] < 1440 and 0 <= press['y'] < 900, 'No genuine Apply press on the visible Inspector')
    for state in ('before', 'draft', 'edited'):
        helper.png_dimensions(archive.read(f'evidence/{KEY}-inspector-{state}-screen.png'))
    require(report['phases'][KEY+'-undo']['undoCount'] == 1, 'The edit requires more than one Undo')
    return edit


def verify_vectors(phases, rasters):
    require(rasters['before'] == rasters['undo'] != rasters['edited'],
            'The original vector PDF raster did not change and recover exactly')
    before, altered, undo = (phases[phase] for phase in KEY_STATES)
    red = {phase: result.pop('baseline_red_curve_controls') for phase, result in phases.items()}
    require(red['before'] == red['undo'] and len(red['before']) == len(red['edited']) == 596,
            'The original red formula plot did not recover')
    require(altered['text'] == before['text'] == undo['text'], 'Scientific labels were changed')
    red_drift = max(math.dist(a, b) for a, b in zip(red['before'], red['edited']))
    require(red_drift < .002, 'The red scientific curve geometry changed after normalization')
    require(math.dist(before['marker_center_bp'], altered['marker_center_bp']) > 1, 'Marker stayed in place')
    return {
        'marker_displacement_bp': [b - a for a, b in zip(before['marker_center_bp'], altered['marker_center_bp'])],
        'marker_displacement_axis_data': [b - a for a, b in zip(before['center_axis_data'], altered['center_axis_data'])],
        'analytic_displacement_axis_data': [b - a for a, b in
            zip(before['analytic_intersection_axis_data'], altered['analytic_intersection_axis_data'])],
        'unchanged_red_curve_max_drift_axis_data': red_drift,
        'phases': phases,
    }


def verify_native(args, geometry, helper):
    canonical = args.canonical.read_bytes()
    require(canonical.count(b'(30.64-4.44*x)/5.24') == 1
            and canonical.count(b'(1.19*x+7.83)/4.94') == 1
            and canonical.count(b'\\coordinate (op1) at (intersection-1);') == 1
            and canonical.count(b'\\fill [red] (op1) circle (2pt);') == 1,
            'The corpus fixture does not carry the named straight-line intersection')
    edited = canonical.replace(b'(30.64-4.44*x)/5.24', b'(31.64-4.44*x)/5.24', 1)
    with zipfile.ZipFile(args.proof) as archive:
        members = helper.checked_zip(archive)
        report = helper.read_json(archive.read('evidence/results.json'))
        require(report['status'] == 'PASS' and report['step'] == 'complete' and report['errors'] == [],
                'No complete native PASS ' + str(report.get('failure')))
        manifest_raw = archive.read('evidence/fixture-manifest.json')
        manifest = helper.read_json(manifest_raw)
        require(manifest['schema'] == 'SCI142_NATIVE_SV011_AFFINE_INTERSECTION_1'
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
        for ordinal, (state, phase, source, interceptor, (ipc, retries)) in enumerate(
                zip(KEY_STATES, phases, (canonical, edited, canonical), (30.64, 31.64, 30.64), requests), 1):
            build = report['phases'][phase]
            require(type(build['buildOrdinal']) is int and build['buildOrdinal'] == ordinal, 'Unexpected Build ordinal')
            builds[state] = {**helper.verify_build(archive, state, build, source, ipc, environment, item),
                             'build_retries': retries}
            pdfs[state], rasters[state] = geometry.measurements(archive.read(f'evidence/{phase}.pdf'), interceptor)
        require(len({build['recorder']['job_directory'] for build in builds.values()}) == 3, 'Reused compiler job')
        revisions = [builds[state]['revision'] for state in KEY_STATES]
        require(revisions[0] == revisions[2] == revisions[1] - 1, 'The revision sequence does not describe one Apply and one Undo')
        before, changed, undo = (builds[state] for state in KEY_STATES)
        require(before['raster_sha256'] == undo['raster_sha256'] != changed['raster_sha256'], 'Native PNG failed to change and recover')
        result = verify_vectors(pdfs, rasters)
        return {
            'status': 'PASS', 'fixture': KEY, 'scope': 'NATIVE_WIN11_WEBVIEW2_SV011_AFFINE_INTERSECTION',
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
    geometry = load_module('sv011_geometry', HERE / 'measure-sv011-intersection.py')
    print(json.dumps(verify_native(args, geometry, helper), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
