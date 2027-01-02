#!/usr/bin/env python3
"""Replay the scoped native PDF export and genuine recorded-data evidence."""

import argparse
import importlib.util
import json
import math
import ntpath
from pathlib import Path
import zipfile

import pymupdf as pdf


KEY = 'SV-EXPORT_DATA'
MANIFEST_SHA = '07cf0c5f71748a0d112e8f45beb20e9f95f9f4c4ad32c76798cb8ea488ffbe94'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_pdf(raw):
    with pdf.open(stream=raw, filetype='pdf') as document:
        require(len(document) == 1, 'Expected one readable current PDF page')
        page = document[0]
        paths = [path for path in page.get_drawings() if path['color'] and
                 math.dist(path['color'], (0, 0, 1)) < .001 and all(item[0] == 'l' for item in path['items'])]
        plot, = (path for path in paths if len(path['items']) == 3)
        vertices = [list(plot['items'][0][1]), *(list(item[2]) for item in plot['items'])]
        raster = page.get_pixmap(dpi=144)
        return {'page_bp': list(page.rect), 'four_plot_vertices_bp': vertices}, (raster.width, raster.height, raster.samples)


def vector_delta(before_raw, new_raw):
    baseline, old_raster = read_pdf(before_raw)
    rebuilt, new_raster = read_pdf(new_raw)
    require(baseline['page_bp'] == rebuilt['page_bp'] and old_raster != new_raster,
            'The same fixed page must contain a changed plot')
    old, new = baseline['four_plot_vertices_bp'], rebuilt['four_plot_vertices_bp']
    dx = [b[0] - a[0] for a, b in zip(old, new)]
    dy = [b[1] - a[1] for a, b in zip(old, new)]
    require(max(map(abs, dx)) < .02 and max(abs(dy[i]) for i in (0, 2, 3)) < .02 and dy[1] < -1,
            'Only the changed relative table point must move upward')
    return {'baseline': baseline, 'rebuilt': rebuilt, 'point_1_movement_bp': [dx[1], dy[1]]}


def verify_open(report, environment, manifest, helper):
    receipt = report['opens'][KEY]
    ticket = report['pickerTraces'][KEY]
    opened = receipt['nativeOpen']
    project = helper.windows_path(ntpath.join('projects', KEY), environment['run'])
    expected_project = helper.windows_path(KEY + '.tex', project)
    require(receipt['method'] == 'staged-picker-path-only' and receipt['pickerCommand'] == 'plugin:dialog|open'
            and receipt['injectedPickerResults'] == receipt['observedNativeOpens'] == 1
            and receipt['studioPid'] == environment['pid'] and receipt['error'] is None, 'Expected one real Rust Open')
    require(ticket == {'expectedPath': receipt['stagedPath'], 'picked': 1, 'opened': 1, 'receipt': opened, 'error': None},
            'Native picker trace differs from Open')
    require(opened['command'] == 'tz_open_document' and opened['responseStatus'] == 200 and opened['responseKind'] == 'ok'
            and opened['requestedDocId'] == opened['responseDocId'] and opened['filename'] == KEY + '.tex'
            and opened['sourceSha256'] == manifest['sha256'] and opened['lineEnding'] == 'LF',
            'Rust Open did not read the untouched build source')
    require(all(helper.windows_path(path) == expected_project for path in
                (receipt['stagedPath'], opened['requestedPath'], opened['responsePath'])), 'Wrong project path for Open')
    return project


def verify_build(archive, phase, build, expected_sha, ipc, env, manifest, expected_data_sha, helper):
    prefix = f'evidence/{KEY}-{phase}'
    source = archive.read(prefix + '.tex')
    raw_pdf = archive.read(prefix + '.pdf')
    png = archive.read(prefix + '.png')
    require(build['sourceSha256'] == expected_sha == helper.digest(source) == ipc['sourceDigest'], 'Build source differs')
    require(build['pdfSha256'] == helper.digest(raw_pdf) and build['rasterSha256'] == helper.digest(png)
            and build['dimensions'] == helper.png_dimensions(png), 'Build returned a different PDF or raster')
    require(build['dependenciesBefore'] == build['dependenciesAfter'] == {'curve.dat': expected_data_sha},
            'Build data dependency SHA did not match its saved state')
    require(ipc['ok'] is True and ipc['status'] == 200 and ipc['responseHasPdf'] is True
            and ipc['responseHasRaster'] is True and build['dependencyHashesVerified'] is True
            and ipc['dependencyHashesVerified'] is True and str(build['revision']) == str(ipc['revision'])
            and 'Актуален' in build['freshness'] and 'XeLaTeX' in build['engineLabel'], 'Build has incomplete native evidence')
    helper.png_dimensions(archive.read(prefix + '-screen.png'))
    recorder = helper.verify_recorder(archive, prefix, build, {'key': manifest['key'], 'dependencies': {'curve.dat'}}, env)
    return raw_pdf, recorder


