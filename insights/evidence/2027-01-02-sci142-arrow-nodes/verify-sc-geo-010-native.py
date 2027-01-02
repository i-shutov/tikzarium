#!/usr/bin/env python3
"""Independently verify the SC-GEO-010 native polygon and saved source triplet."""

import argparse
import hashlib
import importlib.util
import math
import json
from pathlib import Path
import re
from zipfile import ZipFile

import pymupdf as pdf

KEY = 'SC-GEO-010'
PHASES = ('before', 'edited', 'undo')
SKETCH_PHASES = ('before', 'after-double', 'edited', 'undo-box', 'undo')
BP_PER_CM = 72 / 2.54
TEX_LINE_BP = 0.4 * 72 / 72.27
VECTOR_TOL_BP = 0.02
VERTICES = {'double arrow': 10, 'arrow box': 11}
INK = {'red': ((1, 0, 0), '#ff0000'), 'blue': ((0, 0, 1), '#0000ff')}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_json(data):
    return json.loads(data.decode('utf-8-sig'))


def read_fixture(directory):
    raw_manifest = (directory / 'fixtures.json').read_bytes()
    manifest = read_json(raw_manifest)
    require(manifest['schema'] == 'SCI142_NATIVE_ARROW_NODES_1' and manifest['key'] == KEY,
            'Unexpected fixture')
    require([(entry['shape'], entry['color']) for entry in manifest['shapes']]
            == [('double arrow', 'red'), ('arrow box', 'blue')], 'Different authored shapes or inks')
    require([entry['state'] for entry in manifest['states']] == list(SKETCH_PHASES[:3]),
            'Unexpected expected source states')
    states = {}
    for entry in manifest['states']:
        require(entry['file'] in ('figure.tex', 'expected-after-double.tex', 'expected-edited.tex'),
                'Unexpected test source file')
        data = (directory / 'fixtures' / KEY / entry['file']).read_bytes()
        require(digest(data) == entry['sha256'] and b'\r\n' in data
                and b'\n' not in data.replace(b'\r\n', b''), 'Fixture/source manifest mismatch')
        states[entry['state']] = data
    for before, after, shape in zip(SKETCH_PHASES, SKETCH_PHASES[1:], manifest['shapes']):
        patch = shape['patch']
        a, b = patch['sourceByteSpan']
        initial = states[before]
        require(initial[a:b] == patch['old'].encode()
                and states[after] == initial[:a] + patch['new'].encode() + initial[b:],
                'Unexpected bytes changed in the expected fixture patch')
        positions = [shape['initialCenterCm'], shape['editedCenterCm']]
        require([[float(value.removesuffix('cm')) for value in patch[key][1:-1].split(',')] for key in ('old', 'new')] == positions
                and [b - a for a, b in zip(*positions)] == shape['deltaCm'], 'Unexpected authored drag coordinates')
    states['undo-box'] = states['after-double']
    states['undo'] = states['before']
    return raw_manifest, manifest, states


def polygon(path, expected_count, label):
    items = path['items']
    require(len(items) == expected_count and all(item[0] == 'l' for item in items),
            f'{label}: expected {expected_count} original vector line segments')
    for item, following in zip(items, items[1:] + items[:1]):
        require(item[2] == following[1], f'{label}: vector polygon is disconnected or open')
    return [tuple(item[1]) for item in items]


def point_error(first, second):
    return max(math.dist(a, b) for a, b in zip(first, second, strict=True))


def best_ring_error(first_cm, second_cm):
    """Allow different start vertices or winding without losing cyclic topology."""
    require(len(first_cm) == len(second_cm) and len(first_cm) >= 3, 'Polygon vertex count differs')
    return min(point_error(first_cm, ring[i:] + ring[:i])
               for ring in (second_cm, second_cm[::-1]) for i in range(len(ring))) * BP_PER_CM


def css_ink(color, shape):
    normalized = color.replace(' ', '').lower()
    rgb, hexa = INK[shape['color']]
    rgb_string = 'rgb(' + ','.join(str(int(c * 255)) for c in rgb) + ')'
    return normalized in (shape['color'], hexa, rgb_string)


