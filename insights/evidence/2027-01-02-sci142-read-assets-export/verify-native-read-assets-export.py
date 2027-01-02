#!/usr/bin/env python3
"""Verify native current PDF refuses changed read TeX, table, and PNG inputs."""

import argparse
import importlib.util
import json
import math
import ntpath
from pathlib import Path
import re
from zipfile import ZipFile

import pymupdf as pdf

KEY = 'SV-READ_ASSETS'
PHASES = ('before', 'tex', 'dat', 'png')
PHASE_IDS = tuple(f'{KEY}-{name}' for name in PHASES)
MANIFEST_SHA = 'ec01c62257239327cf0c7582e5832c88e0c3bc1a4456cd6451d6e18cd1748713'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def load_helper(path):
    spec = importlib.util.spec_from_file_location('native_build_evidence', path)
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    return helper


def freeze(value):
    if isinstance(value, dict):
        return {key: freeze(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, pdf.Rect, pdf.Point, pdf.Quad)):
        return tuple(freeze(item) for item in value)
    return value


def pdf_snapshot(raw, phase):
    with pdf.open(stream=raw, filetype='pdf') as document:
        require(len(document) == 1 and document[0].rotation == 0
                and 'dvipdfmx' in (document.metadata['producer'] or '').lower()
                and (document.metadata['creator'] or '').strip().startswith('XeTeX output '),
                f'{phase}: not one upright XeTeX PDF')
        page = document[0]
        vectors = page.get_drawings()
        require(len(vectors) == 4, f'{phase}: unexpected original vector count')
        blue = [path for path in vectors if path['color'] and math.dist(path['color'], (0, 0, 1)) < .001]
        require(len(blue) == 1, f'{phase}: expected one actual blue vector plot')
        [plot] = blue
        require(len(plot['items']) == 3 and all(item[0] == 'l' for item in plot['items'])
                and all(left[-1] == right[1] for left, right in zip(plot['items'], plot['items'][1:])),
                f'{phase}: plot does not have four connected table vertices')
        coords = [tuple(plot['items'][0][1]), *(tuple(item[-1]) for item in plot['items'])]
        y = (.7, 2.3 if phase in ('before', 'tex') else 4.3, 1.4, 3.1)
        sx = (coords[-1][0] - coords[0][0]) / 3
        sy = (coords[0][1] - coords[-1][1]) / (y[-1] - y[0])
        require(25 < sx < 100 and 5 < sy < 35, f'{phase}: unexpected data axes scale')
        theory = [(coords[0][0] + i * sx, coords[0][1] - (value - y[0]) * sy) for i, value in enumerate(y)]
        maximum = max(math.dist(actual, expected) for actual, expected in zip(coords, theory, strict=True))
        require(maximum < .03, f'{phase}: vector point differs from exact table by {maximum:.6f} bp')
        labels = [word[4] for word in page.get_text('words')]
        incoming = 'HeaderAlpha' if phase == 'before' else 'HeaderOmega'
        require(labels.count(incoming) == 1 and not ({'HeaderAlpha', 'HeaderOmega'} - {incoming}) & set(labels),
                f'{phase}: missing or stale included TeX label')
        [image] = page.get_image_info(xrefs=True)
        image_pix = pdf.Pixmap(document, image['xref'])
        color = (0, 0, 255) if phase == 'png' else (255, 0, 0)
        require(image_pix.width == image_pix.height == 4 and image_pix.n == 3
                and image_pix.samples == bytes(color) * 16, f'{phase}: included image differs from the original lossless PNG')
        raster = page.get_pixmap(dpi=144, colorspace=pdf.csRGB, alpha=False)
        return {'page_bp': tuple(page.rect), 'text_label': incoming, 'axis_labels': tuple(word for word in labels if word != incoming),
                'blue_plot_bp': coords, 'maximum_table_vector_error_bp': maximum,
                'unchanged_axes': [freeze(path) for path in vectors if path is not plot], 'image_color': color,
                'image_rect_bp': tuple(image['bbox']), 'raster_shape': (raster.width, raster.height), 'raster': raster.samples}


