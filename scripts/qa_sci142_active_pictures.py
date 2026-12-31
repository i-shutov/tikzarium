#!/usr/bin/env python3
"""Count actually entered tikzpicture environments in unchanged SCI142 fixtures."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import secrets
import subprocess


DEFAULT_ROOT = Path(__file__).resolve().parents[1] / 'roadmap/Tikzarium_Scientific_142_R4'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_one(item, root, output, engine, installer_lock, timeout, marker):
    source = (root / item['source_path']).resolve(strict=True)
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]*', item['id']):
        raise ValueError(f"Unsupported fixture ID: {item['id']!r}")
    if source.name != 'figure.tex' or not source.is_relative_to(root):
        raise ValueError(f"Unsupported fixture path for {item['id']}")
    folder = source.parent
    target = output / item['id']
    target.mkdir()
    expected = {source: item['source_sha256']}
    for relative in item['dependencies']:
        dependency = (folder / relative).resolve(strict=True)
        if not dependency.is_relative_to(root):
            raise ValueError(f"Dependency outside the corpus: {item['id']}")
        expected[dependency] = item['dependency_sha256'][relative]
    if any(sha(path) != digest for path, digest in expected.items()):
        raise ValueError(f"Fixture changed after validation: {item['id']}")
    tex_entry = r'\AddToHook{env/tikzpicture/begin}{\typeout{' + marker + r'}}\input{figure.tex}'
    command = [engine, *installer_lock, '-no-shell-escape', '-interaction=nonstopmode', '-halt-on-error',
               '-file-line-error', '-job-name=active-picture', f'-output-directory={target}', tex_entry]
    with (target / 'console.log').open('wb') as console:
        try:
            result = subprocess.run(command, cwd=folder, stdout=console, stderr=subprocess.STDOUT,
                                    timeout=timeout, check=False)
            code = result.returncode
        except subprocess.TimeoutExpired:
            code = 124
    log = target / 'active-picture.log'
    events = []
    log_readable = log.is_file() and log.stat().st_size <= 8 * 1024 * 1024
    if log_readable:
        events = [number for number, line in enumerate(log.read_bytes().splitlines(), 1)
                  if line.strip() == marker.encode()]
    preserved = all(sha(path) == digest for path, digest in expected.items())
    status = 'PASS' if code == 0 and preserved and len(events) == 1 else 'FAIL'
    return {'id': item['id'], 'status': status, 'source_sha256': expected[source], 'exit_code': code,
            'dependency_sha256': item['dependency_sha256'],
            'sources_preserved': preserved, 'active_pictures': len(events), 'marker_log_lines': events,
            'tex_log_sha256': sha(log) if log_readable else None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=DEFAULT_ROOT)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--engine', default='xelatex')
    parser.add_argument('--timeout', type=int, default=75)
    parser.add_argument('--jobs', type=int, choices=range(1, 7), default=3)
    parser.add_argument('--id', action='append')
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    output = args.out.resolve()
    if output.is_relative_to(root):
        parser.error('Choose an output folder outside the fixture corpus')
    manifest_path = root / 'QA_MANIFEST.json'
    manifest_bytes = manifest_path.read_bytes()
    manifest_digest = hashlib.sha256(manifest_bytes).hexdigest()
    manifest = json.loads(manifest_bytes.decode('utf-8-sig'))
    validator_path = DEFAULT_ROOT / 'qa/validate_corpus.py'
    spec = importlib.util.spec_from_file_location('tikzarium_corpus_validator', validator_path)
    validator = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(validator)
    result = validator.validate(root)
    if not result['ok']:
        raise SystemExit(f"Corpus validation failed: {result['errors'][:5]}")
    if sha(manifest_path) != manifest_digest:
        raise SystemExit('Manifest changed during corpus validation')
    items = [item for item in manifest['figures'] if not args.id or item['id'] in args.id]
    if not items or (args.id and {item['id'] for item in items} != set(args.id)):
        parser.error('Unknown SCI142 fixture ID')
    version = subprocess.run([args.engine, '--version'], capture_output=True, timeout=15, check=True).stdout
    installer_lock = ['--disable-installer'] if b'MiKTeX' in version else []
    if not installer_lock and not re.search(rb'TeX Live', version):
        parser.error('Unable to verify an engine with package installation disabled')
    output.mkdir(parents=True)
    marker = 'TIKZARIUM-QA-ACTIVE-PICTURE-' + secrets.token_hex(8)

    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        def verify(item):
            return check_one(item, root, output, args.engine, installer_lock, args.timeout, marker)
        rows = list(pool.map(verify, items))
    if sha(manifest_path) != manifest_digest:
        raise SystemExit('Manifest changed during the engine run')
    failures = sum(row['status'] != 'PASS' for row in rows)
    summary = {'requirement': 'SC-QA-002', 'count': len(rows), 'failed': failures,
               'engine': version.decode('utf-8', 'replace').splitlines()[0], 'manifest_sha256': manifest_digest,
               'marker': marker, 'figures': rows}
    (output / 'active-pictures.json').write_text(json.dumps(summary, indent=2) + '\n', encoding='utf-8')
    print(f'{len(rows) - failures}/{len(rows)} figures entered exactly one tikzpicture')
    for row in rows:
        if row['status'] == 'FAIL':
            print(row['id'], row['active_pictures'], row['exit_code'])
    return int(bool(failures))


if __name__ == '__main__':
    raise SystemExit(main())
