#!/usr/bin/env python3
"""Verify native AK-F20_2 source transactions and projected Sketch/PDF vectors."""

import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
from zipfile import ZipFile

import pymupdf as pdf
from io import BytesIO
from PIL import Image

KEY = 'AK-F20_2'
PHASES = ('before', 'edited', 'undo')
COUNTS = {'before': 23, 'edited': 17, 'undo': 23}
CANONICAL_SOURCE_SHA = '14a42c679ad3efba3ac1a6b7e5e5413ba376a63d0f36142d44d6d425e0cc19d4'
OLD_ZIP_SHA = '00da71770d98b0f1c126edddc58bb121acc73229cd4a3e677d03ded0a3a55cbe'
OLD_REVIEW_SHA = 'f9ab365b3b7163a8c3190731a76652ce38a86aeeb1e0e09c4e389e027ef18d37'
MANIFEST_SHA = '00d34c2008f20b734cd6f25a104390515bdf58271db81dc795394e144d979690'
OLD_COMMIT = 'cae40ebc540161d88422341dd873b3e538e90765'
BP_PER_CM = 72 / 2.54
UNIT_CM = .016
TOL_BP = .025
POINTS = ((440, 389), (504, 529), (604, 478), (543, 463), (468, 427))
CLIP_SOURCE = (('l', POINTS[0], POINTS[1]), ('l', POINTS[1], POINTS[2]),
               ('c', POINTS[2], POINTS[3], POINTS[4], POINTS[0]))
CLIP_ID = 'stmt-19'
SEAM_SOURCE = (POINTS[0], POINTS[1])
BRUSH_WIDTH_BP = .51 * 72 / 72.27


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read_json(raw):
    return json.loads(raw.decode('utf-8-sig'))


