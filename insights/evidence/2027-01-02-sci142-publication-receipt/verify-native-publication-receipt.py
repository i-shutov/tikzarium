#!/usr/bin/env python3
"""Replay native Publication receipts, destination writes and original PDF derivatives."""
import argparse
import base64
from io import BytesIO
import json
import math
import ntpath
from pathlib import Path
import re
from xml.etree import ElementTree
from zipfile import ZipFile

import pymupdf as pdf
from PIL import Image, ImageChops, ImageStat

ROOT = Path(__file__).resolve().parent
KEY = 'SV-PUB_RECEIPT'
MANIFEST_SHA = 'ff055fd3898725c4daa738aef494501dc0ea27be15f6b9bf74c4d9e6f4d137df'
PHASES = ('before', 'tex')
FRESH = (('fresh-svg', 'svg', None), ('fresh-png300', 'png', 300), ('fresh-png600', 'png', 600))
STALE = (('stale-svg', 'svg', None, 'before', 'tex'), ('stale-png600', 'png', 600, 'tex', 'png'))
XLINK = '{http://www.w3.org/1999/xlink}href'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def open_image(raw):
    with Image.open(BytesIO(raw)) as image:
        require(image.format == 'PNG', 'Expected native PNG')
        image.load()
        return image.convert('RGB'), image.info.get('dpi')


def pdf_image(page):
    raster = page.get_pixmap(dpi=72, colorspace=pdf.csRGB, alpha=False)
    return Image.frombytes('RGB', (raster.width, raster.height), raster.samples)


def compare_reference(image, reference):
    scaled = image.resize(reference.size, Image.Resampling.LANCZOS)
    means = ImageStat.Stat(ImageChops.difference(scaled, reference)).mean
    require(max(means) < 3.0, f'Graphic differs visibly from its source PDF: means={means}')
    return [round(value, 3) for value in means]


def verify_svg(raw, expected, reference):
    require(not re.search(rb'<!DOCTYPE|<!ENTITY', raw, re.I), 'SVG declares external entities')
    doc = ElementTree.fromstring(raw)
    namespace = '{http://www.w3.org/2000/svg}'
    require(doc.tag == namespace + 'svg', 'Native SVG root or namespace differs')
    page = expected['page_bp']
    box = tuple(float(part) for part in re.split(r'[\s,]+', doc.attrib['viewBox'].strip()))
    require(len(box) == 4 and max(abs(left - right) for left, right in zip(box, page, strict=True)) < .05,
            f'SVG viewBox differs from authoritative PDF page: {box} / {page}')
    paths = list(doc.iter(namespace + 'path'))
    blue = []
    for path in paths:
        style = dict(item.strip().split(':', 1) for item in path.attrib.get('style', '').rstrip(';').split(';') if item.strip())
        stroke = path.attrib.get('stroke', style.get('stroke', '')).replace(' ', '').lower()
        if stroke in ('#0000ff', '#00f', 'blue', 'rgb(0,0,255)', 'rgb(0%,0%,100%)'):
            blue.append(path)
    require(len(blue) == 1 and len(paths) > 4, 'Native SVG does not retain the blue table line as actual vector geometry')
    for node in doc.iter():
        require(node.tag not in (namespace + 'script', namespace + 'foreignObject')
                and not any(attr.lower().startswith('on') for attr in node.attrib), 'Unexpected active SVG node')
        for attr in (XLINK, 'href'):
            if attr not in node.attrib:
                continue
            reference_url = node.attrib[attr]
            allowed = reference_url.startswith('#') or (node.tag == namespace + 'image'
                and reference_url.startswith('data:image/png;base64,'))
            require(allowed, 'SVG contains a non-local link')
    [original] = list(doc.iter(namespace + 'image'))
    image_href = original.get(XLINK) or original.get('href')
    require(image_href.startswith('data:image/png;base64,'), 'SVG does not retain the original PNG as local image')
    image_raw = base64.b64decode(''.join(image_href.split(',', 1)[1].split()), validate=True)
    image, _ = open_image(image_raw)
    require(image.size == (4, 4) and set(image.getdata()) == {(255, 0, 0)}, 'SVG changed the figure image')
    with pdf.open(stream=raw, filetype='svg') as svg_doc:
        scored = compare_reference(pdf_image(svg_doc[0]), reference)
        converted = svg_doc.convert_to_pdf()
    with pdf.open(stream=converted, filetype='pdf') as extracted:
        plot = [path for path in extracted[0].get_drawings() if path['color']
                and math.dist(path['color'], (0, 0, 1)) < .001]
        require(len(plot) == 1, 'SVG plot does not survive in vector space')
        [stroke] = plot
        items = stroke['items']
        require(len(items) == 3 and all(item[0] == 'l' for item in items)
                and all(left[-1] == right[1] for left, right in zip(items, items[1:])),
                'SVG does not retain the blue four-point table polyline')
        coords = [tuple(items[0][1]), *(tuple(item[-1]) for item in items)]
        vector_error = max(math.dist(svg_point, pdf_point) for svg_point, pdf_point
                           in zip(coords, expected['blue_plot_bp'], strict=True))
        require(vector_error < .60 and abs(stroke['width'] - .79703) < .02,
                f'SVG blue geometry differs from the original PDF by {vector_error:.4f} bp')
    return {'size_bp': box[2:], 'vector_paths': len(paths), 'blue_plot_paths': len(blue),
            'included_png_rgb': [255, 0, 0], 'reference_mean_channel_error': scored,
            'maximum_blue_plot_vertex_error_bp': round(vector_error, 4), 'blue_stroke_width_bp': round(stroke['width'], 4)}


