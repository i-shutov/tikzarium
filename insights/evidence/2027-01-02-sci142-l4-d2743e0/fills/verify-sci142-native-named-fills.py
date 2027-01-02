"""Check the two SCI142 named-fill invariants on original Windows Studio PDFs."""
import argparse
from hashlib import sha256
import io
import json
import ntpath
from pathlib import Path
import re
import runpy
import subprocess
from zipfile import ZipFile

import numpy as np
from PIL import Image, ImageFilter


ROOT = Path(__file__).resolve().parent
STAGE = runpy.run_path(str(ROOT / 'stage-named-fills.py'))
EXACT = STAGE['EXACT_SHA']
DPI = 144


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(data):
    return sha256(data).hexdigest()


def read_json(data):
    return json.loads(data.decode('utf-8-sig'))


def alias_for(row):
    identifier = row['id']
    return identifier if row['phase'] == 'canonical' else identifier + '_' + row['phase'].replace('-', '_').upper()


def windows_path(path, cwd=None):
    value = path.strip().strip('"').replace('/', '\\')
    if value.startswith('\\\\?\\UNC\\'):
        value = '\\\\' + value[8:]
    elif value.startswith('\\\\?\\'):
        value = value[4:]
    if cwd and not ntpath.isabs(value):
        value = ntpath.join(cwd, value)
    return ntpath.normcase(ntpath.normpath(value))


def expected_sources(manifest, repo):
    require(manifest['schema'] == 'sci142-l4-named-fills-staging-v1' and manifest['studio_commit'] == EXACT,
            'Invalid named-fill staging schema or commit')
    rebuilt = {(identifier, phase): (pair, kind, edit, source)
               for identifier, phase, pair, kind, edit, source in STAGE['variants'](repo)}
    rows = {}
    for item in manifest['builds']:
        case, phase = item['id'], item['phase']
        key = f'{case}-{phase}'
        expected = rebuilt[(case, phase)]
        require(item['key'] == key and key not in rows and item['source'] == f'sources/{key}/figure.tex',
                f'{key}: incorrect/duplicate staging key')
        require((item['pair'], item['kind'], item['edit']) == expected[:3] and digest(expected[3]) == item['source_sha256'],
                f'{key}: stage fails independent canonical reconstruction')
        rows[key] = (item, expected[3])
    require(len(rows) == len(rebuilt) == 11, 'Expected exactly 11 canonical and diagnostic inputs')
    return rows


def check_build_receipt(archive, report, receipt):
    actual = read_json(archive.read('PROVENANCE.json'))
    launch = read_json(archive.read('launch.json'))
    expected_exe = receipt.get('exe_sha256', receipt.get('app_sha256'))
    require(report['sourceSha'] == launch['sourceSha'] == actual['source_sha'] == receipt['source_sha'] == EXACT,
            'The native capture is not from exact d2743e0')
    require(launch == report['launch'], 'Launcher receipt does not match the capture')
    require(launch['exeSha256'] == actual['app_sha256'] == expected_exe and launch['additionalExeHashVerified'] is True,
            'Native EXE digest does not match the independent receipt')
    if receipt.get('app_sha256'):
        require(receipt['app_sha256'] == expected_exe, 'Independent receipt has conflicting EXE digests')
    require(launch['frontendSha256'] == actual['frontend_sha256'] == receipt['frontend_sha256']
            and actual['source_archive_sha256'] == receipt['source_archive_sha256'], 'Build input/front end digest mismatch')
    for value in (expected_exe, actual['frontend_sha256'], actual['source_archive_sha256']):
        require(re.fullmatch(r'[0-9a-f]{64}', value), 'Expected original SHA-256 digests in the receipt')
    require(actual['profile'] == launch['builtProfile'] == 'dev/custom-protocol' and actual['cargo_exit'] == 0,
            'Missing successful native custom-protocol build')
    require(ntpath.basename(launch['exe']).casefold() == 'tikzarium-studio-tauri.exe'
            and re.fullmatch(r'Microsoft Windows 11\b.*', launch['os'])
            and int(launch['build']) >= 22000 and int(launch['session']) > 0, 'Expected real Win11 Studio')
    webview = report['webview']
    require(webview['url'] in ('https://tauri.localhost/', 'http://tauri.localhost/')
            and re.fullmatch(r'(?:Edg|Chrome)/[0-9.]+', webview['browser']), 'Expected the bundled Tauri WebView2 session')
    require(report['status'] == 'PASS' and not report['errors'] and report['step'] == 'complete',
            'Original native scenario did not finish')
    require(archive.read('exit-code.txt').decode('utf-8-sig').strip() == '0'
            and read_json(archive.read('cleanup.json')) == {'task_result': 0, 'port_open': False, 'task_registered': False},
            'Native launcher/cleanup failed')
    compiler_temp = windows_path(launch['compilerTemp'])
    require(ntpath.isabs(compiler_temp) and ntpath.basename(compiler_temp) == 'recorder-temp'
            and ntpath.basename(ntpath.dirname(compiler_temp)) == 'webview-profile', 'Compiler temp scope was not audited')
    open_method = report.get('openMethod', 'native-dialog')
    require(open_method in ('native-dialog', 'staged-picker-path-only'), 'Unknown fixture loading method')
    return {'os': launch['os'], 'build': launch['build'], 'webview': webview['browser'],
            'exe_sha256': expected_exe, 'compiler_temp': compiler_temp, 'open_method': open_method}


