#!/usr/bin/env python3
"""Check nine exact SCI142 literal-coordinate PDF changes."""

import argparse
from collections import Counter
from io import BytesIO
import importlib.util
import json
from pathlib import Path
import re
import sys
import unicodedata
from zipfile import BadZipFile

from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('reference', ROOT.parents[1]/'2027-01-02-sci142-anchors-wave10'/'geometry'/'reference-vector-helpers.py')
ref = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ref)
require, near, sha = ref.require, ref.near, ref.sha
BP_PER_CM = 72. / 2.54
NODE_GLYPHS = {
    'AK-F9_11': 'ρnn', 'AK-F15_8': 'v3', 'AK-F15_11': 'J=0',
    'AK-F16_4': 'ωгарм', 'AK-F17_7': '946', 'AK-F19_1': 'а', 'AK-F20_5': '|1,1,0⟩',
}
SHAPES = {'AK-F19_3': 'bezier', 'SV-020': 'rectangle'}
NO_LOCAL_EXACT = {'SV-020': 'fontspec: Charis SIL missing; local diagnostic uses Noto Serif'}
FONT_LAYOUT_CALIBRATION = {
    'AK-F16_4': ('NotoSerif-Regular', '2.007', '2.015', {'ω': .33701, 'г': .33701, 'а': .20067, 'р': .14453, 'м': -.03191}),
    'AK-F19_1': ('NotoSerif-Italic', '2.007', '2.013', {'а': -.05901}),
}


def fold(character):
    return unicodedata.normalize('NFKC', character)


def relative_label(pairs, vector_origin):
    opposite = tuple(-n for n in vector_origin)
    glyphs = sorted((g[0],g[1],g[2],ref.shifted(g[3],opposite)) for g,_ in pairs)
    return [[font,size,char,[round(p,5) for p in point]] for font,size,char,point in glyphs]


def check_siblings(key, baseline, moved):
    rules = {
      # Same Greek label on the same row and right panel.
      'AK-F16_4': ('ω', 3, 0),
      'AK-F17_7': ('9', 3, 1),
      'AK-F15_8': ('v', 4, 0),
      'AK-F19_1': ('а', 1, 0),
    }
    if key not in rules:
        return None
    symbol,count,index = rules[key]
    options = sorted(g[3] for g in baseline if fold(g[2]) == symbol)
    positions = [g[3] for g,_ in moved if fold(g[2]) == symbol]
    require(len(options) == count and len(positions) == 1 and near(positions[0],options[index]),
            f'{key}: incorrect occurrence of {symbol}')
    return {'symbol': symbol, 'occurrences': count, 'rank_from_left': index+1}


def verify_changed_path(key, before, edited, source_delta):
    require(len(before) == len(edited), f'{key}: unexpected total vector paths')
    changes = [i for i,(old,new) in enumerate(zip(before,edited)) if not near(old,new)]
    require(len(changes) == 1, f'{key}: expected one changed vector path')
    index = changes[0]
    old_style, old = before[index]
    new_style, new = edited[index]
    require(near(old_style, new_style), f'{key}: changed path style')
    if SHAPES[key] == 'bezier':
        require(len(old) == len(new) == 1 and old[0][0] == new[0][0] == 'c',
                f'{key}: expected one cubic Bézier segment')
        (_,start,control1,control2,end), (_,next_start,next_control1,next_control2,next_end) = old[0],new[0]
        require(near((start,control2,end),(next_start,next_control2,next_end))
                and near(next_control1,(control1[0],control1[1]-source_delta)),
                f'{key}: expected only first Bézier control point y component to change')
        return {'path_index': index,'control_point_1_before': list(control1),
                'control_point_1_edited': list(next_control1),'control_y_delta_bp': round(next_control1[1]-control1[1],5),
                'start_control2_and_end_unchanged': True}

    require(len(old) == len(new) == 4 and all(segment[0] == 'l' for segment in (*old,*new)),
            f'{key}: expected an explicit closed four-line rectangle')
    corners = Counter(point for segment in old for point in segment[1:])
    xvalues = sorted({point[0] for point in corners})
    yvalues = sorted({point[1] for point in corners})
    require(len(corners) == 4 and set(corners.values()) == {2} and len(xvalues) == len(yvalues) == 2,
            f'{key}: expected one axis-aligned rectangle')
    left,right = xvalues
    expected = tuple((op, *( (x+source_delta if near(x,right) else x,y) for x,y in coordinates ))
                     for op,*coordinates in old)
    require(near(expected,new), f'{key}: expected only the rectangle right edge and attached endpoints to move')
    edited_right = max(x for _,*line in new for x,_ in line)
    return {'path_index': index,'left_bp': left,'top_bottom_bp': yvalues,'right_before_bp': right,
            'right_edited_bp': edited_right,'right_edge_delta_bp': round(edited_right-right,5)}


