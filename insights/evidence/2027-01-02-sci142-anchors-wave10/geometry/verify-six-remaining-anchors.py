from collections import Counter
from io import BytesIO
import importlib.util
import re
import sys
import unicodedata
from pathlib import Path

from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('reference', ROOT/'reference-vector-helpers.py')
ref = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ref)
ref.CASES = ('AK-F12_5', 'AK-F15_3', 'AK-F15_12', 'AK-F17_4', 'AK-F19_2', 'AK-F20_1')
ref.ORACLE_CONTENT_SHA256 = 'f2d290ec578db65deb346986354c2d05f2d157f4c1f095f5cb8a9df941c0065b'
# Glyph content, expected x/y shift in PDF body coordinates (bp); first capital/Greek glyph's left rank.
TARGETS = {
    'AK-F12_5': ('схематическиенаселённости;точкипоцелымn', (0., -6.029), None),
    'AK-F15_3': ('I1', (0., -6.046), ('I', 3, 0)),
    'AK-F15_12': ('P', (-5.304, 0.), ('P', 2, 0)),
    'AK-F17_4': ('δy', (0., -7.353), ('δ', 4, 0)),
    'AK-F19_2': ('A', (0., -4.917), ('A', 1, 0)),
    'AK-F20_1': ('F(T)∝e−Ei/kT/T', (0., -6.978), ('F', 2, 1)),
}
FIXTURE_SHA256 = '5f3df7c889db5a259b10b61569abe1d7ee3195ec6b29ec47bd1f7e3a7f7433e4'
require = ref.require
near = ref.near
sha = ref.sha


def fold(text):
    return unicodedata.normalize('NFKC', text)


def label_font_version(raw):
    with ref.pdf.open(stream=raw, filetype='pdf') as document:
        xrefs = {entry[0] for entry in document[0].get_fonts() if 'NotoSerif-Regular' in entry[3]}
        require(len(xrefs) == 1, 'Expected one embedded Noto Serif Regular subset for F12_5')
        _, _, _, embedded = document.extract_font(xrefs.pop())
        with TTFont(BytesIO(embedded)) as font:
            record = font['name'].getDebugName(5)
    match = re.match(r'^Version (2\.007|2\.015)(?:;|$)', record or '')
    require(match is not None, 'Uncalibrated embedded Noto Serif version for F12_5')
    return match[1]


def scientific_measurement(key, streams):
    wanted, expected_move, repeated = TARGETS[key]
    font_version = None
    if key == 'AK-F12_5':
        versions = set(map(label_font_version, streams))
        require(len(versions) == 1, 'Title font changed between build phases')
        font_version = versions.pop()
        expected_move = (0., {'2.007': -6.186, '2.015': -6.029}[font_version])
    before, edited, undo = map(ref.geometry, streams)
    require(before == undo and before['raster'] != edited['raster'],
            f'{key}: expected one visible edit, then exact Undo')
    offset = tuple(a-b for a,b in zip(before['origin'], edited['origin']))
    aligned = ref.geometry(streams[1], offset)
    require(near(before['vectors'], aligned['vectors']), f'{key}: other vector geometry or styles changed')
    pairs = ref.moved_pairs(before['glyphs'], aligned['glyphs'])
    require(Counter(fold(g[2]) for g,_ in pairs) == Counter(wanted)
            and all(a[:3] == b[:3] for a,b in pairs), f'{key}: wrong glyphs moved')
    shifts = [tuple(b-a for a,b in zip(g[3], h[3])) for g,h in pairs]
    require(all(near(move, expected_move) and near(move, shifts[0]) for move in shifts),
            f'{key}: label did not translate rigidly by {expected_move} bp')
    occurrence = None
    if repeated:
        symbol, count, index = repeated
        possible = sorted(g[3] for g in before['glyphs'] if fold(g[2]) == symbol)
        moved = [g[3] for g,_ in pairs if fold(g[2]) == symbol]
        require(len(possible) == count and len(moved) == 1 and near(moved[0], possible[index]),
                f'{key}: moved the wrong repeated label')
        occurrence = {'total': count, 'rank_from_left': index+1}
    relative = tuple(-n for n in before['origin'])
    glyphs = sorted((g[0],g[1],g[2],ref.shifted(g[3], relative)) for g,_ in pairs)
    return {
        'moved_glyphs': wanted, 'glyphs_shifted': len(pairs),
        'occurrence': occurrence, 'label_font_version': font_version, 'delta_xy_bp': [round(p,5) for p in shifts[0]],
        'target_relative_glyphs': [[font,size,char,[round(p,5) for p in point]] for font,size,char,point in glyphs],
        'normalization_shift_bp': [round(p,5) for p in offset],
        'page_frames_bp': [list(data['frame']) for data in (before,edited,undo)],
        'unchanged_vectors': len(before['vectors']), 'unchanged_other_glyphs': len(before['glyphs'])-len(pairs),
        'undo_exact_geometry_text_raster': True, 'pdf_sha256': dict(zip(ref.PHASES, map(sha, streams))),
    }


