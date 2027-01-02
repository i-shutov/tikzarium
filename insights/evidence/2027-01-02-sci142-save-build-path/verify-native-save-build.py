#!/usr/bin/env python3
"""Verify native first Save + Build of unsaved relative-data TeX."""

import argparse
import importlib.util
import json
import math
import ntpath
from pathlib import Path
from zipfile import ZipFile

KEY = 'SV-SAVE_BUILD'
PHASE = KEY + '-first-build'
EXPECTED_COMMIT = 'bf8542f3b3a776da5f720473f80727e8df20f839'
MANIFEST_SHA = '29318776cdfc790decce58fdc2e58ca84425578b3fb0982081f4a02a5244b80f'
TABLE = [(0., .7), (1., 2.3), (2., 1.4), (3., 3.1)]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def helper_at(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    return helper


def check_vertices(record):
    points = record['four_plot_vertices_bp']
    require(len(points) == len(TABLE), 'Expected original 4 blue vector points')
    sx = (points[-1][0] - points[0][0]) / (TABLE[-1][0] - TABLE[0][0])
    sy = (points[0][1] - points[-1][1]) / (TABLE[-1][1] - TABLE[0][1])
    require(25 < sx < 100 and 5 < sy < 35, 'Unexpected linear axes calibration')
    expected = [(points[0][0] + (x - TABLE[0][0]) * sx, points[0][1] - (y - TABLE[0][1]) * sy)
                for x, y in TABLE]
    error = max(math.dist(actual, target) for actual, target in zip(points, expected, strict=True))
    require(error < .03, f'Four PDF vector vertices do not correspond to saved table ({error:.6f} bp)')
    return {'axes_scale_bp': [sx, sy], 'maximum_table_vector_error_bp': error}


def verify_ticket(ticket, project, source_path, fixture, qa):
    require(ticket['errors'] == [] and ticket['picked'] == 1 and qa.windows_path(ticket['target']) == source_path
            and ticket['pickerOptions']['title'].startswith('Сохранить рисунок LaTeX')
            and any('tex' in filt['extensions'] for filt in ticket['pickerOptions']['filters']),
            'Expected one staged destination supplied to the normal TeX Save dialog')
    [request] = ticket['requests']
    [receipt] = ticket['receipts']
    require(qa.windows_path(request['path']) == source_path and request['docId'] and request['sourceExact'] is True
            and request['expectedBaselineSha256'] is None and request['copiedFromDir'] is None, 'Source is not initially unsaved')
    value = receipt['value']
    require(receipt['status'] == 200 and receipt['kind'] == 'ok' and value['ok'] is True and value['dirty'] is False
            and qa.windows_path(value['path']) == source_path and value.get('sha256') == fixture['sha256']
            and value['docId'] == request['docId'] and value.get('copiedResources', []) == [], 'Genuine Rust Save receipt differs')
    events = ticket['events']
    types = [e['type'] for e in events]
    required_order = ['dialog-result', 'native-save-invoke', 'native-save-response']
    require('native-open' not in types and [kind for kind in types if kind in required_order] == required_order,
            'Detected preexisting native Open, incorrect dialog order or duplicate Save')
    require(types.index('native-save-response') < types.index('tz_render_pdf_underlay'), 'Render was launched before genuine Save')
    require(all(event['request'] == request for event in events if event['type'] == 'native-save-invoke')
            and all(event['receipt'] == receipt for event in events if event['type'] == 'native-save-response'),
            'Reported Save and ordered IPC event receipts disagree')
    renders = [event['request'] for event in events if event['type'] == 'tz_render_pdf_underlay']
    require(all(qa.windows_path(render['sourcePath']) == source_path and qa.windows_path(render['sourceDir']) == project
                and render['sourceExact'] is True for render in renders), 'Real render did not use the just-saved file and directory')
    require(any(qa.windows_path(event['request']['baseDir']) == project and fixture['dataPath'] in event['request']['paths']
                for event in events if event['type'] == 'tz_inspect_data_dependencies' and event['request'].get('baseDir')),
            'Dependency audit did not read the selected project')
    return {'save_request': request, 'save_receipt': receipt, 'render_requests': renders, 'event_types': types}


def verify(args, qa, vector):
    receipt_fields = qa.checked_receipt(args.receipt.read_bytes())
    require(receipt_fields['source_sha'] == EXPECTED_COMMIT, 'Unexpected independent Build source receipt')
    with ZipFile(args.proof) as archive:
        members = qa.checked_zip(archive)
        report = qa.read_json(archive.read('evidence/results.json'))
        require(report['status'] == 'PASS' and report['step'] == 'complete' and report['errors'] == [],
                'Incomplete native Save + Build run: ' + str(report.get('failure')))
        raw_manifest = archive.read('evidence/fixture-manifest.json')
        manifest = qa.read_json(raw_manifest)
        [fixture] = manifest['figures']
        require(qa.digest(raw_manifest) == report['fixtureManifestSha256'] == MANIFEST_SHA
                and manifest['schema'] == 'SCI142_NATIVE_SAVE_BUILD_1' and report['selectedCase'] == KEY
                and report['fixtures'] == [fixture], 'Wrong exact fixture manifest')
        environment = qa.check_provenance(archive, report, receipt_fields)
        project = qa.windows_path(ntpath.join('projects', KEY), environment['run'])
        target = qa.windows_path(KEY + '.tex', project)
        starting = report['beforeFirstBuild']
        require(starting['dirty'] is True and starting['fileExists'] is False and starting['title']
                and starting['projectDataSha256'] == fixture['dataBeforeSha256'], 'Missing native unsaved source state')
        ticket = verify_ticket(report['saveBuild'], project, target, fixture, qa)
        src = f'projects/{KEY}/{KEY}.tex'
        data_name = f'projects/{KEY}/curve.dat'
        require({name for name in members if name.startswith('projects/')} == {src, data_name}, 'Unexpected project file')
        source, data = archive.read(src), archive.read(data_name)
        require(qa.digest(source) == fixture['sha256'] and qa.digest(data) == fixture['dataBeforeSha256']
                and [tuple(map(float, line.split())) for line in data.decode().splitlines()[1:]] == TABLE,
                'Native saved file or adjacent table differs from intended bytes')
        require(set(report['phases']) == {PHASE} and report['phases'][PHASE]['buildOrdinal'] == 1, 'Expected one first current PDF')
        [(ipc, retries)] = qa.build_ipc_by_phase(report, [PHASE])
        vector.KEY = KEY
        raw_pdf, recorder = vector.verify_build(archive, 'first-build', report['phases'][PHASE], fixture['sha256'],
                                                ipc, environment, fixture, fixture['dataBeforeSha256'], qa)
        require(archive.read(f'evidence/{PHASE}.tex') == source and ipc['request'] in ticket['render_requests'],
                'Current native PDF used a different rendered source or path')
        audits = []
        render_ipc_index = report['phases'][PHASE]['ipcIndex']
        for index, event in enumerate(report['nativeIpc']):
            if event['command'] != 'tz_inspect_data_dependencies' or event['status'] != 200:
                continue
            request = event['request']
            require(qa.windows_path(request['baseDir']) == project and fixture['dataPath'] in request['paths'],
                    'Dependency audit used a different directory or table')
            for item in event['dataDependencyAudit']:
                if item['path'] == fixture['dataPath']:
                    require(item['sha256'] == fixture['dataBeforeSha256'] and item['bytes'] == len(data),
                            'Native dependency audit SHA or size differs')
                    audits.append({'before_render': index < render_ipc_index, **item})
        require(any(item['before_render'] and item['status'] == 'UNBUILT' and item['builtSha256'] is None for item in audits)
                and any(not item['before_render'] and item['status'] == 'FRESH'
                        and item['builtSha256'] == item['sha256'] for item in audits),
                'Missing the native transition from target-adjacent UNBUILT to FRESH data')
        qa.png_dimensions(archive.read(f'evidence/{KEY}-unsaved-screen.png'))
        observed, _ = vector.read_pdf(raw_pdf)
        return {'status': 'PASS', 'source_commit': EXPECTED_COMMIT, 'archive_sha256': qa.digest(args.proof.read_bytes()),
                'platform': {key: environment[key] for key in ('os', 'build', 'webview')}, 'first_unsaved_editor': starting,
                'genuine_native_events': ticket, 'source_sha256': qa.digest(source), 'data_sha256': qa.digest(data),
                'pdf_sha256': qa.digest(raw_pdf), 'recorder': recorder, 'retries': retries, 'native_data_audits': audits,
                'vectors': {**observed, **check_vertices(observed)}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--proof', type=Path, required=True)
    parser.add_argument('--receipt', type=Path, required=True)
    parser.add_argument('--qa-helper', type=Path, required=True)
    parser.add_argument('--vector-helper', type=Path, required=True)
    args = parser.parse_args()
    result = verify(args, helper_at(args.qa_helper, 'qa'), helper_at(args.vector_helper, 'vector'))
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