def verify_png(raw, dpi, expected, reference):
    image, dpi_metadata = open_image(raw)
    page = expected['page_bp']
    exact = tuple(math.ceil(value * dpi / 72) for value in page[2:])
    require(image.size == exact and dpi_metadata and max(abs(sample - dpi) for sample in dpi_metadata) < .02,
            f'PNG dimensions/DPI disagree with native source PDF: {image.size} / {exact} at {dpi_metadata}')
    left, top, right, bottom = expected['image_rect_bp']
    ix, iy = (round(value / 2 * dpi / 72) for value in (left + right, top + bottom))
    require(image.getpixel((ix, iy)) == (255, 0, 0), 'PNG omitted or altered the included original red image')
    return {'dimensions_px': image.size, 'dpi': dpi, 'included_png_rgb': [255, 0, 0],
            'reference_mean_channel_error': compare_reference(image, reference)}


def verify_export(report, key, format_name, dpi, build, ordinal, raw_pdf, target, qa):
    attempt = report['exportChecks'][key]
    ticket, press = attempt['receipt'], attempt['press']
    require(press['trusted'] is True and press['pointerType'] == 'mouse' and press['button'] == 0
            and press['owned'] is True and 0 <= press['x'] < 1440 and 0 <= press['y'] < 900,
            f'{key}: expected real Publication dialog pointer')
    title = 'Экспортировать эталонный векторный SVG' if format_name == 'svg' else f'Экспортировать эталонный PNG ({dpi} DPI)'
    options = ticket['pickerOptions']
    require(ticket == report['exportTraces'][key] and ticket['kind'] == key and ticket['error'] is None
            and ticket['picked'] == ticket['exported'] == 1 and qa.windows_path(ticket['destination']) == target
            and options['title'] == title and options['filters'][0]['extensions'] == [format_name],
            f'{key}: wrong scoped Publication Save/Export route')
    req, receipt = ticket['request'], build['receipt']
    require(req['command'] == 'tz_export_publication_graphic' and qa.windows_path(req['destinationPath']) == target
            and (ticket['format'], ticket['dpi']) == (req['format'], req['dpi']) == (format_name, dpi)
            and req['closureFields']['buildReceiptId'] == receipt['id']
            and req['captureIndex'] == ordinal - 1
            and req['expectedSourceSha256'] == req['builtSourceSha256'] == receipt['sourceSha256']
            and req['pdfEncodedLength'] == 4 * ((len(raw_pdf) + 2) // 3),
            f'{key}: Native Export request bypassed or changed the actual build receipt/PDF/dpi')
    return attempt


def check_vectors(previous, raw_pdfs):
    results = {phase: previous.pdf_snapshot(raw_pdfs[phase], phase) for phase in PHASES}
    original, edited = (results[name] for name in PHASES)
    require(all(original[key] == edited[key] for key in ('page_bp', 'axis_labels', 'unchanged_axes',
            'blue_plot_bp', 'image_rect_bp', 'image_color', 'raster_shape')), 'Changing included label altered unrelated figures')
    require(original['text_label'] == 'HeaderAlpha' and edited['text_label'] == 'HeaderOmega',
            'Real PDF did not read the edited TeX label')
    a, b = original['raster'], edited['raster']
    changed = sum(a[i:i + 3] != b[i:i + 3] for i in range(0, len(a), 3))
    require(changed > 0, 'Rebuild did not change original PDF page pixels')
    return results, changed


def replay(args, previous, qa):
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
                and manifest['schema'] == 'SCI142_NATIVE_PUBLICATION_ASSETS_1' and report['fixtures'] == [fixture]
                and report['selectedCase'] == KEY and fixture['buildCount'] == 2, 'Unexpected authored fixture')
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
        assets = {asset['id']: asset for asset in [fixture['unused'], *fixture['assets']]}
        for key, asset in assets.items():
            filename = asset['file']
            before, after = (archive.read(f'evidence/{filename}-{state}') for state in ('before', 'after'))
            require(qa.digest(before) == asset['beforeSha256'] and qa.digest(after) == asset['afterSha256'] and before != after
                    and archive.read(f'projects/{KEY}/{filename}') == (after if key in ('tex', 'png') else before),
                    f'{filename}: independent disk change differs')
        mutations = [{'asset': asset['id'], 'name': asset['file'], 'from': asset['beforeSha256'], 'to': asset['afterSha256'],
                      'sourceSha256': fixture['sha256'], 'priorBuildOrdinal': ordinal}
                     for ordinal, asset in enumerate((assets['tex'], assets['png']), 1)]
        require(report['mutations'] == mutations, 'Source edits or resource mutation order differs')
        phase_ids = tuple(f'{KEY}-{name}' for name in PHASES)
        requests = qa.build_ipc_by_phase(report, phase_ids)
        expected = {asset['file']: asset['beforeSha256'] for asset in fixture['assets']}
        previous.KEY = KEY
        raw_pdfs, builds = {}, {}
        for ordinal, (phase, (ipc, retries)) in enumerate(zip(PHASES, requests, strict=True), 1):
            if ordinal > 1:
                asset = assets['tex']
                expected[asset['file']] = asset['afterSha256']
            raw_pdfs[phase], builds[phase] = previous.check_build(
                archive, report, phase, ordinal, ipc, retries, expected, environment, fixture, qa)
        require(len({build['receipt']['id'] for build in builds.values()}) == 2
                and len({build['recorder']['job_directory'] for build in builds.values()}) == 2
                and len({build['revision'] for build in builds.values()}) == 1, 'Expected one source revision and two fresh compile jobs')
        vectors, label_delta = check_vectors(previous, raw_pdfs)
        exports = {}
        with pdf.open(stream=raw_pdfs['before'], filetype='pdf') as original:
            reference = pdf_image(original[0])

        for key, fmt, dpi in FRESH:
            filename = f'{key}.{fmt}'
            target = qa.windows_path(ntpath.join('export', filename), environment['run'])
            good = verify_export(report, key, fmt, dpi, builds['before'], 1, raw_pdfs['before'], target, qa)
            result = good['receipt']['response']
            actual = archive.read('evidence/' + filename)
            record = good['destination']
            require(result['kind'] == 'ok' and result['status'] == 200 and result['value']['ok'] is True
                    and qa.windows_path(result['value']['path']) == target and (result['value']['format'], result['value']['dpi']) == (fmt, dpi)
                    and result['value']['bytes'] == record['byteCount'] == len(actual)
                    and result['value']['artifactSha256'] == record['afterSha256'] == qa.digest(actual)
                    and record['beforeSha256'] == fixture['sentinelSha256'], f'{key}: inaccurate actual native derivative outcome')
            require(archive.read(f'export/{filename}') == actual, f'{key}: copied export differs from the native destination')
            qa.png_dimensions(archive.read(f'evidence/{KEY}-{key}-screen.png'))
            geometry = verify_svg(actual, vectors['before'], reference) if fmt == 'svg' else verify_png(actual, dpi, vectors['before'], reference)
            exports[key] = {'attempt': good, 'geometry': geometry}

        for key, fmt, dpi, phase, asset in STALE:
            filename = f'{key}.{fmt}'
            target = qa.windows_path(ntpath.join('export', filename), environment['run'])
            bad = verify_export(report, key, fmt, dpi, builds[phase], PHASES.index(phase) + 1, raw_pdfs[phase], target, qa)
            result, record = bad['receipt']['response'], bad['destination']
            changed = assets[asset]['file']
            require(result['kind'] == 'error' and f'вход сборки `{changed}` изменился или недоступен' in str(result['value']),
                    f'{key}: actual Rust receipt did not reject the changed read input')
            require(archive.read(f'evidence/{key}-sentinel-after-rejection.bin') == sentinel
                    and record['beforeSha256'] == record['afterSha256'] == fixture['sentinelSha256']
                    and record['byteCount'] == len(sentinel) and record['mtimeMsBefore'] == record['mtimeMsAfter'],
                    f'{key}: rejected export changed original sentinel bytes or mtime')
            require(archive.read(f'export/{filename}') == sentinel, f'{key}: final native destination differs from sentinel')
            require(bad['visiblePreview']['previousRasterRetained'] is True
                    and 'Показан предыдущий PDF' in bad['visiblePreview']['staleNotice'],
                    f'{key}: previous PDF not retained as stale')
            qa.png_dimensions(archive.read(f'evidence/{KEY}-{key}-screen.png'))
            qa.png_dimensions(archive.read(f'evidence/{KEY}-preview-{key}-screen.png'))
            exports[key] = {'attempt': bad, 'changed_input': changed}
        require(set(report['exportChecks']) == set(report['exportTraces']) == set(exports), 'Unexpected export attempts')
        return {'status': 'PASS', 'source_commit': independent['source_sha'], 'archive_sha256': qa.digest(args.proof.read_bytes()),
                'platform': {key: environment[key] for key in ('os', 'build', 'webview')}, 'builds': builds,
                'visible_label_change_pixels_144dpi': label_delta, 'exports': exports}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument('--proof', type=Path)
    modes.add_argument('--local', type=Path, nargs=5, metavar=('BEFORE', 'TEX', 'SVG', 'PNG300', 'PNG600'))
    parser.add_argument('--receipt', type=Path)
    parser.add_argument('--expected-commit')
    parser.add_argument('--qa-helper', type=Path,
                        default=ROOT.parent / '2027-01-02-sci142-axis-sequence' / 'verify-sci142-axis-sequence-native.py')
    args = parser.parse_args()
    helper = ROOT.parent / '2027-01-02-sci142-read-assets-export' / 'verify-native-read-assets-export.py'
    import importlib.util
    spec = importlib.util.spec_from_file_location('tex_input_oracle', helper)
    previous = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(previous)
    if args.proof:
        if not (args.receipt and re.fullmatch(r'[0-9a-f]{40}', args.expected_commit or '')):
            parser.error('Native replay requires exact long source SHA and separate original Build receipt')
        qa = previous.load_helper(args.qa_helper)
        result = replay(args, previous, qa)
    else:
        raw = [path.read_bytes() for path in args.local]
        snapshots, label_delta = check_vectors(previous, dict(zip(PHASES, raw[:2], strict=True)))
        with pdf.open(stream=raw[0], filetype='pdf') as original:
            reference = pdf_image(original[0])
        result = {'status': 'PASS', 'scope': 'LOCAL_MEDIA_VALIDATOR', 'label_change_pixels': label_delta,
                  'svg': verify_svg(raw[2], snapshots['before'], reference),
                  'png300': verify_png(raw[3], 300, snapshots['before'], reference),
                  'png600': verify_png(raw[4], 600, snapshots['before'], reference)}
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