def check_fls(raw, record, alias, compiler_temp):
    require(digest(raw) == record['sha256'], f'{alias}: raw recorder digest mismatch')
    lines = raw.decode('utf-8-sig', errors='replace').splitlines()
    pwd = next((line[4:] for line in lines if line.startswith('PWD ')), '')
    require(pwd and ntpath.isabs(windows_path(pwd)), f'{alias}: missing original recorder PWD')
    cwd = windows_path(pwd)
    inputs = {windows_path(line[6:], cwd) for line in lines if line.startswith('INPUT ')}
    project = ntpath.join(ntpath.dirname(ntpath.dirname(compiler_temp)), 'projects', alias)
    filename = alias + '.tex'
    require(record['projectInputs'] == [filename] and windows_path(filename, project) in inputs
            and any(ntpath.basename(path) == 'xelatex.fmt' for path in inputs),
            f'{alias}: recorder does not identify exact project source and XeLaTeX format')
    job = record['job']
    require(job == ntpath.basename(job) and job.endswith('.fls'), f'{alias}: unexpected recorder job')
    outputs = {windows_path(line[7:], cwd) for line in lines if line.startswith('OUTPUT ')}
    mode = record['pdfEvidence']
    require(mode in ('recorder-output', 'same-job-pdf-header', 'correlated-positive-native-ipc'),
            f'{alias}: unrecognized recorder-to-PDF correlation')
    suffix = '.pdf' if mode == 'recorder-output' else '.log'
    require(any(path.startswith(compiler_temp + '\\') and ntpath.basename(ntpath.dirname(path)) == 'out'
                and ntpath.basename(path) == ntpath.splitext(job)[0].casefold() + suffix for path in outputs),
            f'{alias}: recorder does not identify its private output job')
    return mode