def verify_export(report, kind, expected_path, project, manifest, pdf_index, data_sha, raw_pdf, helper):
    check = report['exportChecks'][kind]
    press = check['press']
    require(press['trusted'] is True and press['pointerType'] == 'mouse' and press['button'] == 0
            and press['owned'] is True and 0 <= press['x'] < 1440 and 0 <= press['y'] < 900,
            'The export control did not receive a genuine WebView2 pointer')
    receipt = check['receipt']
    require(receipt == report['exportTraces'][kind] and receipt['kind'] == kind and receipt['error'] is None
            and receipt['picked'] == receipt['exported'] == 1, 'Expected one supplied Save destination and one genuine Rust export')
    require(helper.windows_path(receipt['destination']) == expected_path and
            receipt['pickerOptions']['title'] == 'Экспортировать актуальный PDF', 'Wrong dialog or target')
    req = receipt['request']
    require(req['command'] == 'tz_export_pdf' and helper.windows_path(req['destinationPath']) == expected_path,
            'Did not enter the real current-PDF Rust export command')
    require(req['expectedSourceSha256'] == req['builtSourceSha256'] == manifest['sha256']
            and req['pdfEncodedLength'] == 4 * ((len(raw_pdf) + 2) // 3) and req['captureIndex'] == pdf_index,
            'Export used different TeX source or PDF than the corresponding native Build')
    require(helper.windows_path(req['dataEvidence']['baseDir']) == project
            and req['dataEvidence']['builtHashes'] == {'curve.dat': data_sha}, 'Export did not send the Build-derived table hash')
    return check


def verify_native(args, helper):
    external = helper.checked_receipt(args.receipt.read_bytes())
    with zipfile.ZipFile(args.proof) as archive:
        members = helper.checked_zip(archive)
        report = helper.read_json(archive.read('evidence/results.json'))
        require(report['status'] == 'PASS' and report['step'] == 'complete' and report['errors'] == [],
                'No successful complete native export proof ' + str(report.get('failure')))
        raw = archive.read('evidence/fixture-manifest.json')
        manifest = helper.read_json(raw)
        item, = manifest['figures']
        require(helper.digest(raw) == report['fixtureManifestSha256'] == MANIFEST_SHA
                and manifest['schema'] == 'SCI142_NATIVE_CURRENT_PDF_EXPORT_1'
                and report['fixtures'] == [item] and report['selectedCase'] == KEY,
                'Wrong exact fixture')
        environment = helper.check_provenance(archive, report, external)
        project = verify_open(report, environment, item, helper)
        expected_pdf = helper.windows_path(ntpath.join('export','current.pdf'), environment['run'])
        source_name, data_name = f'projects/{KEY}/{KEY}.tex', f'projects/{KEY}/curve.dat'
        require({name for name in members if name.startswith('projects/')} == {source_name, data_name},
                'An unexpected project file was introduced')
        source = archive.read(source_name)
        old_data, new_data = (archive.read(f'evidence/curve-{state}.dat') for state in ('before', 'after'))
        require(helper.digest(source) == item['sha256'] and b'\\addplot[blue,thick] table {curve.dat};' in source,
                'Original TeX source or relative table statement changed')
        require(new_data == archive.read(data_name) and helper.digest(old_data) == item['dataBeforeSha256']
                and helper.digest(new_data) == item['dataAfterSha256'] and new_data == old_data.replace(b'1 2.3', b'1 4.3', 1),
                'Unexpected data mutation')
        require(report['dataMutation'] == {'name': 'curve.dat', 'from': item['dataBeforeSha256'],
                'to': item['dataAfterSha256'], 'beforeSourceSha256': item['sha256'], 'afterSourceSha256': item['sha256']},
                'Incorrect mutation log')
        phases = [f'{KEY}-before', f'{KEY}-rebuilt']
        require(set(report['phases']) == set(phases) and report['buildRetries'] == [],
                'Expected exactly two original Builds without retries')
        requests = helper.build_ipc_by_phase(report, phases)
        pdfs = {}
        recorders = {}
        for ordinal, (phase, phase_id, (ipc, retries), data_sha) in enumerate(
                zip(('before', 'rebuilt'), phases, requests, (item['dataBeforeSha256'], item['dataAfterSha256'])), 1):
            p = report['phases'][phase_id]
            require(p['buildOrdinal'] == ordinal and p['revision'] == '1' and retries == [],
                    'Build ordinal, revision or retry differs from pure data edit')
            pdfs[phase], recorders[phase] = verify_build(archive, phase, p, item['sha256'], ipc, environment,
                item, data_sha, helper)
        require(recorders['before']['job_directory'] != recorders['rebuilt']['job_directory'], 'Reused compiler job')
        rejected = verify_export(report, 'stale-data', expected_pdf, project, item, 0,
            item['dataBeforeSha256'], pdfs['before'], helper)
        response = rejected['receipt']['response']
        require(response['kind'] == 'error' and 'данные `curve.dat` изменились или недоступны' in str(response['value']),
                'Genuine Rust data recheck did not refuse the stale PDF')
        sentinel = archive.read('evidence/sentinel-before.bin')
        require(sentinel == archive.read('evidence/sentinel-after-rejection.bin') and helper.digest(sentinel) == item['sentinelSha256'],
                'The rejected export changed the previous destination bytes')
        prior = rejected['destination']
        require(prior['beforeSha256'] == prior['afterSha256'] == item['sentinelSha256']
                and prior['mtimeMsBefore'] == prior['mtimeMsAfter'] and prior['byteCount'] == len(sentinel),
                'The rejected export wrote to the previous destination')
        accepted = verify_export(report, 'rebuilt-current', expected_pdf, project, item, 1,
            item['dataAfterSha256'], pdfs['rebuilt'], helper)
        result = accepted['receipt']['response']
        exported = archive.read('export/current.pdf')
        fresh = accepted['destination']
        require(result['status'] == 200 and result['kind'] == 'ok' and result['value']['ok'] is True
                and helper.windows_path(result['value']['path']) == expected_pdf and exported == pdfs['rebuilt']
                and result['value']['pdfSha256'] == helper.digest(exported) == fresh['afterSha256']
                and result['value']['bytes'] == fresh['byteCount'] == len(exported)
                and fresh['beforeSha256'] == item['sentinelSha256'],
                'Rebuilt actual PDF did not land byte-exact at the same target')
        for label in ('export-rejected', 'export-current'):
            helper.png_dimensions(archive.read(f'evidence/{KEY}-{label}-screen.png'))
        return {'status': 'PASS', 'scope': 'NATIVE_WIN11_WEBVIEW2_CURRENT_PDF_EXPORT_DATA',
                'commit': external['source_sha'], 'archive_sha256': helper.digest(args.proof.read_bytes()),
                'platform': {key: environment[key] for key in ('os','build','webview')},
                'original_recorders': recorders, 'export_checks': {'rejected': rejected, 'rebuilt': accepted},
                'data_sha256_before': item['dataBeforeSha256'], 'data_sha256_after': item['dataAfterSha256'],
                'actual_pdf_plots': vector_delta(pdfs['before'], pdfs['rebuilt'])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--proof', type=Path)
    parser.add_argument('--receipt', type=Path)
    parser.add_argument('--axis-helper', type=Path)
    parser.add_argument('--local-fixture', type=Path)
    args = parser.parse_args()
    if args.local_fixture:
        print(json.dumps(vector_delta(*[(args.local_fixture/phase/'figure.pdf').read_bytes() for phase in ('before', 'rebuilt')]),
                         ensure_ascii=False, indent=2))
    else:
        require(args.proof and args.receipt and args.axis_helper, 'Proof, receipt and helper required')
        spec = importlib.util.spec_from_file_location('axis_evidence', args.axis_helper)
        helper = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(helper)
        print(json.dumps(verify_native(args, helper), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