def load_helper(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read_fixture(directory, canonical):
    source = canonical.read_bytes()
    require(sha(source) == CANONICAL_SOURCE_SHA, 'Canonical AK-F20_2 source SHA differs')
    marker = b'\\foreach \\i in {1,...,23} '
    require(source.count(marker) == 1, 'Expected one authored foreach range')
    edited = source.replace(marker, b'\\foreach \\i in {1,...,17} ')
    raw_manifest = (directory / 'fixtures.json').read_bytes()
    require(sha(raw_manifest) == MANIFEST_SHA, 'Unexpected authored harness fixture manifest SHA')
    manifest = read_json(raw_manifest)
    require(manifest['schema'] == 'SCI142_NATIVE_AKF202_PROJECTION_1' and manifest['sourceKind'] == 'canonical_r4',
            'Unexpected canonical fixture schema')
    [figure] = manifest['figures']
    require(figure['key'] == KEY and figure['sha256'] == sha(source)
            and figure['editedSha256'] == sha(edited), 'Unexpected manifest or byte patch')
    require((directory / 'fixtures' / KEY / 'figure.tex').read_bytes() == source, 'Staged copy must be canonical unchanged source')
    require((directory / 'fixtures' / KEY / 'expected-edited.tex').read_bytes() == edited,
            'Expected edited fixture does not change just the bound 23 → 17')
    for phase in (source, edited):
        lines = phase.splitlines(keepends=True)
        for fragment in figure['fragments']:
            require(sha(b''.join(lines[fragment['first'] - 1:fragment['last']])) == fragment['sha256'],
                    'Authored cubic clip or unchanged /24 loop formulas differ')
    return raw_manifest, figure, {'before': source, 'edited': edited, 'undo': source}


def normalize_segments(items):
    return tuple((item[0], *(tuple(vertex) if isinstance(vertex, (pdf.Point, pdf.Rect, pdf.Quad)) else vertex
                              for vertex in item[1:])) for item in items)


def compare_points(first, second, label, tolerance=TOL_BP):
    require(len(first) == len(second), f'{label}: point count differs')
    error = max((math.dist(a, b) for a, b in zip(first, second, strict=True)), default=0)
    require(error <= tolerance, f'{label}: point delta {error:.6f} exceeds tolerance {tolerance:.6f}')
    return error


def compare_segments(first, second, label, tolerance=TOL_BP):
    require(len(first) == len(second), f'{label}: vector segment count differs')
    errors = []
    for observed, expected in zip(first, second, strict=True):
        require(observed[0] == expected[0], f'{label}: vector operation order differs')
        errors.append(compare_points(observed[1:], expected[1:], label, tolerance))
    return max(errors, default=0)


def expected_hatch(value):
    t = value / 24
    return ((440 + 64 * t, 389 + 140 * t), (440 + 164 * t, 389 + 178 * t - 89 * t * t))


def source_to_cm(pt, units=(UNIT_CM, -UNIT_CM)):
    return (pt[0] * units[0], pt[1] * units[1])


def world_clip(units=(UNIT_CM, -UNIT_CM)):
    return tuple((op, *(source_to_cm(point, units) for point in points)) for op, *points in CLIP_SOURCE)


def vector_mark(path):
    return {key: path.get(key) for key in ('type', 'level', 'color', 'fill', 'width', 'lineCap', 'lineJoin', 'dashes',
                                           'even_odd', 'closePath', 'stroke_opacity', 'fill_opacity')}


def pdf_snapshot(raw, phase):
    require(raw.startswith(b'%PDF-') and b'%%EOF' in raw[-1024:], f'{phase}: incomplete original PDF')
    with pdf.open(stream=raw, filetype='pdf') as doc:
        require(len(doc) == 1 and doc[0].rotation == 0 and (doc.metadata['creator'] or '').strip().startswith('XeTeX output ')
                and 'dvipdfmx' in (doc.metadata['producer'] or '').lower(), f'{phase}: expected one native upright XeLaTeX PDF')
        page = doc[0]
        require(not page.get_image_info(), f'{phase}: unexpected image superseding scientific vectors')
        drawings = page.get_drawings(extended=True)
        candidates = [i for i, shape in enumerate(drawings) if shape['type'] == 'clip']
        require(len(candidates) == 1, f'{phase}: expected exactly one original compound cubic clip')
        [clip_idx] = candidates
        clip = drawings[clip_idx]
        require(clip['level'] == 0 and clip['even_odd'] is False, f'{phase}: PDF clip scope or winding differs')
        segments = normalize_segments(clip['items'])
        require([entry[0] for entry in segments] == ['l', 'l', 'c'] and segments[-1][-1] == segments[0][1]
                and segments[0][2] == segments[1][1] and segments[1][2] == segments[2][1],
                f'{phase}: expected two lines and closed terminal cubic')
        after = drawings[clip_idx + 1:]
        first_outside = next((i for i, shape in enumerate(after) if shape['level'] == 0), len(after))
        hatches = after[:first_outside]
        require(len(hatches) == COUNTS[phase] and len(after) > first_outside and all(f['level'] == 0 for f in after[first_outside:]),
                f'{phase}: expected {COUNTS[phase]} actual clipped PDF strokes, observed {len(hatches)}')
        ordered = []
        seam = after[first_outside]
        for path in [*hatches, seam]:
            require(path['type'] == 's' and path['color'] == (0, 0, 0) and path['fill'] is None
                    and abs(path['width'] - BRUSH_WIDTH_BP) < .005 and path['dashes'] == '[] 0'
                    and len(path['items']) == 1 and path['items'][0][0] == 'l',
                    f'{phase}: hatch/seam is not a continuous black literal-width vector stroke')
            ordered.append(normalize_segments(path['items'])[0])
        strokes = ordered[:-1]
        require(all(a[1][1] < b[1][1] for a, b in zip(strokes, strokes[1:])),
                f'{phase}: hatch draw order does not follow the original seam index')
        separate_seam = ordered[-1]
        require(separate_seam == segments[0], f'{phase}: border seam is not coincident with first clip edge')
        apex, base = segments[0][1:]
        x_scale_cm = (base[0] - apex[0]) / (64 * UNIT_CM)
        y_scale_cm = (base[1] - apex[1]) / (140 * UNIT_CM)
        require(abs(x_scale_cm - BP_PER_CM) <= .03 and abs(y_scale_cm - BP_PER_CM) <= .03
                and abs(x_scale_cm - y_scale_cm) < .005, f'{phase}: PDF basis scale or reflection differs')
        def to_pdf_cm(p):
            return (apex[0] + (p[0] - 440 * UNIT_CM) * x_scale_cm,
                    apex[1] - (p[1] + 389 * UNIT_CM) * y_scale_cm)
        modeled = tuple((op, *(to_pdf_cm(point) for point in points)) for op, *points in world_clip())
        curve_error = compare_segments(segments, modeled, f'{phase} cubic clip')
        modeled = tuple(('l', *(to_pdf_cm(source_to_cm(point)) for point in expected_hatch(i)))
                        for i in range(1, COUNTS[phase] + 1))
        hatch_error = compare_segments(strokes, modeled, f'{phase} sequential hatch endpoints')
        raster = page.get_pixmap(dpi=144, colorspace=pdf.csRGB, alpha=False)
        return {'sha256': sha(raw), 'size_bp': (page.rect.width, page.rect.height), 'clip': segments,
                'seam': separate_seam, 'hatch_strokes': strokes, 'clip_scope_level': clip['level'],
                'seam_scope_level': seam['level'], 'original_clip_scissor_bp': tuple(clip['scissor']),
                'remaining_vectors': [(vector_mark(path), normalize_segments(path['items']))
                                      for path in drawings[:clip_idx] + after[first_outside:]],
                'text': page.get_text(), 'raster_size': (raster.width, raster.height), 'raster': raster.samples,
                'pdf_apex': apex, 'basis_scale_bp_per_cm': (x_scale_cm, y_scale_cm),
                'max_theoretical_curve_error_bp': curve_error, 'max_theoretical_hatch_error_bp': hatch_error}


def historical(archive_path, baseline_path):
    raw_archive = archive_path.read_bytes()
    raw_record = baseline_path.read_bytes()
    require(sha(raw_archive) == OLD_ZIP_SHA and sha(raw_record) == OLD_REVIEW_SHA, 'Unexpected historical source proof or baseline JSON')
    record = read_json(raw_record)
    require(record['source_commit'] == OLD_COMMIT and record['archive_sha256'] == OLD_ZIP_SHA, 'Old provenance differs')
    snapshots = {}
    with ZipFile(archive_path) as archive:
        require(archive.testzip() is None, 'Read-only historic archive has a CRC failure')
        for phase in PHASES:
            raw = archive.read(f'evidence/{KEY}-{phase}.pdf')
            archived = record['stages'][phase]
            require(sha(raw) == archived['sha256'], f'{phase}: old PDF digest differs from vector baseline')
            snapshot = pdf_snapshot(raw, phase)
            require(json.loads(json.dumps(snapshot['clip'])) == archived['clip']
                    and json.loads(json.dumps([[snapshot['seam']]])) == archived['seam']
                    and len(snapshot['hatch_strokes']) == archived['hatch_count'], f'{phase}: old vector receipt differs')
            snapshots[phase] = snapshot
    return snapshots


def compare_remaining(first, second, label):
    require(len(first) == len(second), f'{label}: unrelated vector object count changed')
    error = 0
    for (first_style, first_items), (second_style, second_items) in zip(first, second, strict=True):
        require(first_style == second_style, f'{label}: unrelated original vector style changed')
        error = max(error, compare_segments(first_items, second_items, label))
    return error


def verify_pdf_triplet(raws, old):
    snapshots = {phase: pdf_snapshot(raws[phase], phase) for phase in PHASES}
    before, edited, undo = (snapshots[phase] for phase in PHASES)
    require(before['clip'] == edited['clip'] == undo['clip'] and before['seam'] == edited['seam'] == undo['seam'],
            'Authoritative cubic clip or separate seam changed after the range-only edit')
    require(before['hatch_strokes'][:17] == edited['hatch_strokes'] and before['hatch_strokes'] == undo['hatch_strokes'],
            'Changed surviving 17 hatch endpoints or failed exact original hatch recovery')
    require(before['remaining_vectors'] == edited['remaining_vectors'] == undo['remaining_vectors']
            and before['text'] == edited['text'] == undo['text'], 'Unrelated original vector objects or labels changed')
    require(before['raster_size'] == edited['raster_size'] == undo['raster_size']
            and before['raster'] == undo['raster'] and before['raster'] != edited['raster'],
            'Independent 144 dpi native PDF raster did not change and return to the exact baseline')
    deltas = {}
    for phase in PHASES:
        current, previous = snapshots[phase], old[phase]
        require(compare_points([current['size_bp']], [previous['size_bp']], phase + ' PDF page') <= TOL_BP
                and current['text'] == previous['text'], f'{phase}: historical page size or labels changed')
        deltas[phase] = {
            'clip_bp': compare_segments(current['clip'], previous['clip'], phase + ' archived clip'),
            'seam_bp': compare_segments([current['seam']], [previous['seam']], phase + ' archived seam'),
            'hatches_bp': compare_segments(current['hatch_strokes'], previous['hatch_strokes'], phase + ' archived strokes'),
            'remaining_bp': compare_remaining(current['remaining_vectors'], previous['remaining_vectors'], phase + ' archived remainder'),
            'historical_raster_exact': current['raster'] == previous['raster'],
        }
    count = sum(before['raster'][i:i + 3] != edited['raster'][i:i + 3] for i in range(0, len(before['raster']), 3))
    return snapshots, {'hatch_counts': [COUNTS[phase] for phase in PHASES], 'first_17_strokes_equal': True,
                       'clip_and_unclipped_seam_equal': True, 'remaining_vectors_equal': True,
                       'independent_raster': {'dpi': 144, 'size': before['raster_size'], 'edited_changed_pixels': count,
                                              'undo_changed_pixels': 0}, 'historical_geometry_max_error': deltas}


def export_pdf(snapshots):
    return {phase: {**{k: v for k, v in snapshots[phase].items() if k not in ('raster', 'remaining_vectors')},
                    'raster_sha256': sha(snapshots[phase]['raster']),
                    'remaining_vector_count': len(snapshots[phase]['remaining_vectors'])} for phase in PHASES}


def expected_pdf_from_cm(snapshot, point):
    ax, ay = snapshot['pdf_apex']
    origin_x, origin_y = source_to_cm(POINTS[0], calibrated_world_units(snapshot))
    return (ax + (point[0] - origin_x) * BP_PER_CM, ay - (point[1] - origin_y) * BP_PER_CM)


def calibrated_world_units(snapshot):
    sx, sy = snapshot['basis_scale_bp_per_cm']
    return (UNIT_CM * sx / BP_PER_CM, -UNIT_CM * sy / BP_PER_CM)


def verify_open(report, environment, manifest, qa):
    operation = report['opens'][KEY]
    actual = operation['nativeOpen']
    ticket = report['pickerTraces'][KEY]
    require(report['openMethod'] == operation['method'] == 'staged-picker-path-only'
            and operation['pickerCommand'] == 'plugin:dialog|open' and operation['studioPid'] == environment['pid']
            and operation['injectedPickerResults'] == operation['observedNativeOpens'] == 1 and operation['error'] is None
            and ticket == {'expectedPath': operation['stagedPath'], 'picked': 1, 'opened': 1,
                           'receipt': actual, 'error': None}, 'Expected one staged file input and real Rust Open')
    require(actual['command'] == 'tz_open_document' and actual['responseStatus'] == 200 and actual['responseKind'] == 'ok'
            and actual['requestedDocId'] == actual['responseDocId'] and actual['requestedDocId']
            and actual['filename'] == KEY + '.tex' and actual['sourceSha256'] == manifest['sha256']
            and actual['lineEnding'] == 'LF', 'Real Rust Open does not identify the canonical LF source')
    expected = qa.windows_path('projects\\' + KEY + '\\' + KEY + '.tex', environment['run'])
    require(all(qa.windows_path(path) == expected for path in (operation['stagedPath'], actual['requestedPath'],
                                                                actual['responsePath'])), 'Native Open used a different file')
    return operation


def verify_preview_rasters(archive, report, qa):
    images = [archive.read(f'evidence/{KEY}-{phase}.png') for phase in PHASES]
    require(images[0] == images[2] != images[1], 'Native preview PNG did not change and return to the original')
    (extent, before), (new_extent, edited), (undo_extent, undo) = map(qa.read_png_pixels, images)
    require(extent == new_extent == undo_extent and before == undo, 'Native preview extent or Undo pixels differ')
    changed = sum(before[i:i + 3] != edited[i:i + 3] for i in range(0, len(before), 3))
    require(changed > 0, 'No native preview pixels changed')
    for phase, count in (('edited', changed), ('undo', 0)):
        require(report['phases'][f'{KEY}-{phase}']['rasterDelta'] == {
                    'width': extent[0], 'height': extent[1], 'changedPixels': count,
                }, f'{phase}: native preview pixel report differs from independently decoded PNGs')
    return {'size': extent, 'edited_changed_pixels': changed, 'undo_changed_pixels': 0}


def transform(matrix, point):
    a, b, c, d, e, f = matrix
    x, y = point
    return (a * x + c * y + e, b * x + d * y + f)


def inverse(matrix, point):
    a, b, c, d, e, f = matrix
    determinant = a * d - b * c
    require(determinant != 0, 'Non-invertible recorded viewport transform')
    x, y = point[0] - e, point[1] - f
    return ((d * x - c * y) / determinant, (-b * x + a * y) / determinant)


def svg_commands(data):
    tokens = data.split()
    commands = []
    cursor = 0
    while cursor < len(tokens):
        op = tokens[cursor]
        require(op in ('M', 'L', 'C', 'Z'), f'Unexpected raw SVG command {op!r}')
        n = {'M': 1, 'L': 1, 'C': 3, 'Z': 0}[op]
        end = cursor + 1 + 2 * n
        require(end <= len(tokens), 'Truncated raw SVG coordinate list')
        values = list(map(float, tokens[cursor + 1:end]))
        require(all(math.isfinite(value) for value in values), 'Non-finite raw SVG coordinate')
        commands.append((op, *zip(values[::2], values[1::2], strict=True)))
        cursor = end
    return commands


def rounded_delta(first, second, tolerance, label):
    return compare_points([first], [second], label, tolerance)


def independent_sketch(phase, report, snapshot, manifest, qa, screenshot):
    qa.png_dimensions(screenshot)
    stage = report['stageBounds']
    scale = stage['pxPerCm']
    left, bottom, right, top = stage['worldCm']
    dims = re.fullmatch(r'(-?\d+(?:\.\d+)?)\.\.(-?\d+(?:\.\d+)?)×(-?\d+(?:\.\d+)?)\.\.(-?\d+(?:\.\d+)?)см', stage['text'])
    require(dims and list(map(float, dims.groups())) == [left, right, bottom, top]
            and 0 < scale < 1000 and left < right and bottom < top, f'{phase}: invalid viewport calibration')
    root_matrix = stage['screenMatrix']
    require(len(root_matrix) == 6 and all(math.isfinite(part) for part in root_matrix), f'{phase}: bad viewport screen matrix')
    def to_cm(pt):
        return (left + pt[0] / scale, top - pt[1] / scale)
    def to_svg(pt):
        return ((pt[0] - left) * scale, (top - pt[1]) * scale)
    clip = report['clip']
    hit = report['hitPath']
    owner = report['owner']
    require(clip['statementId'] == manifest['clipStatementId'] == CLIP_ID and clip['id'].endswith('-' + CLIP_ID)
            and clip['units'] == 'userSpaceOnUse' and clip['transform'] is None and clip['rule'] == 'nonzero'
            and owner and hit['id'] == owner and hit['clipRef'] == f'url(#{clip["id"]})'
            and hit['pointerEvents'] == 'stroke' and hit['strokeWidth'] > 0,
            f'{phase}: actual SVG cubic clip ownership or clipped target shape differs')
    commands = svg_commands(clip['d'])
    require([entry[0] for entry in commands] == list('MLLCZ'), f'{phase}: expected raw SVG line and cubic commands')
    points = [to_cm(point) for _, *pts in commands for point in pts]
    compare_points(points, clip['pointsCm'], 'Original raw SVG clip path versus measured world coordinates', .00001)
    a, b, c, d, e, f = points
    cm_segments = (('l', a, b), ('l', b, c), ('c', c, d, e, f))
    units = calibrated_world_units(snapshot)
    compare_segments(cm_segments, world_clip(units), f'{phase} SVG literal .016cm basis cubic', .001)
    error_clip = compare_segments(tuple((op, *(expected_pdf_from_cm(snapshot, point) for point in pts))
                                        for op, *pts in cm_segments), snapshot['clip'], f'{phase} SVG/PDF cubic')
    target_path = svg_commands(hit['d'])
    require([entry[0] for entry in target_path] == list('ML' * COUNTS[phase]),
            f'{phase}: expected one actual clipped native hit path per authored hatch')
    strokes = report['strokes']
    require([stroke['value'] for stroke in strokes] == list(range(1, COUNTS[phase] + 1)),
            f'{phase}: missing or unordered native visible hatch values')
    pdf_error = 0
    world_strokes = []
    for index, (stroke, pdf_segment) in enumerate(zip(strokes, snapshot['hatch_strokes'], strict=True)):
        selected = stroke.get('strokeAttribute') == 'var(--tz-link)'
        expected_width = BRUSH_WIDTH_BP * scale / BP_PER_CM
        painted_black = stroke['stroke'] == 'rgb(0, 0, 0)' and stroke.get('strokeAttribute') == '#000000'
        require(stroke['id'] == owner and stroke['clipRef'] == hit['clipRef'] and (painted_black or (selected and phase != 'before'))
                and stroke['pointerEvents'] == 'none'
                and abs(stroke['strokeWidth'] - (max(2.2, expected_width) if selected else expected_width)) < .02,
                f'{phase}: painted stroke style, range owner, or shared clip differs for {index + 1}')
        raw = svg_commands(stroke['d'])
        require([entry[0] for entry in raw] == list('ML'), f'{phase}: actual SVG hatch is not an open line')
        end_screen = tuple(transform(stroke['screenMatrix'], entry[1]) for entry in raw)
        compare_points(end_screen, stroke['endpointsClient'], f'{phase} raw SVG stroke/client {index + 1}', .001)
        world = tuple(to_cm(inverse(root_matrix, pt)) for pt in end_screen)
        compare_points(world, stroke['endpointsCm'], f'{phase} raw SVG/coordinates {index + 1}', .00002)
        target = tuple(to_cm(inverse(root_matrix, transform(hit['screenMatrix'], entry[1])))
                       for entry in target_path[index * 2:index * 2 + 2])
        compare_points(world, target, f'{phase} visible hatch and its clipped native hit area {index + 1}', .00001)
        compare_points(world, [source_to_cm(point, units) for point in expected_hatch(index + 1)], f'{phase} literal basis hatch {index + 1}', .001)
        pdf_error = max(pdf_error, compare_points(list(map(lambda p: expected_pdf_from_cm(snapshot, p), world)),
                                                   pdf_segment[1:], f'{phase} SVG/PDF hatch {index + 1}'))
        world_strokes.append(world)
    return {'clip_cm': cm_segments, 'stroke_endpoints_cm': world_strokes,
            'clip_max_svg_pdf_delta_bp': error_clip, 'stroke_max_svg_pdf_delta_bp': pdf_error,
            'screenshot_sha256': sha(screenshot)}, to_cm, to_svg


def bezier(points, t):
    coeff = ((1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3)
    return tuple(sum(value * factor for value, factor in zip(values, coeff, strict=True)) for values in zip(*points))


def clip_contains(vertices, point):
    boundary = list(vertices[0][1:]) + [vertices[1][-1]] + [bezier(vertices[2][1:], j / 512) for j in range(1, 513)]
    x, y = point
    return bool(sum((p[1] > y) != (q[1] > y) and x < p[0] + (q[0] - p[0]) * (y - p[1]) / (q[1] - p[1])
                    for p, q in zip(boundary, boundary[1:])) % 2)


def distance_to_segment(point, first, last):
    delta = (last[0] - first[0], last[1] - first[1])
    denom = delta[0] ** 2 + delta[1] ** 2
    require(denom > 0, 'Zero-length hatch stroke')
    ratio = max(0, min(1, sum((p - a) * d for p, a, d in zip(point, first, delta, strict=True)) / denom))
    return math.dist(point, tuple(a + ratio * d for a, d in zip(first, delta, strict=True)))


def has_dark_screenshot_sample(raw, coords, viewport):
    with Image.open(BytesIO(raw)) as image:
        require(image.format == 'PNG', 'Expected original screenshot PNG')
        rgb = image.convert('RGB')
        x, y = (round(value * extent / source_extent) for value, extent, source_extent in zip(coords, rgb.size, viewport))
        require(2 <= x < rgb.width - 2 and 2 <= y < rgb.height - 2, 'Source test screen point is outside its original viewport')
        return any(max(rgb.getpixel((x + dx, y + dy))) < 215 for dx in range(-2, 3) for dy in range(-2, 3))


def verify_native_picks(archive, report, manifest, geometry, to_cm, to_svg, screenshot, qa):
    scene = report['sketchByPhase']['before']
    root_matrix, hit, owner = scene['stageBounds']['screenMatrix'], scene['hitPath'], scene['owner']
    accepted = {}
    for key, screenshot_kind, inside in (('hatchPick', 'hatch-pick', True), ('outsidePick', 'outside-pick', False)):
        entry = report[key]
        target = entry['probe']
        candidate = scene['insideCandidate' if inside else 'outsideCandidate']
        coords = (target['x'], target['y'])
        raw_svg = inverse(root_matrix, coords)
        world = to_cm(raw_svg)
        require(target == candidate and target['rawHitStroke'] is True and target['clipContains'] is inside
                and target['svgClipContains'] is inside and clip_contains(geometry['clip_cm'], world) is inside,
                'Native selected point does not belong to the independently reconstructed cubic clip region')
        rounded_delta(world, target['worldCm'], .00002, 'Independent native probe world coordinates')
        nearest_hit = min(distance_to_segment(inverse(hit['screenMatrix'], coords),
                            *(inverse(hit['screenMatrix'], transform(root_matrix, to_svg(p))) for p in stroke))
                          for stroke in geometry['stroke_endpoints_cm'])
        require(nearest_hit <= hit['strokeWidth'] / 2 + .03, 'Probe misses the independently reconstructed raw hatch stroke')
        press, actual_hit, inspector = entry['press'], entry['hit'], entry['inspector']
        require(press['trusted'] is True and press['pointerType'] == 'mouse' and press['button'] == 0
                and press['owner'] == actual_hit['owner'] == target['actualOwner']
                and press['statementId'] == actual_hit['statementId'] == target['targetStatementId']
                and math.dist((press['x'], press['y']), coords) < 1.5, 'Native real pointer receipt differs from actual hit')
        if inside:
            require(target['actualIsHitPath'] is True and actual_hit['owner'] == owner
                    and inspector['line'] == manifest['line'] and inspector['variable'] == manifest['variable']
                    and inspector['start'] == manifest['start'] and inspector['oldEnd'] == manifest['old']
                    and inspector['newEnd'] == manifest['new'] and inspector['locator'],
                    'Visible hatch did not select the original \foreach source range')
            require(has_dark_screenshot_sample(screenshot, coords, report['webview']['viewport']),
                    'Original native Sketch screenshot has no visible hatch ink near the inside pick')
            selection = report['phases'][f'{KEY}-edited']['selection']
            require(selection == {'route': 'sketch-clipped-hatch-to-foreach-inspector', 'statementId': owner, **inspector},
                    'Recorded range Apply did not originate from the trusted visible Sketch pick')
        else:
            require(actual_hit['owner'] != owner and target['actualIsHitPath'] is False and inspector['hasRange'] is False,
                    'Clipped continuation incorrectly selects the foreach source range')
        screen = archive.read(f'evidence/{KEY}-{screenshot_kind}-screen.png')
        qa.png_dimensions(screen)
        accepted[key] = {**entry, 'proof_png_sha256': sha(screen), 'distance_to_raw_hatch_svg': nearest_hit}
    qa.png_dimensions(archive.read(f'evidence/{KEY}-range-draft-screen.png'))
    return accepted


def verify_native_sketch(archive, report, manifest, snapshots, qa):
    observed = report['sketchByPhase']
    require(set(observed) == set(PHASES), 'Native Sketch phase receipts differ')
    checked = {}
    for phase in PHASES:
        screenshot = archive.read(f'evidence/{KEY}-{phase}-sketch-screen.png')
        geometry, to_cm, to_svg = independent_sketch(phase, observed[phase], snapshots[phase], manifest, qa, screenshot)
        checked[phase] = geometry
        if phase == 'before':
            picks = verify_native_picks(archive, report, manifest, geometry, to_cm, to_svg, screenshot, qa)
    before = checked['before']
    rounding = {}
    for phase in ('edited', 'undo'):
        count = COUNTS[phase]
        current = checked[phase]
        expected_raw = observed['before']['strokes'][:count]
        require(observed['before']['clip']['d'] == observed[phase]['clip']['d']
                and [stroke['d'] for stroke in expected_raw] == [stroke['d'] for stroke in observed[phase]['strokes']],
                f'{phase}: exact projected SVG raw clip or hatch paths changed')
        # Raw projected d remains identical, but CSS viewport translation can change during the workflow.
        # Permit floating-point roundoff from applying and undoing the measured screen matrix.
        rounding[phase] = max(compare_segments(before['clip_cm'], current['clip_cm'], phase + ' restored clip', 1e-10),
                              max(compare_points(a, b, phase + ' retained hatch', 1e-10)
                                  for a, b in zip(before['stroke_endpoints_cm'][:count],
                                                  current['stroke_endpoints_cm'], strict=True)))
    require(report['phases'][f'{KEY}-undo']['undoCount'] == 1, 'Expected one native Undo invocation')
    return {'phases': checked, 'picks': picks, 'first_17_and_full_undo_raw_svg_exact': True,
            'screen_matrix_rounding_max_cm': rounding}



def native(archive_path, receipt, raw_manifest, manifest, states, old, qa, expected_commit):
    with ZipFile(archive_path) as archive:
        qa.checked_zip(archive)
        report = qa.read_json(archive.read('evidence/results.json'))
        require(report['status'] == 'PASS' and report['step'] == 'complete' and report['errors'] == [],
                f'Incomplete native result: {report.get("failure")}')
        require(report['fixtures'] == [manifest] and report['fixtureManifestSha256'] == sha(raw_manifest)
                and archive.read('evidence/fixture-manifest.json') == raw_manifest, 'Native authored fixture differs')
        receipt_fields = qa.checked_receipt(receipt.read_bytes())
        require(receipt_fields['source_sha'] == expected_commit, 'Native source commit differs from the requested candidate')
        environment = qa.check_provenance(archive, report, receipt_fields)
        opened = verify_open(report, environment, manifest, qa)
        require(archive.read(f'projects/{KEY}/{KEY}.tex') == states['before'], 'Final saved source was not restored')
        phase_ids = [f'{KEY}-{phase}' for phase in PHASES]
        require(set(report['phases']) == set(phase_ids), 'Unexpected native builds')
        raw_pdfs, builds = {}, {}
        for ordinal, (phase, phase_id, (ipc, retries)) in enumerate(zip(
                PHASES, phase_ids, qa.build_ipc_by_phase(report, phase_ids), strict=True), 1):
            build = report['phases'][phase_id]
            require(build['buildOrdinal'] == ordinal, f'{phase_id}: unexpected native Build ordinal')
            builds[phase] = {**qa.verify_build(archive, phase, build, states[phase], ipc, environment, manifest),
                             'build_retries': retries}
            raw_pdfs[phase] = archive.read(f'evidence/{phase_id}.pdf')
        revisions = [builds[phase]['revision'] for phase in PHASES]
        require(revisions[0] == revisions[2] == revisions[1] - 1, 'Expected one range Apply and one successful Undo')
        require(len({builds[phase]['recorder']['job_directory'] for phase in PHASES}) == 3,
                'Native Build did not produce three unique isolated recorder jobs')
        snapshots, pdf_checks = verify_pdf_triplet(raw_pdfs, old)
        return {'status': 'PASS', 'scope': 'NATIVE_WIN11_WEBVIEW2_AKF202_HATCH_PROJECTION',
                'zip_sha256': sha(archive_path.read_bytes()), 'source_commit': expected_commit,
                'platform': {key: environment[key] for key in ('os', 'build', 'webview')},
                'fixture_sha256': sha(states['before']), 'edited_sha256': sha(states['edited']), 'open': opened,
                'builds': builds, 'source_revisions': revisions, 'native_pixels': verify_preview_rasters(archive, report, qa),
                'sketch': verify_native_sketch(archive, report, manifest, snapshots, qa),
                'checks': pdf_checks, 'pdf': export_pdf(snapshots)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fixture', type=Path, required=True)
    parser.add_argument('--canonical', type=Path, required=True)
    parser.add_argument('--archive-baseline', type=Path, required=True, help='Archived cae40eb AK-F20_2 L3 ZIP')
    parser.add_argument('--geometry-baseline', type=Path, required=True, help='Historical vector review JSON')
    parser.add_argument('--qa-helper', type=Path, help='Existing PGFPlots axis-sequence independent build verifier')
    parser.add_argument('--expected-commit')
    parser.add_argument('--receipt', type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--native-proof', type=Path)
    mode.add_argument('--local-pdfs', type=Path, nargs=3, metavar=('BEFORE', 'EDITED', 'UNDO'))
    args = parser.parse_args()
    raw_manifest, manifest, states = read_fixture(args.fixture, args.canonical)
    old = historical(args.archive_baseline, args.geometry_baseline)
    if args.native_proof:
        if not (args.receipt and args.qa_helper and args.expected_commit and re.fullmatch(r'[0-9a-f]{40}', args.expected_commit)):
            parser.error('Native proof requires the separately saved build receipt, full expected commit and QA helper')
        qa = load_helper(args.qa_helper, 'axis_evidence')
        result = native(args.native_proof, args.receipt, raw_manifest, manifest, states, old, qa, args.expected_commit)
    else:
        raws = {phase: path.read_bytes() for phase, path in zip(PHASES, args.local_pdfs, strict=True)}
        snapshots, pdf_checks = verify_pdf_triplet(raws, old)
        result = {'status': 'PASS', 'scope': 'LOCAL_XELATEX_PDF_ONLY', 'checks': pdf_checks, 'pdf': export_pdf(snapshots)}
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
