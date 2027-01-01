#!/usr/bin/env python3
"""Verify one changed tiling pattern and strict pixel containment in SCI142."""

import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import BadZipFile, ZipFile

import numpy as np
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ContentStream, NumberObject
import pymupdf as pdf

ROOT = Path(__file__).resolve().parent
ORACLE_SHA = 'cbb75a58a91e68faa047944c9db7194d60a799fba53533c76d05979b3022e8b8'
PHASES = ('before', 'edited', 'undo')
DPI = 216
CASES = {
    'AK-F6_6': ('north east lines', 'north west lines', 1, 1),
    'AK-F14_8': ('dots', 'north east lines', 1, 0),
    'AK-F16_5': ('north west lines', 'north east lines', 1, 0),
    'AK-F21_3': ('north east lines', 'north west lines', 2, 0),
}
PATH = {b'm', b'l', b'c', b'v', b'y', b're', b'h'}
CLIP = {b'W', b'W*'}
CONSUME = {b'n', b'f', b'f*', b'F', b'S', b's', b'B', b'B*', b'b', b'b*'}
PATTERN_KEYS = ('/PatternType', '/PaintType', '/TilingType', '/BBox', '/XStep', '/YStep', '/Matrix')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read_json(raw):
    return json.loads(raw.decode('utf-8-sig'))


def tile_kind(tile, reader):
    require(tile['/PatternType'] == 1 and tile['/PaintType'] == 2, 'Expected uncolored tiling pattern')
    operations = ContentStream(tile, reader).operations
    vectors = [(list(args), cmd) for args, cmd in operations if cmd in PATH]
    if [cmd for _, cmd in vectors] == [b'm', b'l']:
        (start, _), (end, _) = vectors
        dx, dy = (b-a for a,b in zip(start,end))
        require(dx > 0 and abs(dx - abs(dy)) <= .00005 and any(cmd == b'S' for _, cmd in operations),
                'Unexpected tile line geometry')
        return 'north east lines' if dy > 0 else 'north west lines'
    require([cmd for _, cmd in vectors] == [b'm', b'c', b'c', b'c', b'c', b'h', b'm'] and
            any(cmd == b'f' for _, cmd in operations), 'Unexpected tile shape')
    return 'dots'


def read_page(raw):
    require(raw.startswith(b'%PDF-') and b'%%EOF' in raw[-1024:], 'Artifact is not a complete PDF')
    reader = PdfReader(BytesIO(raw))
    require(len(reader.pages) == 1, 'Expected one page')
    page = reader.pages[0]
    ops = page.get_contents().operations
    resources = page['/Resources']['/Pattern']
    tiles = {}
    for name in resources:
        tile = resources[name]
        signature = tuple(str(tile[key]) for key in PATTERN_KEYS)
        tiles[name] = (tile_kind(tile, reader), sha(repr(signature).encode() + b'\n' + tile.get_data()))
    normalized, uses = [], []
    for index, (args, cmd) in enumerate(ops):
        if cmd == b'scn' and args and args[-1] in tiles:
            kind, digest = tiles[args[-1]]
            uses.append((index, kind, digest))
            normalized.append((tuple(args[:-1]) + (digest,), cmd))
        else:
            normalized.append((args, cmd))
    frame = (tuple(page.mediabox), tuple(page.cropbox), page.rotation)
    return page, ops, normalized, uses, frame


def actual_fill(ops, selector):
    for index, (_, operation) in enumerate(ops[selector + 1:], selector + 1):
        if operation in (b'q', b'Q', b'scn', b'cs') or operation in CONSUME:
            require(operation in (b'f', b'f*', b'F'), 'Pattern does not own one explicit fill')
            require(index + 1 < len(ops) and ops[index + 1][1] == b'Q', 'Pattern state is not isolated to one fill')
            return index
    raise ValueError('Pattern has no owning fill')


def clip_depth(ops, paint):
    stack, depth = [], 0
    for _, op in ops[:paint]:
        if op == b'q':
            stack.append(depth)
        elif op == b'Q':
            depth = stack.pop()
        elif op in CLIP:
            depth += 1
    return depth


def make_stencil(source_page, ops, paint):
    writer = PdfWriter()
    page = writer.add_page(source_page)
    stream = ContentStream(None, writer)
    # Keep the original coordinate system, fill path, and every clipping operation.
    # Other paint operations consume their paths without putting ink on the page.
    filtered = []
    for index, (args, op) in enumerate(ops):
        if index == paint:
            filtered.extend([([NumberObject(0)], b'g'), (args, op)])
        elif op in PATH or op in CLIP or op in (b'q', b'Q', b'cm'):
            filtered.append((args, op))
        elif op in CONSUME:
            if op in (b's', b'b', b'b*'):
                filtered.append(([], b'h'))
            filtered.append(([], b'n'))
    stream.operations = filtered
    page.replace_contents(stream)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def pixels(raw, alpha=False, dpi=DPI):
    with pdf.open(stream=raw, filetype='pdf') as document:
        pix = document[0].get_pixmap(dpi=dpi, colorspace=pdf.csRGB, alpha=alpha)
        shape = (pix.height, pix.width, pix.n)
        return np.frombuffer(pix.samples, dtype=np.uint8).reshape(shape)