def measure(item, streams):
    key = item['key']
    before,edited,undo = map(ref.geometry,streams)
    require(before == undo and before['raster'] != edited['raster'], f'{key}: expected visible edit and exact Undo')
    shift = tuple(x-y for x,y in zip(before['origin'],edited['origin']))
    aligned = ref.geometry(streams[1], shift)
    pairs = ref.moved_pairs(before['glyphs'], aligned['glyphs'])
    delta = (float(item['finalValue']) - float(item['initialValue'])) * BP_PER_CM
    details = {}
    if key in NODE_GLYPHS:
        require(near(before['vectors'],aligned['vectors']), f'{key}: vectors or styles changed')
        require(Counter(fold(g[2]) for g,_ in pairs) == Counter(NODE_GLYPHS[key])
                and all(g[:3] == h[:3] for g,h in pairs), f'{key}: wrong glyphs changed')
        moves = [tuple(b-a for a,b in zip(g[3],h[3])) for g,h in pairs]
        require(all(near(move,(0.,-delta)) and near(move,moves[0]) for move in moves), f'{key}: incorrect label translation')
        details = {'moved_glyphs':NODE_GLYPHS[key], 'moved_glyph_count':len(pairs),
                   'occurrence':check_siblings(key,before['glyphs'],pairs),
                   'delta_xy_bp':[round(x,5) for x in moves[0]],
                   'target_relative_glyphs':relative_label(pairs,before['origin']),
                   'unchanged_vectors':len(before['vectors']),
                   'unchanged_other_glyphs':len(before['glyphs'])-len(pairs)}
    else:
        require(not pairs, f'{key}: surrounding text changed')
        details = {**verify_changed_path(key,before['vectors'],aligned['vectors'],delta),
                   'unchanged_vectors':len(before['vectors'])-1, 'unchanged_other_glyphs':len(before['glyphs'])}
    return {**details, 'page_frames_bp': [list(data['frame']) for data in (before,edited,undo)],
            'normalization_shift_bp':[round(x,5) for x in shift], 'undo_exact_geometry_text_raster':True}


def embedded_noto_serif(raw, family):
    with ref.pdf.open(stream=raw, filetype='pdf') as document:
        xrefs = {entry[0] for entry in document[0].get_fonts() if family in entry[3]}
        require(len(xrefs) == 1, f'Expected one embedded {family} font')
        _, extension, _, embedded = document.extract_font(xrefs.pop())
        require(extension == 'ttf' and bool(embedded), f'Missing actual embedded {family} outline')
        with TTFont(BytesIO(embedded)) as font:
            record = font['name'].getDebugName(5)
    version = re.match(r'^Version (\d+\.\d+)(?:;|$)', record or '')
    require(version is not None, f'No embedded {family} version')
    return version[1], sha(embedded)


def read_case(item, read, local_alias=False):
    key = item['key']
    documents, receipts = [], {}
    old, new = (item[field].encode() for field in ('initialValue','finalValue'))
    first,last = item['sourceByteSpan']
    originals = [read(phase,'tex') for phase in ref.PHASES]
    require(originals[0][first:last] == old and originals[0][:first]+new+originals[0][last:] == originals[1]
            and originals[0] == originals[2], f'{key}: edited source is not one expected literal and Undo')
    for phase, tex in zip(ref.PHASES,originals):
        doc,fls = (read(phase,suffix) for suffix in ('pdf','fls'))
        expected = item['editedSha256'] if phase == 'edited' else item['sha256']
        require(sha(tex) == expected, f'{key}-{phase}: exact R4 source differs')
        require(re.search(rb'^INPUT [^\r\n]*[\\/]xelatex\.fmt\r?$',fls,re.MULTILINE|re.IGNORECASE),
                f'{key}-{phase}: missing XeLaTeX recorder')
        receipts[phase] = {'source_sha256':sha(tex),'pdf_sha256':sha(doc),'fls_sha256':sha(fls)}
        if local_alias:
            diagnostic = read(phase,'alias-source')
            require(tex.count(b'{Charis SIL}') == 1 and diagnostic == tex.replace(b'{Charis SIL}',b'{Noto Serif}',1),
                    f'{key}-{phase}: local alias differs beyond one font')
            receipts[phase]['diagnostic_compiled_source_sha256'] = sha(diagnostic)
        documents.append(doc)
    result = {**measure(item,documents),'phases':receipts}
    if calibration := FONT_LAYOUT_CALIBRATION.get(key):
        family, _, _, _ = calibration
        fonts = {embedded_noto_serif(raw, family) for raw in documents}
        require(len(fonts) == 1, f'{key}: {family} outline changed between build phases')
        version, digest = fonts.pop()
        result['embedded_font'] = {'family': family, 'version': version, 'subset_sha256': digest}
    return result


