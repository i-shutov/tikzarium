#!/usr/bin/env python3
"""Verify native SC-GEO-007 compound polygon winding, paint, input, and PDF."""

import argparse
import importlib.util
import json
import math
from pathlib import Path
import re
from zipfile import ZipFile

import pymupdf as pdf

KEY = 'SC-GEO-007-POLYGON'
PHASE = KEY + '-canonical'
CANDIDATE = 'e416f407700d1870c8a9f7322dea2553386ce6bf'
FIXTURE_MANIFEST_SHA = '876b3c282d6563cce6c3135cc62e69bbfa0609ba6f3d50a760fb901d8cc06399'
BP_PER_CM = 72 / 2.54
BOUNDS = [-0.25, -0.25, 11.25, 9.25]
PANELS = (((0, 5), 'evenodd', 'same'), ((6, 5), 'evenodd', 'opposed'),
          ((0, 0), 'nonzero', 'same'), ((6, 0), 'nonzero', 'opposed'))
OUTER_RING = [(1, .5), (1, 3.5), (4, 3.5), (4, .5)]
INNER_SAME = [(2, 1.5), (2.5, 2.7), (3, 1.5)]
INNER_OPPOSED = [INNER_SAME[0], INNER_SAME[2], INNER_SAME[1]]
POINTS = (([.5, 7], 'blue'), ([1.5, 7], 'red'), ([2.5, 7], 'blue'),
          ([6.5, 7], 'blue'), ([7.5, 7], 'red'), ([8.5, 7], 'blue'),
          ([.5, 2], 'blue'), ([1.5, 2], 'red'), ([2.5, 2], 'red'),
          ([6.5, 2], 'blue'), ([7.5, 2], 'red'), ([8.5, 2], 'blue'))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def near(actual, expected, tolerance=.025):
    return len(actual) == len(expected) and all(abs(a - b) <= tolerance for a, b in zip(actual, expected))


