#!/usr/bin/env python3
"""Check that the SV-035 macro arrows and SV-036 cylinder stay vector paths."""

import argparse
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
from zipfile import ZipFile

import pymupdf as pdf


BP_PER_CM = 72 / 2.54
TOLERANCE_BP = .03
DPI = 144


def require(condition, message):
    if not condition:
        raise ValueError(message)


def color(actual, expected):
    return actual is not None and math.dist(actual, expected) < .001


def code(path):
    return ''.join(item[0] for item in path['items'])


def near(actual, expected, message, tolerance=TOLERANCE_BP):
    require(math.dist(actual, expected) < tolerance, f'{message}: {actual} instead of {expected}')


def one(matches, label):
    values = list(matches)
    require(len(values) == 1, f'Expected one {label}, found {len(values)}')
    return values[0]


def arrow_pdf(raw):
    with pdf.open(stream=raw, filetype='pdf') as file:
        require(len(file) == 1, 'Expected one page for canonical SV-035')
        page = file[0]
        require(not page.get_images(full=True), 'The canonical arrow figure has an embedded raster')
        paths = page.get_drawings()
        arrows = [path for path in paths if code(path) == 'l' * 7 and
                  path['type'] == 's' and color(path['color'], (0, 0, 0))]
        require(len(arrows) == 2, 'Expected two seven-edge stroked single-arrow vector paths')
        edges = [[tuple(item[2] - item[1]) for item in path['items']] for path in arrows]
        for path in arrows:
            near(path['items'][0][1], path['items'][-1][-1], 'Closed arrow stroke')
        for index, (first, second) in enumerate(zip(*edges)):
            near(first, second, f'Macro instances share edge {index + 1}')
        bases = [path['items'][0][1] for path in arrows]
        mm = .8 * BP_PER_CM
        delta = bases[1] - bases[0]
        near(delta, (-7 * mm, 3 * mm), 'Anchor displacement under the authored scale and Y inversion')
        return {
            'pdf_sha256': sha256(raw).hexdigest(),
            'page_bp': list(page.rect), 'text': page.get_text().split(), 'embedded_images': 0,
            'outline_count': len(arrows), 'outline_edge_vectors_bp': edges,
            'base_points_bp': [list(point) for point in bases], 'base_displacement_bp': list(delta),
            'stroke_widths_bp': [path['width'] for path in arrows],
        }


def cylinder_pdf(raw, width_cm):
    with pdf.open(stream=raw, filetype='pdf') as file:
        require(len(file) == 1, 'Expected one page for canonical SV-036')
        page = file[0]
        require(not page.get_images(full=True), 'The canonical cylinder figure has an embedded raster')
        require(page.get_text().split() == ['A'], 'Cylinder A label changed')
        paths = page.get_drawings()
        body = one((path for path in paths if path['type'] == 'f' and code(path) == 'cclccl'
                    and color(path['fill'], (1, .7, .7))), 'vector cylinder body fill')
        end = one((path for path in paths if path['type'] == 'f' and code(path) == 'cccc'
                    and color(path['fill'], (1, .9, .9))), 'vector cylinder end fill')
        outline = one((path for path in paths if path['type'] == 's' and code(path) == 'cclcclcc'
                        and color(path['color'], (0, 0, 0))), 'black vector cylinder outline')
        arc = one((path for path in paths if path['type'] == 's' and code(path) == 'cc'
                   and color(path['color'], (0, 0, 0)) and path['dashes'] != '[] 0'), 'calculated attached dashed arc')
        vectors = {'body': body, 'end': end, 'outline': outline, 'arc': arc}
        near((outline['rect'].width, outline['rect'].height), (4 * BP_PER_CM, width_cm * BP_PER_CM),
             'The node length stays 4cm and width follows the literal')
        near([vector['rect'].height for vector in vectors.values()], [width_cm * BP_PER_CM] * 4,
             'Both fills and the dependent arc share the same width')
        offset_from_outline = {
            label: list(vector['rect'].tl - outline['rect'].tl) for label, vector in vectors.items()
        }
        pixmap = page.get_pixmap(dpi=DPI, colorspace=pdf.csRGB, alpha=False)
        return {
            'pdf_sha256': sha256(raw).hexdigest(),
            'width_cm': width_cm, 'page_bp': list(page.rect), 'text': page.get_text().split(), 'embedded_images': 0,
            'layers': {label: {'commands': code(vector), 'rect_bp': list(vector['rect']),
                               'span_bp': [vector['rect'].width, vector['rect'].height],
                               'stroke_width_bp': vector['width'], 'dashes': vector['dashes']}
                       for label, vector in vectors.items()},
            'offset_from_outline_bp': offset_from_outline,
        }, (pixmap.width, pixmap.height, pixmap.samples)


