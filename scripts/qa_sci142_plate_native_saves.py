#!/usr/bin/env python3
"""Verify exact Studio saves, recorder inputs, and optical rays for AK-F6_4/5."""

import argparse
import hashlib
import json
import math
import ntpath
from pathlib import Path
import subprocess
import zipfile

from qa_sci142_plate import (
    COMBINING_POINTS, COMBINING_RAYS, FIXTURES, PARAMETERS, POINTS, RAYS,
    dot, instrument, normalized, render, subtract,
)
from qa_sci142_tex import xelatex_command


CASES = {
    'AK-F6_4': (b'{45}{.30}{1.50}', b'{45}{.30}{1.70}'),
    'AK-F6_5': (b'{45}{.30}{1.50}', b'{45}{.42}{1.50}'),
}
PHASES = ('before', 'edited', 'undo')
TEMPLATE = 'optics-common.tex'
TEMPLATE_SHA = 'ed5002ecb8ad354356d72f8ca52e39c51b3e93df836fafc2c9f70e1cf6c809a4'
REFLECTED_BRANCHES = {
    'front': (r'\draw[beam,-{Latex[length=2.3mm,width=1.35mm]}] (PA)--++(0,1.50);', 'ReflectionA'),
    'rear': (r'\draw[beam,-{Latex[length=2.3mm,width=1.35mm]}] (PB)--++(0,-1.18);', 'ReflectionB'),
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(contents):
    return hashlib.sha256(contents).hexdigest()


def canonical_windows_path(path, cwd=''):
    return ntpath.normcase(ntpath.normpath(ntpath.join(cwd, path.strip().strip('"').removeprefix('\\\\?\\'))))


def verify_gui_recorder(archive, prefix, phase, case, launch):
    recorder = phase['recorder']
    if recorder is None:
        return {'status': 'NOT_CAPTURED'}
    raw = archive.read(f'{prefix}.fls')
    require(digest(raw) == recorder['sha256'], f'{case}: raw Studio recorder hash mismatch')
    lines = raw.decode('utf-8-sig', errors='replace').splitlines()
    cwd = next((line[4:].strip('"') for line in lines if line.startswith('PWD ')), '')
    require(bool(cwd), f'{case}: no PWD in Studio recorder')
    compiler_temp = canonical_windows_path(launch['compilerTemp'])
    profile, temp_name = ntpath.split(compiler_temp)
    require(temp_name == 'recorder-temp' and ntpath.basename(profile) == 'webview-profile',
            f'{case}: unexpected compiler temp location')
    project = ntpath.join(ntpath.dirname(profile), case)
    expected_inputs = {canonical_windows_path(name, project) for name in (case + '.tex', TEMPLATE)}
    inputs = {canonical_windows_path(line[6:], cwd) for line in lines if line.startswith('INPUT ')}
    require(expected_inputs <= inputs, f'{case}: Studio recorder did not load the exact project inputs')
    stem = ntpath.splitext(recorder['job'])[0].lower()
    outputs = {canonical_windows_path(line[7:], cwd) for line in lines if line.startswith('OUTPUT ')}
    # MiKTeX can omit the PDF and XDV names. The harness observes the completed
    # sibling PDF; the recorder identifies that job by its driver and log.
    logs = {path for path in outputs if ntpath.basename(path) == stem + '.log'}
    driver = canonical_windows_path(stem + '.tex', cwd)
    verified = [log for log in logs if ntpath.dirname(log).startswith(compiler_temp + '\\')
                and ntpath.basename(ntpath.dirname(log)) == 'out']
    require(len(verified) == 1 and driver in inputs and canonical_windows_path(cwd).startswith(compiler_temp + '\\'),
            f'{case}: Studio recorder does not identify its private driver and output job')
    return {'status': 'PASS', 'sha256': digest(raw), 'job': recorder['job'],
            'recorded_output': ntpath.basename(verified[0])}


def read_native_saves(path, receipt):
    with zipfile.ZipFile(path) as archive:
        require(archive.testzip() is None, f'{path.name}: invalid ZIP')
        report = json.loads(archive.read('evidence/results.json'))
        provenance = json.loads(archive.read('PROVENANCE.json').decode('utf-8-sig'))
        cleanup = json.loads(archive.read('cleanup.json').decode('utf-8-sig'))
        require(cleanup == {'task_result': 0, 'port_open': False, 'task_registered': False}, 'Studio did not exit cleanly')
        require(report['status'] == 'PASS' and not report['errors'] and len(report['fixtures']) == 1, 'Expected one native PASS')
        require(report['sourceSha'] == receipt['source_sha'] == provenance['source_sha'] and
                report['launch']['exeSha256'] == receipt['exe_sha256'] == provenance['app_sha256'] and
                report['launch']['frontendSha256'] == receipt['frontend_sha256'] == provenance['frontend_sha256'],
                'Build provenance mismatch')
        require(report['launch']['os'] == 'Microsoft Windows 11 Pro' and
                report['webview']['url'] == 'http://tauri.localhost/', 'Expected native Win11 WebView2')
        case = report['fixtures'][0]['key']
        original_fragment, edited_fragment = CASES[case]
        fixture = FIXTURES / case.removeprefix('AK-')
        original = (fixture / 'figure.tex').read_bytes()
        dependency = archive.read(f'evidence/{case}-{TEMPLATE}')
        require(dependency == (fixture / TEMPLATE).read_bytes() and digest(dependency) == TEMPLATE_SHA,
                f'{case}: optical template changed')
        require(original.count(original_fragment) == 1, f'{case}: ambiguous original parameter list')
        edited = original.replace(original_fragment, edited_fragment, 1)
        saves, recordings = {}, {}
        for phase, expected in zip(PHASES, (original, edited, original)):
            identifier = f'{case}-{phase}'
            prefix = f'evidence/{identifier}'
            build = report['phases'][identifier]
            require(build['dependencyHashesVerified'] and build['dependenciesCount'] >= 2 and
                    build['dependencySha256'] == TEMPLATE_SHA and 'Актуален' in build['freshness'] and
                    'XeLaTeX' in build['freshness'], f'{identifier}: stale Build or unverified dependencies')
            require(phase == 'before' or build['savedBeforeBuild'], f'{identifier}: missing Save')
            require(phase != 'undo' or build['undoCount'] == 1, f'{identifier}: missing single Undo')
            for suffix, key in [('tex', 'sourceSha256'), ('png', 'rasterSha256'), ('pdf', 'pdfSha256')]:
                data = archive.read(f'{prefix}.{suffix}')
                require(digest(data) == build[key], f'{identifier}: invalid {suffix} digest')
                if suffix == 'tex':
                    require(data == expected, f'{identifier}: unexpected source bytes')
                    saves[phase] = data
            info = archive.read(f'{prefix}-pdfinfo.txt').decode('utf-8', errors='replace')
            require(any(line.startswith('Pages:') and line.split()[-1] == '1' for line in info.splitlines()),
                    f'{identifier}: expected one page')
            recordings[phase] = verify_gui_recorder(archive, prefix, build, case, report['launch'])
        builds = [report['phases'][f'{case}-{phase}'] for phase in PHASES]
        require([build['buildOrdinal'] for build in builds] == [1, 2, 3], f'{case}: Build ordering')
        require(builds[0]['rasterSha256'] == builds[2]['rasterSha256'] != builds[1]['rasterSha256'],
                f'{case}: expected a changed and a restored raster')
    return case, saves, dependency, recordings


def replay_saved(out, source, dependency, engine):
    out.mkdir(parents=True)
    (out / 'figure.tex').write_bytes(source)
    (out / TEMPLATE).write_bytes(dependency)
    with (out / 'stdout.log').open('wb') as log:
        subprocess.run([*engine, '-recorder', 'figure.tex'], cwd=out, check=True,
                       stdout=log, stderr=subprocess.STDOUT, timeout=60)
    raw = (out / 'figure.fls').read_bytes()
    lines = raw.decode('utf-8-sig', errors='replace').splitlines()
    inputs = {(out / line[6:].strip('"')).resolve() for line in lines if line.startswith('INPUT ')}
    for member, expected in [('figure.tex', source), (TEMPLATE, dependency)]:
        require((out / member).resolve() in inputs and (out / member).read_bytes() == expected,
                f'Exact replay did not preserve and load {member}')
    require((out / 'figure.pdf').read_bytes().startswith(b'%PDF-'), 'Exact replay produced no PDF')
    return digest(raw)


def probe_saved(case, out, source, dependency, engine):
    text = source.decode('utf-8-sig').replace('\r\n', '\n')
    parameters = PARAMETERS.findall(text)
    require(len(parameters) == 1, 'Expected one literal optical parameter list')
    values = tuple(float(value) for value in parameters[0][1:])
    if case == 'AK-F6_4':
        rays = {'incident': RAYS['incident'], 'inside': RAYS['inside']}
        points = list(POINTS)
        for label, (original, endpoint) in REFLECTED_BRANCHES.items():
            require(text.count(original) == 1, f'Missing {label} branch in native Save')
            traced = f'{original[:-1]} coordinate ({endpoint});'
            text = text.replace(original, traced, 1)
            rays[label] = traced
            points.append(endpoint)
        rays['outgoing'] = RAYS['outgoing']
    else:
        rays, points = COMBINING_RAYS, COMBINING_POINTS
    result = render(instrument(text, rays, points), dependency, 'baseline', values, out, engine, rays, points)
    measured = result['points_pt']
    tangent = normalized(subtract(measured['PBhigh'], measured['PBlow']))
    inside = normalized(subtract(measured['PB'], measured['PA']))
    output = normalized(subtract(measured['CIn'], measured['PB']))
    snell_exit = abs(values[2] * dot(inside, tangent) - dot(output, tangent))
    require(snell_exit <= 0.001, 'Snell residual at the exit face')
    result['errors']['snell_exit'] = snell_exit
    if case == 'AK-F6_4':
        # The paired path carries a counterpropagating ray from CIn to the rear face.
        for label, incoming, anchor, endpoint, face in [
            ('front', 'LOutput', 'PA', 'ReflectionA', 'A'),
            ('rear', 'CIn', 'PB', 'ReflectionB', 'B'),
        ]:
            axis = normalized(subtract(measured[f'P{face}high'], measured[f'P{face}low']))
            direction = normalized(subtract(measured[anchor], measured[incoming]))
            reflected = tuple(2 * dot(direction, axis) * component - ray for component, ray in zip(axis, direction))
            residual = math.dist(reflected, normalized(subtract(measured[endpoint], measured[anchor])))
            require(residual <= 0.001, f'{label} face reflection residual')
            result['errors'][f'{label}_reflection'] = residual
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--receipt', type=Path, required=True)
    parser.add_argument('--proof', type=Path, nargs=2, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--engine', default='xelatex')
    args = parser.parse_args()
    receipt = json.loads(args.receipt.read_text(encoding='utf-8-sig'))
    args.out.mkdir(parents=True)
    engine = xelatex_command(args.engine)
    result = {'source_sha': receipt['source_sha'], 'exe_sha256': receipt['exe_sha256'], 'cases': {}}
    for proof in args.proof:
        case, saves, dependency, recordings = read_native_saves(proof, receipt)
        require(case not in result['cases'], f'Repeated proof for {case}')
        case_dir = args.out / case
        case_dir.mkdir()
        phases = {}
        for phase, source in saves.items():
            phase_dir = case_dir / phase
            phase_dir.mkdir()
            replay_sha = replay_saved(phase_dir / 'exact', source, dependency, engine)
            measured = probe_saved(case, phase_dir, source, dependency, engine)
            phases[phase] = {**measured, 'source_sha256': digest(source), 'template_sha256': digest(dependency),
                             'exact_replay_fls_sha256': replay_sha, 'studio_recorder': recordings[phase]}
        before, edited, restored = (phases[phase]['points_pt'] for phase in PHASES)
        require(math.dist(before['PA'], edited['PA']) <= 0.02 and math.dist(before['PB'], edited['PB']) >= 0.05,
                f'{case}: the edit must preserve PA and move PB')
        require(before == restored, f'{case}: Undo changed the measured geometry')
        result['cases'][case] = {'proof_sha256': digest(proof.read_bytes()),
                                 'exit_displacement_pt': math.dist(before['PB'], edited['PB']), 'phases': phases}
    require(set(result['cases']) == set(CASES), 'Missing optical fixture')
    result['status'] = 'PASS'
    (args.out / 'result.json').write_text(json.dumps(result, indent=2, allow_nan=False) + '\n', encoding='utf-8', newline='\n')
    print(json.dumps({case: data['exit_displacement_pt'] for case, data in result['cases'].items()}))


if __name__ == '__main__':
    main()