def verify_vectors(raw):
    snapshots = {phase: pdf_snapshot(raw[phase], phase) for phase in PHASES}
    baseline = snapshots['before']
    require(all(all(phase[key] == baseline[key] for key in ('page_bp', 'axis_labels', 'unchanged_axes', 'image_rect_bp', 'raster_shape'))
                for phase in snapshots.values()), 'Unrelated original axes, labels, frame or image placement changed')
    require(snapshots['tex']['blue_plot_bp'] == baseline['blue_plot_bp']
            and snapshots['dat']['blue_plot_bp'] == snapshots['png']['blue_plot_bp']
            and all(a == b for i, (a, b) in enumerate(zip(baseline['blue_plot_bp'], snapshots['dat']['blue_plot_bp'], strict=True)) if i != 1),
            'Unexpected blue plot changes outside the one data point')
    y_delta = snapshots['dat']['blue_plot_bp'][1][1] - baseline['blue_plot_bp'][1][1]
    require(y_delta < -1
            and snapshots['dat']['blue_plot_bp'][1][0] == baseline['blue_plot_bp'][1][0], 'Only the changed table point must move up')
    effects = {}
    for first, last in zip(PHASES, PHASES[1:]):
        a, b = snapshots[first]['raster'], snapshots[last]['raster']
        changed = sum(a[i:i + 3] != b[i:i + 3] for i in range(0, len(a), 3))
        require(changed > 0, f'{last}: intended input change does not produce visible PDF pixels')
        effects[last] = changed
    return {'phases': {phase: {key: value for key, value in snap.items() if key not in ('raster', 'unchanged_axes')}
                       for phase, snap in snapshots.items()}, 'absolute_table_point_y_change_bp': y_delta,
            'raster_dpi': 144, 'changed_pixels': effects}


def check_build(archive, report, phase, ordinal, ipc, retries, expected, environment, manifest, qa):
    prefix = f'evidence/{KEY}-{phase}'
    record = report['phases'][f'{KEY}-{phase}']
    source, raw, png = (archive.read(f'{prefix}.{ext}') for ext in ('tex', 'pdf', 'png'))
    require(record['buildOrdinal'] == ordinal and ipc['ok'] is True and ipc['status'] == 200
            and ipc['responseHasPdf'] is True and ipc['responseHasRaster'] is True
            and record['dependencyHashesVerified'] is True and ipc['dependencyHashesVerified'] is True
            and str(record['revision']) == str(ipc['revision']) and 'Актуален' in record['freshness']
            and 'XeLaTeX' in record['engineLabel'], f'{phase}: original native Build not fresh')
    source_sha = qa.digest(source)
    require(source_sha == manifest['sha256'] == record['sourceSha256'] == ipc['sourceDigest']
            and qa.digest(raw) == record['pdfSha256'] and qa.digest(png) == record['rasterSha256']
            and record['dimensions'] == qa.png_dimensions(png), f'{phase}: staged TeX/PDF/PNG evidence digest mismatch')
    require(record['dependenciesBefore'] == record['dependenciesAfter'] == expected, f'{phase}: actual Build asset bytes differ')
    receipt = record['buildReceipt']
    require(receipt == record['closureFields']['buildReceipt'] and receipt['id'] and receipt['sourceSha256'] == source_sha
            and receipt['pdfSha256'] == record['pdfSha256'] and str(receipt['revision']) == str(record['revision'])
            and receipt['engine'] == 'xelatex' and receipt['engineExecutable'] and receipt['engineVersion'],
            f'{phase}: native server receipt not bound to exact TeX/PDF/revision/engine')
    project = qa.windows_path(ntpath.join('projects', KEY), environment['run'])
    require(qa.windows_path(receipt['projectRoot']) == project
            and qa.windows_path(receipt['sourcePath']) == qa.windows_path(KEY + '.tex', project),
            f'{phase}: native Build receipt project/source path differs')
    actual = {input['path']: input['sha256'] for input in receipt['inputs']}
    require(actual == {KEY + '.tex': source_sha, **expected} and len(actual) == len(receipt['inputs']),
            f'{phase}: native receipt is not the exact recorded read closure')
    recorder = qa.verify_recorder(archive, prefix, record, {'key': KEY, 'dependencies': expected}, environment)
    qa.png_dimensions(archive.read(prefix + '-screen.png'))
    return raw, {'receipt': receipt, 'recorder': recorder, 'retries': retries,
                 'revision': record['revision'], 'pdf_sha256': record['pdfSha256'], 'raster_sha256': record['rasterSha256']}