def sketch_shapes(sketch, manifest):
    require(set(sketch) == set(SKETCH_PHASES), 'Expected five measured Sketch states')
    result = {}
    for phase in SKETCH_PHASES:
        entries = sketch[phase]['shapes']
        require(len(entries) == len(manifest['shapes']), f'{phase}: wrong number of SVG polygons')
        result[phase] = {}
        for entry, shape in zip(entries, manifest['shapes'], strict=True):
            name = shape['shape']
            require(all(entry[key] == shape[key] for key in ('shape', 'line', 'statementId')),
                    f'{phase}: SVG node identity differs')
            require(css_ink(entry.get('fill', entry['color']), shape), f'{phase}: SVG fill differs for {name}')
            if 'stroke' in entry:
                require((css_ink(entry['stroke'], shape) or entry['stroke'] == 'var(--tz-link)'), f'{phase}: SVG stroke differs for {name}')
            if 'strokeWidthCm' in entry:
                require(abs(entry['strokeWidthCm'] * BP_PER_CM - TEX_LINE_BP) <= 0.005,
                        f'{phase}: SVG stroke width differs for {name}')
            vertices = entry['verticesCm']
            require(len(vertices) == VERTICES[name] and all(len(point) == 2 and all(math.isfinite(v) for v in point)
                    for point in vertices), f'{phase}: invalid {name} vertices')
            result[phase][name] = vertices
    return result


def moved(vertices, displacement):
    dx, dy = displacement
    return [[x + dx, y + dy] for x, y in vertices]


def verify_motion(by_phase, manifest, device):
    controls = {}
    for phase, observed in by_phase.items():
        controls[phase] = {}
        for index, shape in enumerate(manifest['shapes']):
            name = shape['shape']
            has_moved = phase == 'edited' or (index == 0 and phase in ('after-double', 'undo-box'))
            expected_delta = shape['deltaCm'] if has_moved else [0, 0]
            baseline = by_phase['before'][name]
            error = best_ring_error(moved(baseline, expected_delta), observed[name])
            require(error <= VECTOR_TOL_BP,
                    f'{phase}: {device} {name} translation/rigidity error {error:.6f} bp')
            controls[phase][name] = {'delta_cm': expected_delta, 'max_error_bp': error}
    return controls


def pdf_polygons(raw, manifest, phase):
    with pdf.open(stream=raw, filetype='pdf') as doc:
        require(len(doc) == 1 and doc[0].rotation == 0 and 'dvipdfmx' in doc.metadata['producer'].lower()
                and (doc.metadata['creator'] or '').strip().startswith('XeTeX output '),
                f'{phase}: expected one upright XeLaTeX/dvipdfmx page')
        page = doc[0]
        require(page.get_image_info() == [], f'{phase}: unexpected image in vector fixture')
        drawings = page.get_drawings()
        require(len(drawings) == 3, f'{phase}: expected frame, double arrow and arrow box vector paths')
        frame, *drawings = drawings
        require(frame['color'] == (0, 1, 0) and frame['fill'] is None and frame['type'] == 's'
                and abs(frame['width'] - 0.3 * 72 / 72.27) < 0.005, f'{phase}: calibration frame ink/width changed')
        corners = polygon(frame, 4, phase + ' calibration frame')
        (min_x, min_y), (max_x, max_y) = manifest['frame']['minCm'], manifest['frame']['maxCm']
        rect = frame['rect']
        require(set(corners) == {(x, y) for x in (rect.x0, rect.x1) for y in (rect.y0, rect.y1)}
                and abs(rect.width - (max_x - min_x) * BP_PER_CM) <= VECTOR_TOL_BP
                and abs(rect.height - (max_y - min_y) * BP_PER_CM) <= VECTOR_TOL_BP,
                f'{phase}: wrong calibration frame geometry or scale')
        sx, sy = rect.width / (max_x - min_x), rect.height / (max_y - min_y)
        vertices, widths = {}, {}
        for shape, path in zip(manifest['shapes'], drawings, strict=True):
            name, rgb = shape['shape'], INK[shape['color']][0]
            require(path['color'] == path['fill'] == rgb and path['type'] == 'fs'
                    and abs(path['width'] - TEX_LINE_BP) <= 0.005 and path['dashes'] == '[] 0',
                    f'{phase}: wrong {name} PDF stroke/fill or nominal line width')
            vertices[name] = [[min_x + (x - rect.x0) / sx, min_y + (rect.y1 - y) / sy]
                              for x, y in polygon(path, VERTICES[name], f'{phase} {name}')]
            widths[name] = path['width']
        pixmap = page.get_pixmap(dpi=144, colorspace=pdf.csRGB, alpha=False)
        return {'vertices_cm': vertices, 'stroke_width_bp': widths, 'frame_bp': list(rect),
                'raster_size': [pixmap.width, pixmap.height], 'raster': pixmap.samples}