def check_cylinder_phases(blobs):
    measurements = {}
    pixels = {}
    for phase, width in [('before', 3), ('edited', 4), ('undo', 3)]:
        measurements[phase], pixels[phase] = cylinder_pdf(blobs[phase], width)
    require(pixels['before'] == pixels['undo'] != pixels['edited'], 'Undo did not reproduce the original visible cylinder')
    before, altered, undo = (measurements[phase] for phase in ('before', 'edited', 'undo'))
    for label, vector in before['layers'].items():
        new = altered['layers'][label]
        recovered = undo['layers'][label]
        require(vector == recovered, f'Undo changed the original {label} vector')
        require((vector['commands'], vector['dashes'], vector['stroke_width_bp']) ==
                (new['commands'], new['dashes'], new['stroke_width_bp']), f'{label} vector interpretation changed')
        near(before['offset_from_outline_bp'][label], altered['offset_from_outline_bp'][label],
             f'{label} remains attached to the original cylinder anchor')
        near((new['span_bp'][0],), (vector['span_bp'][0],), f'{label} longitudinal span remains fixed')
    return {'phases': measurements, 'undo_raster_different_pixels': 0, 'raster_dpi': DPI,
            'outline_width_change_bp': altered['layers']['outline']['span_bp'][1] -
            before['layers']['outline']['span_bp'][1]}


def archive_reader(archive):
    require(archive.testzip() is None, 'Proof archive CRC did not pass')
    members = {name.replace('\\', '/'): name for name in archive.namelist()}
    return lambda name: archive.read(members[name])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--arrow-pdf', type=Path)
    parser.add_argument('--sv035-proof', type=Path)
    parser.add_argument('--sv036-proof', type=Path)
    parser.add_argument('--historical-sv036-batch', type=Path)
    args = parser.parse_args()
    outputs = {}
    if args.arrow_pdf:
        outputs['SV-035 reference'] = arrow_pdf(args.arrow_pdf.read_bytes())
    if args.sv035_proof:
        with ZipFile(args.sv035_proof) as archive:
            read = archive_reader(archive)
            report = json.loads(read('evidence/results.json').decode('utf-8-sig'))
            require(report['status'] == 'PASS' and len(report['macroNavigation']) == 2, 'Native macro navigation incomplete')
            outputs['SV-035 native'] = arrow_pdf(read('evidence/SV-035-canonical.pdf'))
    if args.sv036_proof:
        with ZipFile(args.sv036_proof) as archive:
            read = archive_reader(archive)
            report = json.loads(read('evidence/results.json').decode('utf-8-sig'))
            require(report['status'] == 'PASS' and report['cylinderEdit']['after'] == '4cm', 'Native cylinder edit incomplete')
            outputs['SV-036 native'] = check_cylinder_phases({phase: read(f'evidence/SV-036-{phase}.pdf')
                                                              for phase in ('before', 'edited', 'undo')})
    if args.historical_sv036_batch:
        with ZipFile(args.historical_sv036_batch) as outer:
            with ZipFile(BytesIO(outer.read('SV-036.zip'))) as archive:
                read = archive_reader(archive)
                outputs['SV-036 historical'] = check_cylinder_phases({phase: read(f'evidence/SV-036-{phase}.pdf')
                                                                       for phase in ('before', 'edited', 'undo')})
    require(outputs, 'Supply at least one PDF or proof')
    print(json.dumps({'status': 'PASS', 'vector_outputs': outputs}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
