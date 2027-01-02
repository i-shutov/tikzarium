"""Stage pinned SCI142 named-fill challenge sources from the original L4 oracle."""
from hashlib import sha256
import argparse
import json
from pathlib import Path

EXACT_SHA = 'd2743e0298677745f8f65a0da2a830d44c2aa830'
ROOT_RELATIVE = Path('roadmap/Tikzarium_Scientific_142_R4')
CASES = {
    'SV-006': [
        ('floor-A', 'floor line and A', [
            ('floor-line', rb'\path [name path=floor line] (3,-1) -- (4.29,-1);',
             rb'\path [name path=floor line] (3,-.8) -- (4.29,-.8);'),
            ('curve-A', rb'{-sqrt(-ln(-\x+4.3))}', rb'{-.80*sqrt(-ln(-\x+4.3))}'),
        ]),
        ('ceil-B', 'ceil line and B', [
            ('ceil-line', rb'\path [name path=ceil line] (3,1) -- (4.29,1);',
             rb'\path [name path=ceil line] (3,.8) -- (4.29,.8);'),
            ('curve-B', rb'{sqrt(-ln(-\x+4.3))}', rb'{.80*sqrt(-ln(-\x+4.3))}'),
        ]),
    ],
    'SV-027': [
        ('xaxis-S', 'xaxis and S', [
            ('xaxis', rb'(0,0) -- (\pgfkeysvalueof{/pgfplots/xmax},0)',
             rb'(0,.07) -- (\pgfkeysvalueof{/pgfplots/xmax},.07)'),
            ('curve-S', b'name path=S,thick,draw opacity=0] {smallgauss(x)};',
             b'name path=S,thick,draw opacity=0] {.72*smallgauss(x)};'),
        ]),
    ],
}


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f'Expected exactly one occurrence of {old!r}')
    return text.replace(old, new)


def isolated(source, identifier, pair):
    if identifier == 'SV-027':
        if source.count(b'fill between[of=xaxis and S]') != 1:
            raise ValueError('SV-027: xaxis–S fill unavailable')
        return replace_once(source, b'name path=S,thick]', b'name path=S,thick,draw opacity=0]')
    clue = rb'\tikzfillbetween[of=' + pair.encode('ascii') + b','
    if source.count(clue) != 1:
        raise ValueError(f'SV-006: {pair} fill unavailable')
    start = source.index(clue)
    end = source.index(b';', start)
    hatch = replace_once(source[start:end], b'pattern color=blue', b'pattern color=magenta')
    return source[:start] + hatch + source[end:]


def variants(repo):
    root = repo / ROOT_RELATIVE
    doc = json.loads((root / 'QA_MANIFEST.json').read_text(encoding='utf-8-sig'))
    fixtures = {item['id']: item for item in doc['figures']}
    for identifier, specs in CASES.items():
        item = fixtures[identifier]
        original = (root / item['source_path']).read_bytes()
        if sha256(original).hexdigest() != item['source_sha256'] or item['dependencies']:
            raise ValueError(f'{identifier}: original manifest identity/dependencies mismatch')
        yield identifier, 'canonical', None, 'canonical', None, original
        for group, pair, modifications in specs:
            baseline = isolated(original, identifier, pair)
            yield identifier, f'{group}-baseline', pair, 'isolated-baseline', None, baseline
            for name, old, new in modifications:
                yield identifier, f'{group}-{name}', pair, 'single-boundary-change', name, replace_once(baseline, old, new)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    rows = []
    for identifier, phase, pair, kind, edit, source in variants(args.repo):
        key = f'{identifier}-{phase}'
        path = Path('sources') / key / 'figure.tex'
        dest = args.out / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(source)
        rows.append({
            'id': identifier, 'key': key, 'phase': phase, 'kind': kind,
            'pair': pair, 'edit': edit, 'source': path.as_posix(),
            'source_sha256': sha256(source).hexdigest(),
        })
    payload = {'schema': 'sci142-l4-named-fills-staging-v1', 'studio_commit': EXACT_SHA, 'builds': rows}
    (args.out / 'sources.json').write_text(json.dumps(payload, indent=2) + '\n', encoding='utf-8')
    for row in rows:
        print(f'{row["key"]:30} {row["source_sha256"]}')


if __name__ == '__main__':
    main()