def verify_contours(raw_pdfs, sketch, manifest):
    svg = sketch_shapes(sketch, manifest)
    sketch_motion = verify_motion(svg, manifest, 'Sketch')
    phases, pdf_vertices = {}, {}
    for phase in PHASES:
        result = pdf_polygons(raw_pdfs[phase], manifest, phase)
        pdf_vertices[phase] = result['vertices_cm']
        report = {key: value for key, value in result.items() if key != 'raster'}
        report['raster_sha256'] = digest(result['raster'])
        report['contour_max_error_bp'] = {}
        for name, points in result['vertices_cm'].items():
            error = best_ring_error(svg[phase][name], points)
            require(error <= VECTOR_TOL_BP, f'{phase}: Sketch/PDF {name} contour error {error:.6f} bp')
            report['contour_max_error_bp'][name] = error
        phases[phase] = report
    require(phases['before']['raster_size'] == phases['edited']['raster_size'] == phases['undo']['raster_size']
            and phases['before']['raster_sha256'] == phases['undo']['raster_sha256']
            and phases['before']['raster_sha256'] != phases['edited']['raster_sha256'],
            'Independent PDF pixels did not change and return to baseline')
    return {'tolerance_bp': VECTOR_TOL_BP, 'raster_dpi': 144, 'pdf': phases, 'sketch_motion': sketch_motion,
            'pdf_motion': verify_motion(pdf_vertices, manifest, 'PDF')}