def stencil_mask(raw):
    base = pixels(raw, alpha=True)[:, :, 3] > 0
    half_pixels = pixels(raw, alpha=True, dpi=DPI*2)[:, :, 3] > 0
    h, w = base.shape
    # Test the same continuous path at half-pixel spacing. A thin corner may
    # quantize to zero alpha at the comparison resolution.
    padded = np.pad(half_pixels, ((0, 2*h-half_pixels.shape[0]), (0, 2*w-half_pixels.shape[1])))
    covered = padded.reshape(h, 2, w, 2).any(axis=(1,3))
    return base, base | covered


def extent(mask):
    y, x = np.where(mask)
    return [int(x.min()), int(y.min()), int(x.max())+1, int(y.max())+1] if x.size else None


def compare(fig, pdfs):
    old_kind, new_kind, count, expected_clip = CASES[fig]
    before, edited, undo = map(read_page, pdfs)
    source_page, before_ops, old, baseline_uses, frame = before
    _, _, changed, edited_uses, after_frame = edited
    require(frame == after_frame == undo[4], 'Page media/crop frame changed')
    require(old == undo[2] and baseline_uses == undo[3], 'Undo PDF commands or original pattern changed')
    require(len(old) == len(changed), 'PDF content length changed')
    require(len(baseline_uses) == len(edited_uses) == count, 'Unexpected pattern fill count')
    index, previous, _ = baseline_uses[0]
    require(previous == old_kind and edited_uses[0][0:2] == (index, new_kind), 'Unexpected selected tile geometry')
    require(baseline_uses[1:] == edited_uses[1:], 'A sibling pattern changed')
    changes = [i for i, (left,right) in enumerate(zip(old,changed)) if left != right]
    require(changes == [index] and old[index][0][:-1] == changed[index][0][:-1],
            'Non-pattern PDF content, or pattern color, changed')
    paint = actual_fill(before_ops, index)
    depth = clip_depth(before_ops, paint)
    require(depth == expected_clip, 'Selected fill has an unexpected active clip')

    original, after, restored = map(pixels, pdfs)
    require(original.shape == after.shape == restored.shape, 'Page raster frame changed')
    require(np.array_equal(original, restored), 'Undo raster pixels differ')
    diff = np.any(original != after, axis=2)
    require(np.any(diff), 'No visible raster change')
    base_mask, mask = stencil_mask(make_stencil(source_page, before_ops, paint))
    require(mask.shape == diff.shape and np.any(mask), 'Exact fill stencil is empty or differently framed')
    outside = int(np.count_nonzero(diff & ~mask))
    require(outside == 0, f'{outside} changed pixels outside the exact contour/clip stencil')
    sibling = None
    if count == 2:
        sibling_paint = actual_fill(before_ops, baseline_uses[1][0])
        _, sibling_mask = stencil_mask(make_stencil(source_page, before_ops, sibling_paint))
        sibling_changed = int(np.count_nonzero(diff & sibling_mask))
        require(np.any(sibling_mask) and sibling_changed == 0, 'Unselected doublet area changed')
        sibling = {'unchanged_tile': baseline_uses[1][1], 'pixels_changed': sibling_changed,
                   'bounds_px_xyxy_exclusive': extent(sibling_mask)}
    return {
        'patterns': [old_kind, new_kind], 'frame_bp': [float(v) for v in frame[0]],
        'pdf_operations_unchanged': len(old)-1, 'changed_fill_operation': index,
        'clip_depth': depth, 'raster_dpi': DPI, 'raster_dimensions': [original.shape[1], original.shape[0]],
        'changed_pixels': int(np.count_nonzero(diff)), 'outside_stencil_pixels': outside,
        'stencil_subpixel_dpi': 2*DPI, 'changed_pixels_needing_subpixel_coverage': int(np.count_nonzero(diff & ~base_mask)),
        'stencil_pixels': int(np.count_nonzero(mask)), 'stencil_bounds_px_xyxy_exclusive': extent(mask),
        'delta_bounds_px_xyxy_exclusive': extent(diff), 'original_sibling': sibling,
        'raster_hashes': dict(zip(PHASES, (sha(grid.tobytes()) for grid in (original,after,restored)))),
        'pdf_sha256': dict(zip(PHASES, map(sha, pdfs))), 'undo_exact_geometry_and_raster': True,
    }


def archives(path):
    with ZipFile(path) as outer:
        inner = [name for name in outer.namelist() if re.fullmatch(r'proofs/run-[0-9]+\.zip', name)]
        if not inner:
            yield outer, path.name
        else:
            for name in inner:
                with ZipFile(BytesIO(outer.read(name))) as child:
                    yield child, f'{path.name}:{name}'