def verify_export(report, key, build, raw_pdf, target, qa):
    attempt = report['exportChecks'][key]
    ticket = attempt['receipt']
    press = attempt['press']
    require(press['trusted'] is True and press['pointerType'] == 'mouse' and press['button'] == 0 and press['owned'] is True
            and 0 <= press['x'] < 1440 and 0 <= press['y'] < 900, f'{key}: expected real Publication dialog pointer')
    require(ticket == report['exportTraces'][key] and ticket['kind'] == key and ticket['error'] is None
            and ticket['picked'] == ticket['exported'] == 1 and qa.windows_path(ticket['destination']) == target
            and ticket['pickerOptions']['title'] == 'Экспортировать актуальный PDF', f'{key}: wrong scoped Save/Export route')
    req = ticket['request']
    receipt = build['receipt']
    require(req['command'] == 'tz_export_pdf' and qa.windows_path(req['destinationPath']) == target
            and req['closureFields']['buildReceiptId'] == receipt['id'], f'{key}: Export bypassed the actual native build receipt')
    if req['pdfEncodedLength']:
        require(req['expectedSourceSha256'] == req['builtSourceSha256'] == receipt['sourceSha256']
                and req['pdfEncodedLength'] == 4 * ((len(raw_pdf) + 2) // 3), f'{key}: native Export source or PDF payload differs')
    return attempt


def verify(args, qa):
    independent = qa.checked_receipt(args.receipt.read_bytes())
    require(independent['source_sha'] == args.expected_commit, 'Native proof must be bound to exact candidate')
    with ZipFile(args.proof) as archive:
        qa.checked_zip(archive)
        report = qa.read_json(archive.read('evidence/results.json'))
        require(report['status'] == 'PASS' and report['step'] == 'complete' and report['errors'] == [],
                'Native archive reports an incomplete result: ' + str(report.get('failure')))
        raw_manifest = archive.read('evidence/fixture-manifest.json')
        manifest = qa.read_json(raw_manifest)
        [fixture] = manifest['figures']
        require(qa.digest(raw_manifest) == report['fixtureManifestSha256'] == MANIFEST_SHA
                and manifest['schema'] == 'SCI142_NATIVE_READ_ASSETS_EXPORT_1' and report['fixtures'] == [fixture]
                and report['selectedCase'] == KEY, 'Unexpected authored fixture')
        environment = qa.check_provenance(archive, report, independent)
        project = qa.windows_path(ntpath.join('projects', KEY), environment['run'])
        opened = report['opens'][KEY]['nativeOpen']
        require(opened['command'] == 'tz_open_document' and opened['responseStatus'] == 200 and opened['responseKind'] == 'ok'
                and opened['requestedDocId'] == opened['responseDocId'] and opened['sourceSha256'] == fixture['sha256']
                and qa.windows_path(opened['responsePath']) == qa.windows_path(KEY + '.tex', project), 'Wrong genuine native Open')
        source = archive.read(f'projects/{KEY}/{KEY}.tex')
        sentinel = archive.read('evidence/sentinel.bin')
        require(qa.digest(source) == fixture['sha256'] and qa.digest(sentinel) == fixture['sentinelSha256'],
                'Authored TeX or sentinel bytes differ')
        for asset in [fixture['unused'], *fixture['assets']]:
            name = asset['file']
            before, after = (archive.read(f'evidence/{name}-{state}') for state in ('before', 'after'))
            require(qa.digest(before) == asset['beforeSha256'] and qa.digest(after) == asset['afterSha256']
                    and before != after == archive.read(f'projects/{KEY}/{name}'), f'{name}: independent disk change differs')
        expected_mutations = [{'asset': asset['id'], 'name': asset['file'], 'from': asset['beforeSha256'],
                               'to': asset['afterSha256'], 'sourceSha256': fixture['sha256'], 'priorBuildOrdinal': ordinal}
                              for ordinal, asset in zip((1, 1, 2, 3), [fixture['unused'], *fixture['assets']], strict=True)]
        require(report['mutations'] == expected_mutations, 'Source edits or resource mutation order differs')
        requests = qa.build_ipc_by_phase(report, PHASE_IDS)
        raw_pdfs, builds = {}, {}
        expected = {asset['file']: asset['beforeSha256'] for asset in fixture['assets']}
        for ordinal, (phase, (ipc, retries)) in enumerate(zip(PHASES, requests, strict=True), 1):
            if ordinal > 1:
                asset = fixture['assets'][ordinal - 2]
                expected[asset['file']] = asset['afterSha256']
            raw_pdfs[phase], builds[phase] = check_build(archive, report, phase, ordinal, ipc, retries, expected, environment, fixture, qa)
        require(len({build['receipt']['id'] for build in builds.values()}) == 4
                and len({build['recorder']['job_directory'] for build in builds.values()}) == 4
                and len({build['revision'] for build in builds.values()}) == 1, 'Expected one source revision and four fresh compile jobs')
        control_target = qa.windows_path('export\\unread-control.pdf', environment['run'])
        control = verify_export(report, 'unread-control', builds['before'], raw_pdfs['before'], control_target, qa)
        require(control['receipt']['response']['kind'] == 'ok' and control['receipt']['response']['value']['ok'] is True
                and archive.read('export/unread-control.pdf') == raw_pdfs['before'], 'Unread table unexpectedly blocked current export')
        exports = {'unread-control': control}
        for prior, asset in zip(PHASES, fixture['assets']):
            name = asset['id']
            target = qa.windows_path('export\\' + name + '-current.pdf', environment['run'])
            bad = verify_export(report, 'stale-' + name, builds[prior], raw_pdfs[prior], target, qa)
            result = bad['receipt']['response']
            require(result['kind'] == 'error' and f'вход сборки `{asset["file"]}` изменился или недоступен' in str(result['value']),
                    f'{name}: genuine Rust guard did not reject the changed read input')
            destination = bad['destination']
            require(archive.read(f'evidence/{name}-sentinel-after-rejection.bin') == sentinel
                    and destination['beforeSha256'] == destination['afterSha256'] == fixture['sentinelSha256']
                    and destination['byteCount'] == len(sentinel) and destination['mtimeMsBefore'] == destination['mtimeMsAfter'],
                    f'{name}: rejected export changed original sentinel bytes or mtime')
            require(bad['visiblePreview']['previousRasterRetained'] is True
                    and 'Показан предыдущий PDF' in bad['visiblePreview']['staleNotice'], f'{name}: previous PDF not retained as stale')
            qa.png_dimensions(archive.read(f'evidence/{KEY}-preview-stale-{name}-screen.png'))
            good = verify_export(report, 'rebuilt-' + name, builds[name], raw_pdfs[name], target, qa)
            result = good['receipt']['response']
            require(result['kind'] == 'ok' and result['status'] == 200 and result['value']['ok'] is True
                    and result['value']['bytes'] == len(raw_pdfs[name])
                    and result['value']['pdfSha256'] == builds[name]['pdf_sha256']
                    and archive.read(f'export/{name}-current.pdf') == raw_pdfs[name],
                    f'{name}: rebuilt native export output differs from current fresh PDF bytes')
            exports[name] = {'refused': bad, 'rebuilt': good}
        return {'status': 'PASS', 'source_commit': independent['source_sha'], 'archive_sha256': qa.digest(args.proof.read_bytes()),
                'platform': {key: environment[key] for key in ('os', 'build', 'webview')}, 'builds': builds,
                'exports': exports, 'visible_pdf_geometry': verify_vectors(raw_pdfs)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--proof', type=Path)
    mode.add_argument('--local-pdfs', type=Path, nargs=4, metavar=('BEFORE', 'TEX', 'DAT', 'PNG'))
    parser.add_argument('--receipt', type=Path)
    parser.add_argument('--expected-commit')
    parser.add_argument('--qa-helper', type=Path)
    args = parser.parse_args()
    if args.proof:
        if not (args.receipt and args.qa_helper and re.fullmatch(r'[0-9a-f]{40}', args.expected_commit or '')):
            parser.error('Native proof requires the separately saved Build receipt, expected exact source SHA and QA helper')
        result = verify(args, load_helper(args.qa_helper))
    else:
        paths = {phase: artifact.read_bytes() for phase, artifact in zip(PHASES, args.local_pdfs, strict=True)}
        result = {'status': 'PASS', 'scope': 'LOCAL_XELATEX_PDF_ONLY', 'visible_pdf_geometry': verify_vectors(paths)}
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