def load_helper(path):
    spec = importlib.util.spec_from_file_location('axis_evidence', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def verify_sketch_snapshot(snapshot, phase, manifest):
    frame = snapshot['frame']
    left, bottom = manifest['frame']['minCm']
    right, top = manifest['frame']['maxCm']
    require(frame['statementId'] == manifest['frame']['statementId'] and snapshot['rasterImages'] == 0
            and frame['sourceBoundsCm'] == [left, bottom, right, top], f'{phase}: SVG calibration or vector scene missing')
    x0, y0, width, height = frame['svgBox']
    a, b, c, d, e, f = frame['screenMatrix']
    require(all(math.isfinite(v) for v in (a, b, c, d, e, f, x0, y0, width, height))
            and a > 0 and d > 0 and width > 0 and height > 0 and abs(b) + abs(c) < 1e-8
            and abs(width / height - (right - left) / (top - bottom)) < 1e-5,
            f'{phase}: unexpected SVG registration transform')
    def to_screen(x, y):
        u = x0 + (x - left) * width / (right - left)
        v = y0 + (top - y) * height / (top - bottom)
        return [a * u + e, d * v + f]
    require(point_error(frame['clientCorners'], [to_screen(left, bottom), to_screen(right, top)]) < .001,
            f'{phase}: recorded frame corners differ from SVG matrix')
    for index, (shape, observed) in enumerate(zip(manifest['shapes'], snapshot['shapes'], strict=True)):
        name = shape['shape']
        moved_this = phase == 'edited' or (index == 0 and phase in ('after-double', 'undo-box'))
        center = shape['editedCenterCm'] if moved_this else shape['initialCenterCm']
        require(observed['centerCm'] == center and math.dist(observed['centerClient'], to_screen(*center)) < .001
                and observed['centerHitsPolygon'] is True and observed['pointerEvents'] == 'fill'
                and observed['draggable'] is True, f'{phase}: {name} visible SVG hit area differs')
        raw = [[float(v) for v in point.split(',')] for point in observed['svgPoints'].split()]
        observed_cm = [[left + (x - x0) * (right - left) / width, top - (y - y0) * (top - bottom) / height]
                       for x, y in raw]
        require(point_error(observed_cm, observed['verticesCm']) < .00002,
                f'{phase}: {name} coordinates do not match the recorded SVG vertices')
        if observed['stroke'] != 'var(--tz-link)':
            stroke_width_bp = observed['svgStrokeWidth'] * (right - left) / width * BP_PER_CM
            require(abs(stroke_width_bp - TEX_LINE_BP) <= .005, f'{phase}: {name} SVG nominal stroke width differs')
    return to_screen


def verify_pointer(operation, shape, from_client, to_client=None):
    events = operation['events']
    require(math.dist(from_client, operation['fromClient']) < .001 and (operation['toClient'] is None
            if to_client is None else math.dist(to_client, operation['toClient']) < .001),
            f'{shape["shape"]}: pointer endpoints do not match the registered source coordinates')
    presses = [event for event in events if event['type'] == 'pointerdown']
    releases = [event for event in events if event['type'] == 'pointerup']
    moves = [event for event in events if event['type'] == 'pointermove']
    require(len(presses) == len(releases) == 1 and len(events) == len(moves) + 2
            and presses[0] == events[0] and releases[0] == events[-1]
            and (len(moves) >= 2 if to_client is not None else not moves),
            f'{shape["shape"]}: wrong pointer sequence')
    first, last = presses[0], releases[0]
    require(first['hitExpectedPolygon'] is True and first['targetStatementId'] == shape['statementId']
            and last['buttons'] == 0 and all(event['buttons'] == 1 for event in events[:-1])
            and all(event['trusted'] is True and event['pointerType'] == 'mouse'
                    and event['pointerId'] == first['pointerId'] for event in events)
            and math.dist((first['x'], first['y']), from_client) <= 1.5
            and math.dist((last['x'], last['y']), to_client if to_client is not None else from_client) <= 1.5,
            f'{shape["shape"]}: native trusted SVG pointer ownership/release differs')
    selection = operation['selection']
    require(all(selection[key] == shape[key] for key in ('shape', 'line', 'statementId'))
            and selection['selectedStroke'] == 'var(--tz-link)'
            and re.fullmatch(rf'Стр\.\s*{shape["line"]}', selection['inspectorLineButton']) is not None,
            f'{shape["shape"]}: Inspector line or selected polygon differs')


def verify_transactions(archive, report, manifest, states):
    transforms = {}
    for phase in SKETCH_PHASES:
        screenshot = archive.read(f'evidence/{KEY}-{phase}-sketch-screen.png')
        require(screenshot.startswith(b'\x89PNG\r\n\x1a\n'), f'{phase}: original native Sketch screenshot missing')
        transforms[phase] = verify_sketch_snapshot(report['sketchByPhase'][phase], phase, manifest)
    gestures = report['dragGestures']
    require(len(gestures) == 2, 'Expected exactly two original trusted selections and drags')
    for index, (gesture, shape) in enumerate(zip(gestures, manifest['shapes'], strict=True)):
        before, after = SKETCH_PHASES[index:index + 2]
        require(all(gesture[key] == shape[key] for key in ('shape', 'line', 'statementId'))
                and gesture['expectedDeltaCm'] == shape['deltaCm']
                and gesture['previousSourceSha256'] == digest(states[before])
                and gesture['nextSourceSha256'] == digest(states[after]), f'{shape["shape"]}: native drag source receipt differs')
        origin = transforms[before](*shape['initialCenterCm'])
        destination = transforms[before](*shape['editedCenterCm'])
        require(math.dist(origin, destination) >= 8, f'{shape["shape"]}: native drag has insufficient pointer travel')
        verify_pointer(gesture['pick'], shape, origin)
        verify_pointer(gesture['gesture'], shape, origin, destination)
        screenshot = archive.read(f'evidence/{KEY}-picked-{index}-screen.png')
        require(screenshot.startswith(b'\x89PNG\r\n\x1a\n'), f'{shape["shape"]}: native selection frame missing')
    expected_undo = []
    for ordinal, (shape, phase, suffix) in enumerate(zip(reversed(manifest['shapes']), ('after-double', 'before'),
                                                        ('box', 'double'), strict=True), 1):
        snapshot = f'{KEY}-undo-{suffix}.tex'
        require(archive.read(f'evidence/{snapshot}') == states[phase],
                f'{shape["shape"]}: saved Undo bytes are not identical to the expected source state')
        expected_undo.append({'ordinal': ordinal, 'shape': shape['shape'], 'state': phase,
                              'sha256': digest(states[phase]), 'snapshot': snapshot})
    require(report['undoStates'] == expected_undo and report['phases'][f'{KEY}-undo']['undoCount'] == 2
            and report['phases'][f'{KEY}-edited']['moveCount'] == 2, 'Unexpected Undo or move count')
    return gestures, expected_undo


def native(archive_path, receipt, helper, raw_manifest, manifest, states):
    with ZipFile(archive_path) as archive:
        helper.checked_zip(archive)
        report = read_json(archive.read('evidence/results.json'))
        require(report['status'] == 'PASS' and report['step'] == 'complete' and report['errors'] == [],
                f'Incomplete native result: {report.get("failure")}')
        require(report['fixtures'] == [manifest] and report['fixtureManifestSha256'] == digest(raw_manifest)
                and archive.read('evidence/fixture-manifest.json') == raw_manifest, 'Wrong fixture metadata')
        environment = helper.check_provenance(archive, report, helper.checked_receipt(receipt.read_bytes()))
        opened = helper.verify_staged_picker(report['opens'][KEY], report['pickerTraces'][KEY], environment,
                                             {'key': KEY, 'sha256': digest(states['before'])})
        require(archive.read(f'projects/{KEY}/{KEY}.tex') == states['before'], 'Final saved source was not restored')
        phase_ids = [f'{KEY}-{phase}' for phase in PHASES]
        require(set(report['phases']) == set(phase_ids), 'Unexpected native builds')
        builds = {}
        raw_pdfs = {}
        for ordinal, (phase, phase_id, (ipc, retries)) in enumerate(zip(
                PHASES, phase_ids, helper.build_ipc_by_phase(report, phase_ids), strict=True), 1):
            build = report['phases'][phase_id]
            require(build['buildOrdinal'] == ordinal, f'{phase_id}: unexpected native Build ordinal')
            builds[phase] = {**helper.verify_build(archive, phase, build, states[phase], ipc, environment, manifest),
                             'build_retries': retries}
            raw_pdfs[phase] = archive.read(f'evidence/{phase_id}.pdf')
        revisions = [builds[phase]['revision'] for phase in PHASES]
        require(revisions[0] == revisions[2] == revisions[1] - 2, 'Unexpected drag/Undo source transaction count')
        require(len({builds[phase]['recorder']['job_directory'] for phase in PHASES}) == 3,
                'Build did not have unique isolated recorder jobs')
        require(builds['before']['raster_sha256'] == builds['undo']['raster_sha256'] != builds['edited']['raster_sha256'],
                'Native Studio preview did not change and recover')
        gestures, undo = verify_transactions(archive, report, manifest, states)
        return {'status': 'PASS', 'scope': 'NATIVE_WIN11_WEBVIEW2_SC_GEO_010', 'archive_sha256': digest(archive_path.read_bytes()),
                'source_commit': report['sourceSha'], 'platform': {k: environment[k] for k in ('os', 'build', 'webview')},
                'open': opened, 'builds': builds, 'source_revisions': revisions, 'native_drag': gestures, 'native_undo': undo,
                'vectors': verify_contours(raw_pdfs, report['sketchByPhase'], manifest)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fixture', type=Path, required=True, help='Directory with harness fixtures.json and fixtures/')
    parser.add_argument('--native-proof', type=Path)
    parser.add_argument('--receipt', type=Path)
    parser.add_argument('--qa-helper', type=Path, help='Previous axis-sequence independent provenance verifier')
    parser.add_argument('--local-pdfs', type=Path, nargs=3, metavar=('BEFORE', 'EDITED', 'UNDO'))
    parser.add_argument('--local-sketch', type=Path)
    args = parser.parse_args()
    raw_manifest, manifest, states = read_fixture(args.fixture)
    if args.native_proof and args.receipt and args.qa_helper and not (args.local_pdfs or args.local_sketch):
        result = native(args.native_proof, args.receipt, load_helper(args.qa_helper), raw_manifest, manifest, states)
    elif args.local_pdfs and args.local_sketch and not (args.native_proof or args.receipt or args.qa_helper):
        raw_pdfs = {phase: path.read_bytes() for phase, path in zip(PHASES, args.local_pdfs, strict=True)}
        result = {'status': 'PASS', 'scope': 'LOCAL_XELATEX_AND_REACT_SSR_SC_GEO_010',
                  'vectors': verify_contours(raw_pdfs, read_json(args.local_sketch.read_bytes()), manifest)}
    else:
        parser.error('Supply native proof + receipt + QA helper, or local PDFs + local Sketch JSON')
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