def compare_local(key, native, local):
    require(native['unchanged_vectors'] == local['unchanged_vectors']
            and native['unchanged_other_glyphs'] == local['unchanged_other_glyphs'],
            f'{key}: native PDF has a different scientific context')
    if key in NODE_GLYPHS:
        require(native['occurrence'] == local['occurrence'], f'{key}: label occurrence changed')
        targets = [tuple((font,size,char,tuple(point)) for font,size,char,point in data['target_relative_glyphs'])
                   for data in (native,local)]
        calibration = FONT_LAYOUT_CALIBRATION.get(key)
        if calibration:
            family, native_version, local_version, x_offsets = calibration
            native_font, local_font = (data['embedded_font'] for data in (native, local))
            require(native_font['family'] == local_font['family'] == family, f'{key}: expected one common font family')
            if (native_font['version'],local_font['version']) == (native_version,local_version):
                native_glyphs, local_glyphs = targets
                require([g[:3] for g in native_glyphs] == [g[:3] for g in local_glyphs],
                        f'{key}: calibrated glyph identity, size or font differs')
                offsets = {fold(current[2]):tuple(a-b for a,b in zip(current[3], previous[3]))
                           for current, previous in zip(native_glyphs, local_glyphs)}
                require(set(offsets) == set(x_offsets)
                        and all(near(offsets[glyph], (dx,0.)) for glyph,dx in x_offsets.items()),
                        f'{key}: positions do not match the two embedded {family} versions')
                return {'comparison': 'version-calibrated horizontal glyph origins with equal y',
                        'font_family': family, 'native_version': native_version, 'local_version': local_version,
                        'tolerance_bp': ref.TOLERANCE_BP,
                        'native_minus_local_xy_bp': {g:[round(p,5) for p in delta] for g,delta in offsets.items()}}
        require(near(*targets), f'{key}: PDF label position or font differs from the local independent oracle')
    elif key == 'AK-F19_3':
        require(native['path_index'] == local['path_index']
                and near(tuple(native['control_point_1_before']),tuple(local['control_point_1_before'])),
                f'{key}: PDF changed a different Bézier segment')
    else:
        # Fonts may translate the full physical page. Compare width and height independently of page origin.
        for projection in (lambda item:item['right_before_bp']-item['left_bp'],
                           lambda item:item['top_bottom_bp'][1]-item['top_bottom_bp'][0]):
            require(near(projection(native),projection(local)), f'{key}: selected rectangle size differs')
    return {'comparison': 'equal selected scientific label/shape in the local and native vector geometry'}