def load_helper(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read_fixture(directory, helper):
    raw_manifest = (directory / 'fixtures.json').read_bytes()
    require(helper.sha(raw_manifest) == FIXTURE_MANIFEST_SHA, 'Independent fixture manifest SHA mismatch')
    manifest = helper.read_json(raw_manifest)
    require(manifest['schema'] == 'SC_GEO_007_POLYGON_1' and manifest['key'] == KEY and manifest['pageWorldBounds'] == BOUNDS,
            'Unexpected case or fixed world frame')
    require([(entry['world'], entry['color']) for entry in manifest['probes']] == list(POINTS), 'Unexpected twelve sample points')
    owners = manifest['owners']
    require(len(owners) == 8 and len({owner['id'] for owner in owners}) == 8
            and [owner['color'] for owner in owners] == ['blue', 'red'] * 4, 'Unexpected path IDs, order, or color')
    source = (directory / 'fixtures' / KEY / 'figure.tex').read_bytes()
    require(helper.sha(source) == manifest['sha256'] and b'\r\n' in source
            and b'\n' not in source.replace(b'\r\n', b''), 'Manifest/source mismatch or non-CRLF fixture')
    lines = source.decode('utf-8-sig').splitlines()
    require([lines[owner['line'] - 1].strip() for owner in owners] == [owner['text'] for owner in owners],
            'Expected Inspector command lines differ from the actual fixture')
    return raw_manifest, manifest, source


def translate(points, origin):
    dx, dy = origin
    return [(x + dx, y + dy) for x, y in points]


def expected_rings(origin, winding):
    return (translate(OUTER_RING, origin), translate(INNER_SAME if winding == 'same' else INNER_OPPOSED, origin))


def pdf_point(world):
    x, y = world
    min_x, _, _, max_y = BOUNDS
    return ((x - min_x) * BP_PER_CM, (max_y - y) * BP_PER_CM)


def bbox(points):
    x, y = zip(*points)
    return (min(x), min(y), max(x), max(y))


def compare_ring(observed, expected, label, tolerance):
    require(len(observed) == len(expected), f'{label}: mismatched polygon edge count')
    rotations = (expected[i:] + expected[:i] for i in range(len(expected)))
    error = min(max(math.dist(a, b) for a, b in zip(observed, ring, strict=True)) for ring in rotations)
    require(error <= tolerance, f'{label}: polygon winding or vertex position differs by {error:.6f}')
    return error


def signed_area(vertices):
    return sum(x1 * y2 - y1 * x2 for (x1, y1), (x2, y2) in zip(vertices, vertices[1:] + vertices[:1])) / 2


def path_clip(path, origin, rule, winding):
    expected_world = expected_rings(origin, winding)
    expected = [list(map(pdf_point, ring)) for ring in expected_world]
    require(path['type'] == 'clip' and path['level'] == 0 and path['even_odd'] is (rule == 'evenodd')
            and near(path['scissor'], bbox(expected[0])), f'{rule}/{winding}: PDF fill rule, clip scope, or outer extent differs')
    items = path['items']
    require(len(items) == 7 and all(item[0] == 'l' for item in items),
            'Expected one PDF clip containing rectangle and triangle vector edges')
    signed_areas, subpaths, errors = [], [], []
    for index, (edges, polygon) in enumerate(zip((items[:4], items[4:]), expected, strict=True)):
        require(all(edge[2] == following[1] for edge, following in zip(edges, edges[1:] + edges[:1])),
                f'PDF clip subpath {index} is not a continuous closed ring')
        vertices = [list(edge[1]) for edge in edges]
        errors.append(compare_ring(vertices, polygon, f'{rule}/{winding} PDF subpath {index}', .025))
        signed_areas.append(signed_area(vertices))
        subpaths.append(vertices)
    require((signed_areas[0] * signed_areas[1] > 0) == (winding == 'same'), 'PDF signed relative winding differs')
    return {'fill_rule': rule, 'relative_winding': winding, 'clip_bounds_bp': list(path['scissor']),
            'subpath_vertices_bp': subpaths, 'signed_areas_bp2': signed_areas, 'maximum_vertex_error_bp': max(errors)}


def pdf_visibility(raw, manifest, helper):
    require(raw.startswith(b'%PDF-') and b'%%EOF' in raw[-1024:], 'Incomplete PDF')
    with pdf.open(stream=raw, filetype='pdf') as doc:
        require(len(doc) == 1 and doc[0].rotation == 0 and (doc.metadata['creator'] or '').strip().startswith('XeTeX output ')
                and 'dvipdfmx' in (doc.metadata['producer'] or '').lower(), 'Expected one upright XeTeX/dvipdfmx PDF page')
        page = doc[0]
        require(near(list(page.rect), (0, 0, 11.5 * BP_PER_CM, 9.5 * BP_PER_CM)) and not page.get_image_info(),
                'The fixed vector PDF page frame or no-image contract differs')
        commands = page.get_drawings(extended=True)
        require([(op['type'], op['level'], op.get('fill')) for op in commands]
                == [('fs', 0, (0, 0, 1)), ('clip', 0, None), ('fs', 1, (1, 0, 0))] * 4,
                'Expected four isolated backfill, clip and red fill paint sequences')
        scope_results = []
        for start, (origin, rule, winding) in enumerate(PANELS):
            backfill, clip, fill = commands[3 * start:3 * start + 3]
            extent = bbox(list(map(pdf_point, translate([(0, 0), (5, 4)], origin))))
            require(near(backfill['rect'], extent) and near(fill['rect'], extent), 'PDF fill world geometry differs')
            scope_results.append(path_clip(clip, origin, rule, winding))
        raster = page.get_pixmap(dpi=144, colorspace=pdf.csRGB, alpha=False)
        samples = helper.expected_color_points(helper.read_image(raster.tobytes('png')), manifest)
        return {'frame_bp': list(page.rect), 'clips': scope_results, 'points': samples,
                'raster_dpi': 144, 'raster_sha256': helper.sha(raster.samples)}


def svg_clip_vertices(data, frame_bounds, origin, rule, winding):
    command_pattern = r'([MLZ])(?:\s*([-+.\deE]+)[,\s]+([-+.\deE]+))?'
    tokens = re.findall(command_pattern, data)
    residue = re.sub(command_pattern, '', data)
    require(not residue.strip() and [entry[0] for entry in tokens] == list('MLLLZMLLZ'),
            f'{rule}/{winding}: SVG clip is not two closed literal subpaths')
    sx, sy, width, height = frame_bounds
    dx, dy = origin
    rings = []
    for index, (points, expected) in enumerate(zip((tokens[:4], tokens[5:8]), expected_rings(origin, winding), strict=True)):
        observed = [[dx + (float(x) - sx) * 5 / width, dy + 4 - (float(y) - sy) * 4 / height]
                    for _, x, y in points]
        compare_ring(observed, expected, f'{rule}/{winding} SVG subpath {index}', .0001)
        rings.append(observed)
    require((signed_area(rings[0]) * signed_area(rings[1]) > 0) == (winding == 'same'),
            'SVG relative signed winding differs')
    return rings


def sketch_evidence(archive, report, manifest, helper):
    sketch = report['sketch']
    actors, owners = sketch['actors'], manifest['owners']
    mapping = {frame['id']: frame for frame in actors}
    require([frame['id'] for frame in sorted(actors, key=lambda actor: actor['paintIndex'])]
            == [owner['id'] for owner in owners], 'Rendered SVG paint order differs from authored source order')
    clips = sketch['clipPaths']
    require(len(clips) == 4 and len({entry['id'] for entry in clips}) == 4, 'Expected exactly four authored SVG clip paths')
    svg_clips = []
    camera = None
    for pair, (origin, rule, winding) in enumerate(PANELS):
        blue_owner, red_owner = owners[2 * pair:2 * pair + 2]
        blue, red = mapping[blue_owner['id']], mapping[red_owner['id']]
        for actor, owner in ((blue, blue_owner), (red, red_owner)):
            require(actor['pointerEvents'] == 'fill' and actor['color'] == f'rgb({", ".join(map(str, helper.COLORS[owner["color"]]))})'
                    and actor['d'], 'Expected actual painted SVG hit regions')
        require(blue['clips'] == [] and len(red['clips']) == 1, 'Expected only the painted red fill to be clipped')
        matching = [entry for entry in clips if red['clips'] == [f'url(#{entry["id"]})']]
        require(len(matching) == 1, 'Red fill does not own its authored clip path')
        clip = matching[0]
        explicit = 'evenodd' if rule == 'evenodd' else None
        require((clip['rule'] or 'nonzero') == rule and clip['explicitRule'] == explicit
                and clip['pathId'] == manifest['panels'][pair]['clipStatementId']
                and clip['id'].endswith('-' + clip['pathId'])
                and clip['units'] == 'userSpaceOnUse' and clip['transform'] is None,
                'Unexpected SVG winding, source clip owner, or coordinate transform')
        rings = svg_clip_vertices(clip['d'], blue['box'], origin, rule, winding)
        require(all(near(actual, reported, .0001)
                    for raw, recorded in zip(rings, clip['subpathsCm'], strict=True)
                    for actual, reported in zip(raw, recorded, strict=True)), 'Recorded SVG subpaths differ from the actual SVG path')
        svg_clips.append({'id': clip['id'], 'rule': rule, 'relative_winding': winding, 'subpaths_cm': rings})
    raw = archive.read('evidence/sketch-before-selection.png')
    require(helper.sha(raw) == sketch['frameSha256'], 'Native Sketch screenshot digest differs')
    image = helper.read_image(raw)
    viewport = sketch['colors']['viewport']
    require(list(image.size) == sketch['colors']['dimensions'] and all(axis > 0 for axis in viewport), 'Native Sketch dimensions differ')
    hits = []
    for target, position, hit, measured in zip(manifest['probes'], sketch['points'], sketch['hitProbes'],
                                              sketch['colors']['positions'], strict=True):
        require(target['name'] == position['name'] == measured['name'] and all(hit[k] == v for k, v in target.items()),
                'Unexpected test point or hit owner')
        reference = mapping[target['reference']]
        x0, y0, width, height = reference['box']
        a, b, c, d, e, f = reference['matrix']
        require(width > 0 and height > 0 and near((width / height, b, c), (5/4, 0, 0), .0001) and a > 0 and d > 0,
                'Invalid native Sketch position reference')
        camera = reference['matrix'] if camera is None else camera
        require(near(camera, reference['matrix'], .001), 'Expected one native viewport camera for all test points')
        x = x0 + (target['world'][0] - target['left']) * width / 5
        y = y0 + (target['bottom'] + 4 - target['world'][1]) * height / 4
        screen = (a * x + c * y + e, b * x + d * y + f)
        require(near(screen, (position['x'], position['y']), .001) and near(screen, (hit['screen']['x'], hit['screen']['y']), .001),
                'Pointer position is not calibrated to the authored world coordinates')
        expected_pixel = [math.floor(px * size / scale + .5) for px, size, scale in zip(screen, image.size, viewport)]
        require(expected_pixel == measured['pixel'] and helper.pixel_check(image, expected_pixel, target['color']) == measured['samples'],
                'Native screenshot pixel mismatch')
        press, inspector = hit['press'], hit['inspector']
        authored = next(owner for owner in owners if owner['id'] == target['owner'])
        require(hit['domHit'] == {'actual': target['owner'], 'same': True} and press['owner'] == target['owner']
                and press['trusted'] is True and press['type'] == 'mouse' and press['button'] == 0
                and near((press['x'], press['y']), screen, 2.1), 'Incorrect or untrusted native selection receipt')
        require(inspector['line'] == authored['line'] and inspector['heading']
                and (inspector['authoredSource'] == authored['text']
                     or (inspector['authoredSource'] is None and inspector['fill'] == authored['color'])),
                'Native Inspector points to the wrong source command')
        screenshot = archive.read(f'evidence/hit-{target["name"]}-screen.png')
        helper.read_image(screenshot)
        hits.append({'world': target['world'], 'color': target['color'], 'owner': target['owner'],
                     'line': inspector['line'], 'screenshot_sha256': helper.sha(screenshot)})
    return {'screenshot_sha256': helper.sha(raw), 'clips': svg_clips, 'visually_verified_trusted_hits': hits}


def native(archive_path, receipt, raw_manifest, manifest, source, helper, qa):
    with ZipFile(archive_path) as archive:
        qa.checked_zip(archive)
        report = qa.read_json(archive.read('evidence/results.json'))
        require(report['status'] == 'PASS' and report['step'] == 'complete' and report['errors'] == [],
                f'Native phase did not complete successfully: {report.get("failure")}')
        require(report['fixtures'] == [manifest] and report['fixtureManifestSha256'] == helper.sha(raw_manifest)
                and archive.read('evidence/fixture-manifest.json') == raw_manifest, 'Native fixture does not match local exact bytes')
        receipt_fields = qa.checked_receipt(receipt.read_bytes())
        require(receipt_fields['source_sha'] == CANDIDATE, 'Unexpected source commit in independently held receipt')
        environment = qa.check_provenance(archive, report, receipt_fields)
        opened = qa.verify_staged_picker(report['opens'][KEY], report['pickerTraces'][KEY], environment,
                                         {'key': KEY, 'sha256': manifest['sha256']})
        require(archive.read(f'projects/{KEY}/{KEY}.tex') == source and report['unchangedSourceSha256'] == manifest['sha256'],
                'Native window changed source during click/build')
        require(set(report['phases']) == {PHASE} and report['phases'][PHASE]['buildOrdinal'] == 1, 'Expected one current native Build')
        [(ipc, retries)] = qa.build_ipc_by_phase(report, [PHASE])
        build = qa.verify_build(archive, 'canonical', report['phases'][PHASE], source, ipc, environment, manifest)
        raw_png = archive.read(f'evidence/{PHASE}.png')
        published_image = helper.read_image(raw_png)
        require(list(published_image.size) == build['raster_dimensions'] == report['pdfColors']['dimensions'],
                'Native Build PNG dimensions differ')
        samples = helper.expected_color_points(published_image, manifest)
        for actual, observed in zip(samples, report['pdfColors']['positions'], strict=True):
            require(all(actual[k] == observed[k] for k in ('name', 'pixel', 'samples')), 'Native Build PNG pixel receipt differs')
        return {'status': 'PASS', 'scope': 'NATIVE_WIN11_WEBVIEW2_POLYGON_CLIP', 'source_commit': CANDIDATE,
                'platform': {key: environment[key] for key in ('os', 'build', 'webview')},
                'zip_sha256': helper.sha(archive_path.read_bytes()), 'source_sha256': manifest['sha256'], 'open': opened,
                'sketch': sketch_evidence(archive, report, manifest, helper), 'build': build, 'build_retries': retries,
                'native_preview_samples': samples,
                'pdf': pdf_visibility(archive.read(f'evidence/{PHASE}.pdf'), manifest, helper)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fixture', type=Path, required=True, help='Harness directory with fixtures.json and fixtures/')
    parser.add_argument('--pixel-helper', type=Path, required=True, help='Previous SC-GEO-007 paint/picking verifier')
    parser.add_argument('--qa-helper', type=Path, help='Previous PGFPlots axis-sequence independent build verifier')
    parser.add_argument('--receipt', type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--native-proof', type=Path)
    mode.add_argument('--local-pdf', type=Path)
    args = parser.parse_args()
    helper = load_helper(args.pixel_helper, 'geo007_evidence')
    raw_manifest, manifest, source = read_fixture(args.fixture, helper)
    if args.native_proof:
        if not (args.receipt and args.qa_helper):
            parser.error('Native proof requires the separately saved build receipt and QA helper')
        qa = load_helper(args.qa_helper, 'axis_evidence')
        result = native(args.native_proof, args.receipt, raw_manifest, manifest, source, helper, qa)
    else:
        result = {'status': 'PASS', 'scope': 'LOCAL_POLYGON_PDF_ONLY',
                  'pdf': pdf_visibility(args.local_pdf.read_bytes(), manifest, helper)}
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
