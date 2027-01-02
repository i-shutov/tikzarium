#!/usr/bin/env python3
"""Verify native SC-PLOT-004 on the canonical SV-001 and SV-003 fixtures."""

import argparse
import importlib.util
import json
from pathlib import Path
from zipfile import ZipFile

import pymupdf as pdf


def require(condition, message):
    if not condition:
        raise ValueError(message)


def inspect_pdf(raw):
    with pdf.open(stream=raw, filetype='pdf') as document:
        require(len(document) == 1, 'Expected one readable PDF page')
        page = document[0]
        raster = page.get_pixmap(dpi=144)
        paths = page.get_drawings()
        lines = [path['rect'].y0 for path in paths if path['color'] == (0, 0, 0)
                 and path['rect'].width > page.rect.width / 2 and path['rect'].height < .01
                 and len(path['items']) == 1 and path['items'][0][0] == 'l']
        curves = [path for path in paths if path['color'] == (1, 0, 0)]
        shapes = []
        for path in curves:
            origin = path['items'][0][1]
            shapes.append((path['width'], [point - origin for segment in path['items'] for point in segment[1:]]))
        return (raster.width, raster.height, raster.samples), page.get_text(), lines, shapes


def verify(proof, fixture, corpus, receipt, helper):
    with ZipFile(proof) as archive:
        helper.checked_zip(archive)
        manifest_bytes = (fixture / 'fixtures.json').read_bytes()
        manifest = helper.read_json(manifest_bytes)
        key = manifest['key']
        require(key in ('SV-001', 'SV-003'), 'Unexpected corpus case')
        helper.KEY = key
        report = helper.read_json(archive.read('evidence/results.json'))
        require(report['status'] == 'PASS' and report['step'] == 'complete' and report['errors'] == [],
                f'Incomplete native result: {report.get("failure")}')
        require(report['fixture'] == manifest and report['fixtureManifestSha256'] == helper.digest(manifest_bytes)
                and archive.read('evidence/fixture-manifest.json') == manifest_bytes, 'Wrong fixture manifest')
        environment = helper.check_provenance(archive, report, helper.checked_receipt(receipt.read_bytes()))
        states = [(fixture / 'fixtures' / key / f'state-{index}.tex').read_bytes() for index in (0, 1)]
        require([helper.digest(source) for source in states] == manifest['stateSha256']
                and states[0] == (corpus / key / 'figure.tex').read_bytes(), 'Baseline differs from canonical source')
        edit, = manifest['steps']
        start, end = edit['sourceByteSpan']
        require(states[0][start:end] == edit['old'].encode()
                and states[1] == states[0][:start] + edit['new'].encode() + states[0][end:], 'Non-local source patch')
        opened = report['opens'][key]['nativeOpen']
        require(opened['command'] == 'tz_open_document' and opened['responseStatus'] == 200
                and opened['requestedDocId'] == opened['responseDocId']
                and opened['sourceSha256'] == manifest['stateSha256'][0] and opened['lineEnding'] == 'LF',
                'Rust Open did not read canonical LF source')
        require(archive.read(f'projects/{key}/{key}.tex') == states[0], 'Final saved source was not restored')
        helper.verify_transactions(archive, report, manifest, states, set(archive.namelist()))
        phases = ('before', 'edited', 'undo')
        ids = [f'{key}-{phase}' for phase in phases]
        builds = {}
        pages = []
        require(report['buildRetries'] == [], 'Expected three successful Builds with zero retries')
        for phase, name, source, (ipc, retries) in zip(phases, ids, (states[0], states[1], states[0]),
                                                       helper.build_ipc_by_phase(report, ids)):
            require(retries == [], 'Unexpected Build retries')
            builds[phase] = helper.verify_build(archive, phase, report['phases'][name], source, ipc, environment, manifest)
            pages.append(inspect_pdf(archive.read(f'evidence/{name}.pdf')))
        revisions = [builds[phase]['revision'] for phase in phases]
        require(revisions[0] == revisions[2] == revisions[1] - 1, 'Unexpected Apply or Undo revision')
        require(len({build['recorder']['job_directory'] for build in builds.values()}) == 3, 'Repeated compiler job')
        require(builds['before']['raster_sha256'] == builds['undo']['raster_sha256'] != builds['edited']['raster_sha256']
                and pages[0][0] == pages[2][0] != pages[1][0], 'The Studio or independent PDF raster did not change and restore')
        before, edited, _ = pages
        expected_curves = 1 if key == 'SV-001' else 4
        require(len(before[3]) == len(edited[3]) == expected_curves, 'Scientific formulas lost a curve')
        max_drift = 0
        for (old_width, old_points), (new_width, new_points) in zip(before[3], edited[3]):
            require(abs(old_width - new_width) < .02 and len(old_points) == len(new_points), 'Curve structure or stroke changed')
            max_drift = max(max_drift, max(abs(old - new) for old, new in zip(old_points, new_points)))
        require(max_drift < .05, 'Relative scientific curve geometry drifted')
        if key == 'SV-001':
            old_line, = before[2]
            new_line, = edited[2]
            relative_before = old_line / before[0][1]
            relative_after = new_line / edited[0][1]
            require(relative_after < relative_before - .20 and {str(i) for i in range(4)} <= set(edited[1].split()),
                    'Edited PDF does not show the moved horizontal axis with numeric tick labels')
            observed = {'horizontal_axis_y_bp': [old_line, new_line]}
        else:
            before_text = before[1].split()
            after_text = edited[1].split()
            require('Population' not in before_text and after_text.count('Population') == 1
                    and sorted(after_text) == sorted(before_text + ['Population']),
                    'Edited PDF does not preserve the scientific labels alongside the new axis label')
            observed = {'added_text': 'Population'}
        return {'status': 'PASS', 'fixture': key, 'archive_sha256': helper.digest(proof.read_bytes()),
                'source_commit': manifest['sourceCommit'], 'platform': {k: environment[k] for k in ('os', 'build', 'webview')},
                'phase_revisions': revisions, 'builds': builds, 'edit': edit['key'], 'pdf_effect': observed,
                'curve_count': expected_curves, 'relative_curve_max_drift_bp': max_drift,
                'undo_144dpi_pixel_delta': 0, 'studio_rasters': {phase: report['phases'][f'{key}-{phase}'].get('rasterDelta')
                                                                 for phase in ('edited', 'undo')}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('proof', 'fixture', 'corpus', 'receipt', 'helper'):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    spec = importlib.util.spec_from_file_location('axis_evidence', args.helper)
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    print(json.dumps(verify(args.proof, args.fixture, args.corpus, args.receipt, helper), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