def verify_native(paths, receipt_path, manifest, oracle, target):
    expected = ref.read_json(receipt_path.read_bytes())
    results, archives = {}, []
    for path in paths:
        for archive,label in ref.archive_runs(path):
            ref.checked_members(archive)
            report = ref.read_json(archive.read('evidence/results.json'))
            identity = ref.check_launch(archive,report,expected)
            require(ref.read_json(archive.read('cleanup.json')) ==
                    {'task_result':0,'port_open':False,'task_registered':False}
                    and archive.read('exit-code.txt').decode('utf-8-sig').strip() == '0', 'Native cleanup failed')
            archives.append({'proof':label,'native_build':identity,'sha256':sha(path.read_bytes())})
            fixtures = [item['key'] for item in report['fixtures']]
            events = [event for event in report['nativeIpc']
                      if event['command'] == 'tz_render_pdf_underlay' and 'sourceDigest' in event]
            require(len(events) == 3*len(fixtures), 'Native Build count differs from three per figure')
            for key in target:
                if key not in fixtures:
                    continue
                require(key not in results and fixtures.count(key) == 1, f'{key}: repeated fixture')
                def read(phase, suffix):
                    return archive.read(f'evidence/{key}-{phase}.{suffix}')
                result = read_case(manifest[key],read)
                revisions = []
                ordinals = []
                for phase in ref.PHASES:
                    state = report['phases'][f'{key}-{phase}']
                    item = result['phases'][phase]
                    ordinal = state['buildOrdinal']
                    revision = str(state['revision'])
                    require(type(ordinal) is int and 1 <= ordinal <= len(events), f'{key}-{phase}: bad Build ordinal')
                    require(state['sourceSha256'] == item['source_sha256']
                            and state['pdfSha256'] == item['pdf_sha256'] and state['recorder']['sha256'] == item['fls_sha256']
                            and 'XeLaTeX' in state['engineLabel'] and 'XeLaTeX' in state['freshness']
                            and re.search(rf'Актуален\s*·\s*ревизия #{revision}\b',state['freshness'])
                            and state['dependencyHashesVerified'] is True, f'{key}-{phase}: missing original PDF receipts')
                    event = events[ordinal-1]
                    require(event['ok'] is True and event['status'] == 200 and event['responseHasPdf'] is True
                            and event['dependencyHashesVerified'] is True and event['sourceDigest'] == item['source_sha256']
                            and str(event['revision']) == revision, f'{key}-{phase}: stale native PDF IPC')
                    if phase!='before':
                        require(state['savedBeforeBuild'] is True, f'{key}-{phase}: Save was missing')
                    if phase=='edited':
                        selected=state['selection']
                        owner=manifest[key]
                        require(selected['route'] == 'figure-explorer-code → inspector-clean-primitive-card'
                                and selected['statementId'] == owner['statementId']
                                and selected['line'] == owner['line'] and selected['editLine'] == owner['editLine']
                                and selected['field'] == 'clean-prim-field-' + owner['fieldKey']
                                and selected['before'] == owner['initialValue'] and selected['after'] == owner['finalValue']
                                and selected['draftUncommitted'] is True and selected['commit'] == 'Enter'
                                and selected['ownerBefore'] == selected['ownerAfter'],
                                f'{key}: expected one edit through the exact Code/Inspector owner')
                    if phase=='undo':
                        require(type(state['undoCount']) is int and state['undoCount']==1, f'{key}: expected one Undo')
                    revisions.append(int(revision)); ordinals.append(ordinal)
                require(revisions[0] == revisions[2] < revisions[1] and ordinals == list(range(ordinals[0],ordinals[0]+3)),
                        f'{key}: mismatched revisions or Build sequence')
                result['local_oracle'] = compare_local(key,result,oracle['cases'][key])
                result['actual_engine'] = ref.engine_receipt(key,read)
                results[key] = result
    require(set(results) == set(target), 'One or more requested original native cases are missing')
    return {'scope':'NATIVE_PDF_GEOMETRY','status':'PASS','archives':archives,'cases':results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof', type=Path, nargs='*')
    parser.add_argument('--receipt',type=Path)
    parser.add_argument('--case',action='append',choices=tuple(NODE_GLYPHS)+tuple(SHAPES))
    parser.add_argument('--record-local',action='store_true')
    args=parser.parse_args()
    manifest_bytes=(ROOT/'fixtures.json').read_bytes()
    manifest={item['key']:item for item in ref.read_json(manifest_bytes)}
    expected_keys=set(NODE_GLYPHS)|set(SHAPES)
    require(set(manifest)==expected_keys,'Expected the nine specific figures')
    if args.record_local:
        require(not args.proof and not args.receipt and not args.case,'Local record includes all nine cases')
        results = {}
        for key,item in manifest.items():
            local_alias = key in NO_LOCAL_EXACT
            path = ROOT/'xelatex-sv020-diagnostic' if local_alias else ROOT/'xelatex'/key
            def read(phase,suffix):
                leaf='figure.'+suffix
                if local_alias:
                    leaf={'tex':'exact-original-source.tex','alias-source':'figure.tex'}.get(suffix,leaf)
                return (path/phase/leaf).read_bytes()
            results[key] = {**read_case(item,read,local_alias),
                            'scope':'FONT_ALIAS_DIAGNOSTIC_ONLY' if local_alias else 'EXACT_LOCAL_XELATEX'}
        return {'status':'PASS','scope':'EIGHT_EXACT_AND_ONE_FONT_ALIAS_DIAGNOSTIC',
                'local_exact_blockers':NO_LOCAL_EXACT,'manifest_sha256':sha(manifest_bytes),'cases':results}
    require(args.proof and args.receipt, 'Native mode requires original proof ZIP(s) and independent build receipt')
    oracle_raw=(ROOT/'local-results.json').read_bytes()
    require(sha(oracle_raw)==PIN_ORACLE, 'Local reference artifact changed')
    oracle=ref.read_json(oracle_raw)
    require(oracle['manifest_sha256']==sha(manifest_bytes), 'Fixture manifest differs from the local calibration')
    return verify_native(args.proof,args.receipt,manifest,oracle,args.case or list(manifest))


PIN_ORACLE = '1e8c1a09c018e4050701b5cb8ea9b25be5912d3d3597c79bfdf950f8558fa913'
if __name__ == '__main__':
    try:
        result=main()
    except (OSError,ValueError,KeyError,TypeError,BadZipFile) as error:
        sys.stdout.buffer.write(ref.json_bytes({'status':'FAIL','error':str(error)}))
        raise SystemExit(1)
    sys.stdout.buffer.write(ref.json_bytes(result))