def native_binding(archive, prefix, report, stem, identity, raw, expected):
    record = report['phases'][identity]
    require(record['sourceSha256'] == expected and record['pdfSha256'] == sha(raw), 'PDF/build receipt mismatch')
    engine = record['engineLabel']
    require('XeLaTeX' in engine and 'XeLaTeX' in record['freshness'], 'Missing native XeLaTeX receipt')
    fls = archive.read(stem + '.fls')
    require(sha(fls) == record['recorder']['sha256'] and re.search(
            rb'^INPUT [^\r\n]*[\\/]xelatex\.fmt\r?$', fls, flags=re.MULTILINE | re.IGNORECASE),
            'Missing native XeLaTeX recorder')
    require(not identity.endswith('-undo') or record['undoCount'] == 1, 'Expected one Undo')
    return engine


def verify(inputs, cases, oracle_path, local):
    raw = oracle_path.read_bytes().replace(b'\r\n', b'\n')
    require(sha(raw) == ORACLE_SHA, 'Unexpected source oracle SHA-256')
    local_manifest = read_json(raw)
    expected = {item['id']:item for item in local_manifest['cases']}
    require(tuple(expected) == tuple(CASES), 'Unexpected source oracle IDs')
    if local:
        require(len(inputs) == 1 and sha(inputs[0].read_bytes()) == local_manifest['archive_sha256'],
                'Local smoke requires the pinned local artifact')
    result = {'status':'FAIL','scope':'LOCAL_SMOKE' if local else 'NATIVE_PDF_PATTERN',
              'archive_sha256':{},'cases':{},'errors':{}}
    builds = set()
    for path in inputs:
        result['archive_sha256'][path.name] = sha(path.read_bytes())
        for archive, label in archives(path):
            names = archive.namelist()
            require(len(names) == len(set(names)) and archive.testzip() is None, f'{label}: ZIP integrity problem')
            prefix, report = '', None
            if not local:
                receipts = [name for name in names if re.fullmatch(r'(?:.*/)?evidence/results\.json', name)]
                require(len(receipts) == 1, f'{label}: expected one original results.json')
                prefix = receipts[0].removesuffix('evidence/results.json')
                report = read_json(archive.read(receipts[0]))
                launch = read_json(archive.read(prefix + 'launch.json'))
                proof = read_json(archive.read(prefix + 'PROVENANCE.json'))
                require(report['launch'] == launch and proof['source_sha'] == launch['sourceSha'] == report['sourceSha']
                        and proof['app_sha256'] == launch['exeSha256'] and int(launch['build']) >= 22000,
                        f'{label}: native launch provenance mismatch')
                builds.add((launch['sourceSha'],launch['exeSha256']))
            for fig in cases:
                stems = [f'{prefix}evidence/{fig}-{phase}' for phase in PHASES]
                if not any(stem + '.pdf' in names for stem in stems):
                    continue
                require(fig not in result['cases'] and fig not in result['errors'], f'{fig}: repeated proof')
                try:
                    files, engines = [], set()
                    for stem, phase in zip(stems, PHASES):
                        phase_expected = expected[fig]['phases'][phase]
                        source_sha = phase_expected['source_sha256']
                        require(sha(archive.read(stem + '.tex')) == source_sha, f'{fig}-{phase}: saved TeX differs')
                        raw_pdf = archive.read(stem + '.pdf')
                        if local:
                            require(sha(raw_pdf) == phase_expected['pdf_sha256'], f'{fig}-{phase}: local PDF differs')
                        else:
                            engines.add(native_binding(archive, prefix, report, stem, f'{fig}-{phase}', raw_pdf, source_sha))
                        files.append(raw_pdf)
                    require(len(engines) <= 1, 'XeLaTeX engine changed between phases')
                    result['cases'][fig] = {**compare(fig, files), 'archive':label,
                                            'engine':next(iter(engines),local_manifest['engine'])}
                except (KeyError, ValueError, TypeError, RuntimeError) as error:
                    result['errors'][fig] = str(error)
    require(len(builds) <= 1, 'Different native source/exe pairs used')
    for fig in cases:
        if fig not in result['cases'] and fig not in result['errors']:
            result['errors'][fig] = 'No original PDF evidence found'
    if not result['errors']:
        result['status'] = 'PASS'
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof', type=Path, nargs='+')
    parser.add_argument('--case', action='append', choices=CASES)
    parser.add_argument('--oracle', type=Path, default=ROOT/'local-builds.json')
    parser.add_argument('--local-smoke', action='store_true')
    args = parser.parse_args()
    try:
        result = verify(args.proof, list(dict.fromkeys(args.case or CASES)), args.oracle, args.local_smoke)
    except (OSError, ValueError, KeyError, TypeError, BadZipFile) as error:
        result = {'status':'FAIL','errors':{'archive':str(error)}}
    print(json.dumps(result, indent=2, allow_nan=False))
    return 0 if result['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