def check_oracle(key, actual, expect):
    require(actual['occurrence'] == expect['occurrence'],
            f'{key}: scientific label differs from the independent local oracle')
    current, original = [tuple((font,size,char,tuple(point)) for font,size,char,point in data['target_relative_glyphs'])
                         for data in (actual, expect)]
    if key == 'AK-F12_5' and (actual['label_font_version'], expect['label_font_version']) == ('2.007','2.015'):
        require([g[:3] for g in current] == [g[:3] for g in original],
                'F12_5: selected glyph identity/font/size changed')
        native_left = min(g[3][0] for g in current)
        local_left = min(g[3][0] for g in original)
        require(near(native_left, local_left)
                and all(abs(now[3][0]-old[3][0]) <= 1.9 and near(now[3][1]-old[3][1], -.157)
                        for now,old in zip(current,original)),
                'F12_5: label origin differs from the version-calibrated Noto Serif geometry')
        return {'comparison': 'same rigid line at the left vector landmark and observed Noto Serif versions',
                'local_font_version': '2.015', 'native_font_version': '2.007',
                'maximum_advance_difference_bp': round(max(abs(now[3][0]-old[3][0])
                                                           for now,old in zip(current,original)),5)}
    require(near(tuple(actual['delta_xy_bp']), tuple(expect['delta_xy_bp'])) and near(current, original),
            f'{key}: selected text position, movement, or font differs from local oracle')
    return {'comparison': 'exact glyphs and coordinates relative to the unchanged vector origin'}


def check_fixture():
    raw, items = checked_fixture()
    require(sha(raw) == FIXTURE_SHA256, 'Unexpected fixture manifest content')
    return raw, items


def check_case(report, key, item, result):
    engine = check_base_case(report, key, item, result)
    events = [event for event in report['nativeIpc']
              if event['command'] == 'tz_render_pdf_underlay' and 'sourceDigest' in event]
    for phase in ref.PHASES:
        state = report['phases'][f'{key}-{phase}']
        ordinal = state['buildOrdinal']
        require(type(ordinal) is int and 1 <= ordinal <= len(events), f'{key}-{phase}: missing Build IPC')
        event = events[ordinal-1]
        require(event['ok'] is True and event['status'] == 200 and event['responseHasPdf'] is True
                and event['sourceDigest'] == result['phases'][phase]['source_sha256']
                and str(event['revision']) == str(state['revision'])
                and event['dependencyHashesVerified'] is True and state['dependencyHashesVerified'] is True,
                f'{key}-{phase}: stale native XeLaTeX response')
    return engine


def check_launch(archive, report, expected):
    identity = check_base_launch(archive, report, expected)
    require(ref.read_json(archive.read('cleanup.json')) ==
            {'task_result': 0, 'port_open': False, 'task_registered': False}
            and archive.read('exit-code.txt').decode('utf-8-sig').strip() == '0',
            'Original archive did not pass process/task cleanup')
    return identity


checked_fixture, check_base_case, check_base_launch = ref.checked_fixture_manifest, ref.check_case, ref.check_launch
ref.measure, ref.check_oracle, ref.checked_fixture_manifest = scientific_measurement, check_oracle, check_fixture
ref.check_case, ref.check_launch = check_case, check_launch

if __name__ == '__main__':
    try:
        ref.main()
    except (OSError, KeyError, TypeError, ValueError) as error:
        sys.stdout.buffer.write(ref.json_bytes({'status': 'FAIL', 'error': str(error)}))
        raise SystemExit(1)