def read_artifacts(archive, report, case_rows, environment):
    pdfs, verified = {}, {}
    metadata = {entry['key']: entry for entry in report['fixtures']}
    require(len(metadata) == len(report['fixtures']), 'Duplicate reported native fixture')
    for key, (row, source) in case_rows.items():
        alias = alias_for(row)
        if alias not in metadata:
            continue
        fixture = metadata[alias]
        mode = 'canonical' if row['phase'] == 'canonical' else 'variant'
        source_hash = row['source_sha256']
        canonical_hash = case_rows[row['id'] + '-canonical'][0]['source_sha256']
        require(fixture['figureId'] == row['id'] and fixture['mode'] == mode
                and fixture['sha256'] == source_hash and fixture['canonicalSha256'] == canonical_hash
                and fixture['dependencies'] == {}, f'{alias}: staged fixture identity mismatch')
        if environment['open_method'] == 'staged-picker-path-only':
            opened = report['opens'][alias]
            native = opened['nativeOpen']
            require(opened['method'] == 'staged-picker-path-only' and opened['error'] is None
                    and opened['injectedPickerResults'] == opened['observedNativeOpens'] == 1
                    and native['responseStatus'] == 200 and native['responseKind'] == 'ok'
                    and native['sourceSha256'] == source_hash and native['filename'] == alias + '.tex'
                    and native['requestedDocId'] and native['requestedDocId'] == native['responseDocId']
                    and windows_path(opened['stagedPath']) == windows_path(native['requestedPath'])
                    == windows_path(native['responsePath']), f'{alias}: missing scoped picker and genuine Rust Open')
        prefix = alias + '-' + mode
        phase = report['phases'][prefix]
        require(phase['sourceSha256'] == source_hash and phase['dependenciesBefore'] == phase['dependenciesAfter'] == {}
                and phase['dependencyHashesVerified'] is True and phase['dependenciesCount'] >= 1
                and int(phase['revision']) >= 0 and phase['buildOrdinal'] >= 1
                and 'Актуален' in phase['freshness'] and 'XeLaTeX' in phase['freshness'],
                f'{alias}: no fresh authoritative Build for the expected source')
        require(archive.read(f'evidence/{prefix}.tex') == source
                and archive.read(f'projects/{alias}/{alias}.tex') == source, f'{alias}: exact source bytes differ')
        pdf = archive.read(f'evidence/{prefix}.pdf')
        require(pdf.startswith(b'%PDF-') and b'%%EOF' in pdf[-1024:] and digest(pdf) == phase['pdfSha256'],
                f'{alias}: invalid native Build PDF')
        png = archive.read(f'evidence/{prefix}.png')
        require(png.startswith(b'\x89PNG\r\n\x1a\n') and digest(png) == phase['rasterSha256'],
                f'{alias}: invalid native Build raster')
        info = archive.read(f'evidence/{prefix}-pdfinfo.txt').decode('utf-8-sig')
        require(re.search(r'^Pages:\s+1\s*$', info, re.MULTILINE), f'{alias}: no single-page PDF receipt')
        recorder = phase['recorder']
        evidence = check_fls(archive.read(f'evidence/{prefix}.fls'), recorder, alias, environment['compiler_temp'])
        events = report['nativeIpc']
        matching_ipc = [index for index, entry in enumerate(events) if entry['command'] == 'tz_render_pdf_underlay'
                        and entry.get('sourceDigest') == source_hash
                        and str(entry.get('revision')) == str(phase['revision'])
                        and entry.get('status') == 200 and entry.get('ok') is True
                        and entry.get('responseHasPdf') is True and entry.get('responseHasRaster') is True
                        and entry.get('dependencyHashesVerified') is True]
        require(len(matching_ipc) == 1 and phase.get('ipcIndex', matching_ipc[0]) == matching_ipc[0],
                f'{alias}: missing/ambiguous native Build IPC proof')
        successful_index = matching_ipc[0]
        retries = [retry for retry in report.get('buildRetries', []) if retry['phase'] == prefix]
        for attempt, retry in enumerate(retries, 1):
            index = retry['ipcIndex']
            require(retry['failedAttempt'] == attempt <= 3 and 0 <= index < successful_index,
                    f'{alias}: out of order native retry')
            failed = events[index]
            require(failed['command'] == 'tz_render_pdf_underlay' and failed['ok'] is False
                    and failed['sourceDigest'] == retry['sourceDigest'] == source_hash
                    and str(failed['revision']) == str(retry['revision']) == str(phase['revision'])
                    and failed['responseHasPdf'] is False and failed['responseHasRaster'] is False
                    and retry['reason'] in ('tex-timeout-45s', 'engine-discovery-deadline'),
                    f'{alias}: retry is not a recorded failure without output')
        verified[key] = {'alias': alias, 'mode': mode, 'pair': row['pair'], 'edit': row['edit'],
                         'source_sha256': source_hash, 'pdf_sha256': phase['pdfSha256'],
                         'recorder_sha256': recorder['sha256'], 'recorder_mode': evidence,
                         'revision': phase['revision'], 'build_ordinal': phase['buildOrdinal'],
                         'successful_ipc_index': successful_index, 'failed_build_retries': retries}
        pdfs[key] = pdf
    ordinals = [build['build_ordinal'] for build in verified.values()]
    require(len(ordinals) == len(set(ordinals)), 'Reused Build ordinals in one native session')
    return pdfs, verified


def render_masks(data, rasterizer):
    run = subprocess.run([rasterizer, '-f', '1', '-l', '1', '-singlefile', '-r', str(DPI), '-'],
                         check=True, input=data, capture_output=True, timeout=15)
    require(run.stdout.startswith(b'P6\n'), 'Need an unmodified Poppler PPM from original PDF')
    with Image.open(io.BytesIO(run.stdout)) as image:
        require(image.mode == 'RGB', 'Expected 24-bit native PDF raster')
        red, green, blue = np.asarray(image, dtype=np.int16).transpose(2, 0, 1)
    return {
        'magenta': (red > 200) & (green < 100) & (blue > 200),
        'blue': (red < 100) & (green < 100) & (blue > 200),
        'green': (red >= 100) & (red <= 160) & (green > 230) & (blue >= 100) & (blue <= 160),
        'red_outline': (red - blue > 12) & (red - green > 24),
    }


def count(mask):
    return int(np.count_nonzero(mask))


def measure(pdfs, rasterizer):
    cases = {key: render_masks(data, rasterizer) for key, data in pdfs.items()}
    for key, masks in cases.items():
        identifier = key[:6]
        require(masks['blue'].shape == cases[identifier + '-canonical']['blue'].shape,
                f'{key}: the page frame changed, cannot compare named fills pixel-for-pixel')
    output = {'SV-006': {}, 'SV-027': {}}
    for group, edits in (('floor-A', ('floor-line', 'curve-A')), ('ceil-B', ('ceil-line', 'curve-B'))):
        canonical = cases['SV-006-canonical']
        baseline = cases[f'SV-006-{group}-baseline']
        base_count = count(baseline['magenta'])
        opposite_count = count(baseline['blue'])
        require(count(canonical['magenta']) == 0 and min(base_count, opposite_count) >= 30,
                f'SV-006 {group}: selected/opposite hatch could not be isolated')
        remap_delta = count((canonical['blue'] & ~baseline['blue']) ^ baseline['magenta'])
        require(count(baseline['blue'] & ~canonical['blue']) <= 5 and remap_delta <= max(5, 0.06 * base_count),
                f'SV-006 {group}: tagged pixels do not identify the canonical hatch')
        tested = {}
        for direction, edit in zip((1, -1), edits):
            masks = cases[f'SV-006-{group}-{edit}']
            target = count(masks['magenta'])
            opposite_delta = count(masks['blue'] ^ baseline['blue'])
            require(direction * (target - base_count) >= max(15, 0.02 * base_count),
                    f'SV-006 {edit}: boundary did not change its named hatch in the expected direction')
            require(opposite_delta == 0, f'SV-006 {edit}: changed the opposite hatch')
            # A moved red outline can reveal magenta without moving its fill.
            # Exclude both outlines and a one-pixel antialias margin from the causal test.
            outlines = baseline['red_outline'] | masks['red_outline']
            outside_outlines = ~np.asarray(Image.fromarray(outlines).filter(ImageFilter.MaxFilter(3)))
            outside_before = count(baseline['magenta'] & outside_outlines)
            outside_trial = count(masks['magenta'] & outside_outlines)
            require(direction * (outside_trial - outside_before) >= 3,
                    f'SV-006 {edit}: hatch response is explained by red outline coverage')
            tested[edit] = {'fill_pixels': target, 'opposite_hatch_changed_pixels': opposite_delta,
                            'fill_outside_red_outlines': [outside_before, outside_trial]}
        output['SV-006'][group] = {'isolated_fill_pixels': base_count, 'opposite_hatch_pixels': opposite_count,
                                   'canonical_remap_mismatch_pixels': remap_delta, 'boundary_trials': tested}
    floor = cases['SV-006-floor-A-baseline']['magenta']
    ceil = cases['SV-006-ceil-B-baseline']['magenta']
    require(count(floor & ceil) == 0 and np.where(floor)[0].mean() > np.where(ceil)[0].mean(),
            'SV-006: the lower/upper isolated hatches are not distinct')
    overlay = cases['SV-027-canonical']['green']
    baseline = cases['SV-027-xaxis-S-baseline']
    base_count = count(baseline['green'])
    revealed, lost = count(baseline['green'] & ~overlay), count(overlay & ~baseline['green'])
    require(base_count >= 30 and revealed >= 15 and lost <= 5,
            'SV-027: hiding the red outline did not preserve the underlying green fill')
    tested = {}
    for direction, edit in ((1, 'xaxis'), (-1, 'curve-S')):
        masks = cases[f'SV-027-xaxis-S-{edit}']
        target = count(masks['green'])
        series_delta = count(masks['blue'] ^ baseline['blue'])
        require(direction * (target - base_count) >= max(15, 0.02 * base_count),
                f'SV-027 {edit}: boundary did not change its named fill in the expected direction')
        require(series_delta == 0, f'SV-027 {edit}: unrelated blue series changed')
        tested[edit] = {'fill_pixels': target, 'unrelated_blue_changed_pixels': series_delta}
    output['SV-027'] = {'canonical_visible_fill_pixels': count(overlay), 'isolated_fill_pixels': base_count,
                        'overlay_revealed_fill_pixels': revealed, 'overlay_lost_fill_pixels': lost, 'boundary_trials': tested}
    for identifier, result in output.items():
        h, w = cases[identifier + '-canonical']['blue'].shape
        result.update(status='PASS', raster_size=[w, h])
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', required=True, type=Path)
    parser.add_argument('--receipt', required=True, type=Path, help='Independent exact native build receipt')
    parser.add_argument('--proof', required=True, nargs='+', type=Path, help='Original native collector ZIP(s)')
    parser.add_argument('--manifest', default=ROOT / 'sources.json', type=Path)
    parser.add_argument('--native-report', type=Path, help='Additional independently verified native collector report')
    parser.add_argument('--rasterizer', default='pdftoppm')
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    receipt_raw = args.receipt.read_bytes()
    stage_raw = args.manifest.read_bytes()
    sources = expected_sources(read_json(stage_raw), args.repo)
    pdfs, builds, receipts = {}, {}, []
    for path in args.proof:
        raw = path.read_bytes()
        with ZipFile(io.BytesIO(raw)) as archive:
            require(len(archive.namelist()) == len(set(archive.namelist())) and archive.testzip() is None,
                    f'{path.name}: duplicate/corrupt ZIP members')
            report = read_json(archive.read('evidence/results.json'))
            environment = check_build_receipt(archive, report, read_json(receipt_raw))
            original, captured = read_artifacts(archive, report, sources, environment)
        require(not set(pdfs) & set(original), f'{path.name}: repeat captures across original receipts')
        require(captured, f'{path.name}: no named-fill captures')
        pdfs.update(original)
        builds.update(captured)
        receipts.append({'name': path.name, 'sha256': digest(raw), 'subjects': sorted(captured),
                         'os': environment['os'], 'build': environment['build'], 'webview': environment['webview'],
                         'open_method': environment['open_method']})
    require(set(pdfs) == set(sources) and len({item['recorder_sha256'] for item in builds.values()}) == len(sources),
            'Missing required builds or repeated raw recorder artifacts')
    crosscheck = None
    if args.native_report:
        report_raw = args.native_report.read_bytes()
        native = read_json(report_raw)
        require(native['status'] == 'PASS' and native['scope'] == 'NATIVE_WIN11_BUILD_AND_RECORDER'
                and native['receipt_sha256'] == digest(receipt_raw), 'Independent native report has a different receipt/scope')
        indexed = {entry['sha256']: set(entry['fixture_aliases']) for entry in native['archives'].values()}
        for each in receipts:
            require({builds[key]['alias'] for key in each['subjects']} <= indexed.get(each['sha256'], set()),
                    f'{each["name"]}: absent from independently verified native source ZIPs')
        for build in builds.values():
            item = native['cases'][build['alias']]
            require((item['source_sha256'], item['pdf_sha256'], item['recorder']['sha256']) ==
                    (build['source_sha256'], build['pdf_sha256'], build['recorder_sha256']),
                    f'{build["alias"]}: native artifact digests disagree')
        crosscheck = digest(report_raw)
    result = {'schema': 'sci142-l4-native-named-fills-v1', 'status': 'PASS', 'studio_commit': EXACT,
              'build_receipt_sha256': digest(receipt_raw), 'staging_sha256': digest(stage_raw), 'dpi': DPI,
              'canonical_build_count': 2, 'diagnostic_build_count': 9, 'native_pdfs': len(pdfs),
              'original_fls': len(builds), 'proofs': receipts, 'builds': builds,
              'independent_native_report_sha256': crosscheck, 'cases': measure(pdfs, args.rasterizer)}
    text = json.dumps(result, indent=2) + '\n'
    if args.out:
        with args.out.open('x', encoding='utf-8', newline='\n') as stream:
            stream.write(text)
    print(text, end='')


if __name__ == '__main__':
    main()
