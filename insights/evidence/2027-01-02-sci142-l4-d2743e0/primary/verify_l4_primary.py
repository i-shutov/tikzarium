#!/usr/bin/env python3
"""Replay the specified seven SCI142 L4 scientific checks on exact native baseline PDFs."""

import argparse
from datetime import datetime
import hashlib
from io import BytesIO
import json
import ntpath
from pathlib import Path
import re
import sys
from zipfile import BadZipFile, ZipFile

import pymupdf as pdf

sys.dont_write_bytecode = True
import measure_l4_vectors as vector
import qa_sci142_l4 as static
import qa_sci142_levels as levels

ROOT = Path(__file__).resolve().parent
SOURCES_SHA256 = 'ce0f4b1094cd6e8032f0200a2a38300f0c4f3d599af6c2c3737e2bb3bac5fcb9'
CANONICAL = ('AK-F3_1','AK-F3_3','AK-F6_1','AK-F9_5','AK-F10_6','AK-F15_9','SV-040')
ALIASES = ('AK-F15_9_N','AK-F15_9_M')
FORMAL = {
    'AK-F3_1': lambda source:static.formal_check('AK-F3_1',source,static.verify_echo_delays),
    'AK-F3_3': static.check,
    'AK-F6_1': static.check_spectral_lines,
    'AK-F9_5': lambda source:static.formal_check('AK-F9_5',source,static.verify_photon_transitions),
    'AK-F10_6': lambda source:static.formal_check('AK-F10_6',source,static.verify_branching_trees),
    'AK-F15_9': levels.check,
    'SV-040': lambda source:static.formal_check('SV-040',source,static.verify_native_gaussian),
}
MEASURE = {
    'AK-F3_1':vector.rendered_echo,
    'AK-F3_3':vector.zero_area,
    'AK-F6_1':vector.spectra,
    'AK-F9_5':vector.photons,
    'AK-F10_6':vector.trees,
    'AK-F15_9':vector.energy,
    'SV-040':vector.gaussian,
}
require=vector.require


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read_json(raw):
    return json.loads(raw.decode('utf-8-sig'))


def source_check(key, item, source):
    require(sha(source)==item['source_sha256'],f'{key}: supplied TeX does not match pinned corpus source or recorded variant')
    case=item.get('figure_id',key)
    formal=FORMAL[case](source)
    require(formal['status']=='PASS', f"{key}: explicit source rule failed ({formal.get('reason') or formal.get('checks')})")
    return case,formal


def measure(key, item, source, document):
    case,formal=source_check(key,item,source)
    require(document.startswith(b'%PDF-') and b'%%EOF' in document[-1024:], f'{key}: incomplete PDF')
    with pdf.open(stream=document,filetype='pdf') as doc:
        require(len(doc)==1 and doc[0].rotation==0, f'{key}: expected one upright authoritative PDF page')
        page=doc[0]
        paths=page.get_drawings()
        require(paths, f'{key}: no rendered vector paths')
        more_args={'AK-F10_6':(static,), 'AK-F15_9':(levels,)}.get(case,())
        geometry=MEASURE[case](page,paths,source,formal,*more_args)
    return {'status':'PASS','source_sha256':sha(source),'pdf_sha256':sha(document),
            'source_rule':formal,'measured_pdf_rule':geometry}


def original_members(archive):
    names=archive.namelist()
    require(len(names)==len(set(names)) and archive.testzip() is None,'Original ZIP member duplication or CRC failure')
    return names


def archives(path):
    with ZipFile(path) as outer:
        inner=sorted(name for name in original_members(outer) if re.fullmatch(r'proofs/run-\d+\.zip',name))
        if not inner:
            yield outer,path.name
        else:
            for name in inner:
                with ZipFile(BytesIO(outer.read(name))) as child:
                    yield child,f'{path.name}:{name}'


def native_identity(archive, report, expected):
    provenance=read_json(archive.read('PROVENANCE.json'))
    launch=read_json(archive.read('launch.json'))
    require(report['status']=='PASS' and report['step']=='complete' and report['errors']==[], 'Native GUI baseline incomplete')
    require(all(provenance[k]==expected[k] for k in ('source_sha','source_archive_sha256','frontend_sha256','app_sha256')),
            'Externally retained exact build receipt differs from original ZIP')
    require(report['launch']==launch and report['sourceSha']==launch['sourceSha']==provenance['source_sha']
            and launch['exeSha256']==provenance['app_sha256'] and launch['additionalExeHashVerified'] is True
            and launch['frontendSha256']==provenance['frontend_sha256']
            and launch['builtProfile']==provenance['profile']=='dev/custom-protocol' and provenance['cargo_exit']==0,
            'Native EXE/frontend/source/archive provenance mismatch')
    webview=report['webview']
    require(re.fullmatch(r'Microsoft Windows 11\b.*',launch['os']) and int(launch['build'])>=22000 and launch['session']>0
            and webview['url'] in ('http://tauri.localhost/','https://tauri.localhost/')
            and re.fullmatch(r'(?:Edg|Chrome)/[0-9.]+',webview['browser']),'Expected an interactive Win11 WebView2 session')
    require(read_json(archive.read('cleanup.json'))=={'task_result':0,'port_open':False,'task_registered':False}
            and archive.read('exit-code.txt').decode('utf-8-sig').strip()=='0','Native process and task cleanup failed')
    return {**{k:provenance[k] for k in ('source_sha','source_archive_sha256','frontend_sha256','app_sha256')},
            'os_build':launch['build'],'webview':webview['browser']}


def windows_path(path):
    if path.startswith('\\\\?\\'):
        path=path[4:]
    require(ntpath.isabs(path) and ntpath.splitdrive(path)[0],'Expected a drive-qualified staged fixture path')
    return ntpath.normcase(ntpath.normpath(path))


def native_open(report,key,source_sha):
    opened=report['opens'][key]
    require(opened['studioPid']==report['launch']['launchPid'],f'{key}: Open belongs to a different process')
    if opened.get('method')!='staged-picker-path-only':
        require(opened['status']=='PASS' and opened['filenameVerified'] is True and opened['dialogClosed'] is True,
                f'{key}: original Open dialog receipt is missing')
        return 'native_dialog'
    require(report['openMethod']=='staged-picker-path-only' and opened['pickerCommand']=='plugin:dialog|open'
            and type(opened['injectedPickerResults']) is int and opened['injectedPickerResults']==1
            and type(opened['observedNativeOpens']) is int and opened['observedNativeOpens']==1
            and opened['error'] is None,f'{key}: expected one supplied path and one genuine Open')
    path=windows_path(opened['stagedPath'])
    response=opened['nativeOpen']
    require(response['command']=='tz_open_document' and response['responseStatus']==200 and response['responseKind']=='ok'
            and windows_path(response['requestedPath'])==windows_path(response['responsePath'])==path
            and ntpath.basename(path)==(key+'.tex').lower() and ntpath.basename(path)==response['filename'].lower()
            and bool(response['requestedDocId']) and response['requestedDocId']==response['responseDocId']
            and response['sourceSha256']==source_sha,
            f'{key}: native Open source/path/identifier mismatch after supplying the picker path')
    if 'pickerTraces' in report:
        traces=report['pickerTraces']
        require(set(traces)==set(report['opens']) and report['pickerTrace'] is None,
                f'{key}: captured picker transcript does not cover the exact completed batch')
        ticket=traces[key]
    else:
        ticket=report['pickerTrace']
    require(ticket['picked']==1 and ticket['opened']==1 and ticket['error'] is None
            and windows_path(ticket['expectedPath'])==path and ticket['receipt']==response,
            f'{key}: final native Open receipt differs from the one-shot picker')
    return 'staged_picker_path_genuine_rust_open'

def build_retries(report,phase,receipt,positive):
    if 'buildRetryPolicy' not in report:
        return []
    require(report['buildRetryPolicy']=='exact-native-tex-failures-v1', f'{phase}: unknown native retry policy')
    ipc_index=receipt['ipcIndex']
    events=report['nativeIpc']
    require(type(ipc_index) is int and 0<=ipc_index<len(events) and events[ipc_index] is positive,
            f'{phase}: positive Build IPC ordinal and exact event index disagree')
    retries=[item for item in report['buildRetries'] if item['phase']==phase]
    require(len(retries)<=3 and all(item['failedAttempt']==i for i,item in enumerate(retries,1)),
            f'{phase}: native retry limit or order differs')
    result=[]
    previous=-1
    for attempt in retries:
        index=attempt['ipcIndex']
        require(type(index) is int and previous<index<ipc_index,
                f'{phase}: retry must reference an earlier exact Build failure')
        observed=events[index]
        reason=attempt['reason']
        diagnostic=attempt['diagnostic']
        require((reason=='tex-timeout-45s' and diagnostic=='TeX engine exceeded timeout of 45s')
                or (reason=='engine-discovery-deadline' and diagnostic.endswith(
                    'External tool discovery child exceeded its deadline; offline build refused')),
                f'{phase}: unexpected failure reason before a native retry')
        require(observed['command']=='tz_render_pdf_underlay' and observed['status']==200 and observed['ok'] is False
                and observed['responseHasPdf'] is False and observed['responseHasRaster'] is False
                and observed['dependencyHashesVerified'] is False and observed['diagnostic']==diagnostic
                and observed['sourceDigest']==attempt['sourceDigest']==positive['sourceDigest']
                and str(observed['revision'])==str(attempt['revision'])==str(positive['revision']),
                f'{phase}: failed original retry used a different revision or published stale output')
        previous=index
        result.append({'ipc_index': index,'diagnostic':diagnostic,'reason':reason})
    return result

def original_case(archive, report, fixture, events, item):
    key=fixture['key']
    mode=item.get('mode','canonical')
    figure=item.get('figure_id',key)
    require(fixture['figureId']==figure and fixture['mode']==mode and fixture['r4SourcePath']==item['fixture_path']
            and fixture['sha256']==item['source_sha256'] and not fixture['dependencies'],
            f'{key}: expected original R4 fixture and verified corpus source digest')
    open_method=native_open(report,key,item['source_sha256'])
    phase=f'{key}-{mode}'
    rec=report['phases'][phase]
    ext=lambda suffix:archive.read(f'evidence/{phase}.{suffix}')
    source,document,raster,fls=(ext(suffix) for suffix in ('tex','pdf','png','fls'))
    info=archive.read(f'evidence/{phase}-pdfinfo.txt').decode('utf-8-sig')
    require(re.search(r'^Pages:\s+1\s*$',info,re.MULTILINE),f'{key}: original PDF info did not report one page')
    require(sha(source)==rec['sourceSha256']==item['source_sha256'] and sha(document)==rec['pdfSha256']
            and raster.startswith(b'\x89PNG\r\n\x1a\n') and sha(raster)==rec['rasterSha256']
            and sha(fls)==rec['recorder']['sha256'],f'{key}: mismatched original TeX/PDF/raster/recorder hashes')
    captured_fmts=re.findall(rb'^INPUT ([^\r\n]*[\\/]xelatex\.fmt)\r?$',fls,re.MULTILINE|re.IGNORECASE)
    require(bool(captured_fmts) and rec['dependencyHashesVerified'] is True and rec['dependenciesCount']>=1,
            f'{key}: missing original XeLaTeX recorder and source-dependency receipt')
    ordinal=rec['buildOrdinal']
    rev=str(rec['revision'])
    require(type(ordinal) is int and 1<=ordinal<=len(events) and re.fullmatch(r'\d+',rev)
            and re.search(rf'Актуален\s*·\s*ревизия #{rev}\b',rec['freshness'])
            and 'XeLaTeX' in rec['freshness'] and 'XeLaTeX' in rec['engineLabel'],
            f'{key}: visible PDF freshness or native Build ordinal differs')
    ipc=events[ordinal-1]
    require(ipc['status']==200 and ipc['ok'] is True and ipc['responseHasPdf'] is True and ipc['responseHasRaster'] is True
            and ipc['sourceDigest']==item['source_sha256'] and str(ipc['revision'])==rev
            and ipc['dependencyHashesVerified'] is True and ipc['dependenciesCount']==rec['dependenciesCount'],
            f'{key}: original authoritative native Build reply mismatched')
    failed_attempts=build_retries(report,phase,rec,ipc)
    with pdf.open(stream=document,filetype='pdf') as doc:
        require((doc.metadata['creator'] or '').strip().startswith('XeTeX output ')
                and 'dvipdfmx' in (doc.metadata['producer'] or '').lower(),f'{key}: rendered original is not an XeTeX PDF')
    return {**measure(key,item,source,document),
            'original_native_receipts':{'phase':phase,'build_ordinal':ordinal,'revision':rev,'open_method':open_method,
                 'displayed_png_sha256':sha(raster),'fls_sha256':sha(fls),'engine':rec['engineLabel'],'preceding_failed_attempts':failed_attempts}}


def sensitivity(results,key):
    baseline=results['AK-F15_9']['measured_pdf_rule']
    variant=results[key]['measured_pdf_rule']
    index=1 if key.endswith('_N') else 2
    coefficient_delta=variant['coefficients'][index]-baseline['coefficients'][index]
    require(vector.close(coefficient_delta,.01,1e-8),f'{key}: coefficient delta differs')
    remaining=[i for i in range(3) if i!=index]
    require(all(baseline['coefficients'][i]==variant['coefficients'][i] for i in remaining),
            f'{key}: an unrelated affine coefficient changed')
    base=baseline['endpoint_y_relative_to_energy_origin_bp']
    changed=variant['endpoint_y_relative_to_energy_origin_bp']
    require(base.keys()==changed.keys(),f'{key}: changed state set')
    errors=[]
    moving=0
    for state,families in base.items():
        quantum=int(state.split(',')[index-1])
        theoretical=-quantum*coefficient_delta*vector.CM
        for family in families:
            for start,end in zip(families[family],changed[state][family]):
                delta=end-start
                require(vector.close(delta,theoretical,.019),f'{key}: unexpected endpoint response for {state}/{family}')
                require((abs(delta)>.08)==(quantum>0),f'{key}: changed state sensitivity partition')
                moving+=int(quantum>0)
                errors.append(abs(delta-theoretical))
    return {'required_delta_of_coefficient':coefficient_delta,'endpoints_checked':len(errors),
            'changed_endpoints':moving,'stationary_endpoints':len(errors)-moving,'max_predicted_shift_error_bp':max(errors)}


def process_trace(trace, launch):
    require(trace['schema']=='SCI142_SV040_OWNED_PROCESS_TRACE_1'
            and trace['source_sha']==launch['sourceSha'] and trace['exe_sha256']==launch['exeSha256']
            and trace['session_id']==launch['session'] and trace['studio_pid']==launch['launchPid']
            and trace['trace_id']==launch['processTraceId'] and trace['launcher_pid']==launch['processTraceLauncherPid']
            and trace['window_start_utc']==launch['processTraceStartedUtc'],
            'SV-040 trace does not belong to this exact app process and desktop session')
    observer=trace.get('observer','limited_launcher')
    require(observer in ('limited_launcher','elevated_ssh_session_0'),'Unexpected SV-040 process observer')
    if observer=='elevated_ssh_session_0':
        observer_pid=trace['observer_pid']
        require(type(observer_pid) is int and observer_pid>0
                and observer_pid not in (trace['launcher_pid'],trace['studio_pid'],trace['node_pid'])
                and trace.get('observer_session_id',0)==0
                and launch.get('processTraceObserver',observer)==observer
                and launch.get('processTraceObserverPid',observer_pid)==observer_pid,
                'Elevated SV-040 observer is not separate from the exact limited process lineage')
    if trace['status'] != 'PASS':
        require(trace['status'] in ('INCOMPLETE','UNSUPPORTED','FAIL'), 'Unexpected SV-040 trace status')
        status = 'FAIL' if trace['status']=='FAIL' and trace['gnuplot_seen'] is True else 'NOT_RUN'
        return {'status':status, 'reason':f'Owned process trace {trace["status"]}', 'gnuplot_seen':trace['gnuplot_seen']}
    def stamp(value):
        parsed=datetime.fromisoformat(value)
        require(parsed.utcoffset() is not None and parsed.utcoffset().total_seconds() == 0,
                'SV-040 trace timestamp must be UTC')
        fraction=re.search(r'[.]([0-9]+)',value)
        suffix=(((fraction[1] if fraction else '')+'0000000')[6:7])
        return parsed,int(suffix)
    start,end=map(stamp,(trace['window_start_utc'],trace['window_end_utc']))
    require(start<end,'Invalid SV-040 trace window')
    roots={trace['studio_pid']:'studio',trace['node_pid']:'node'}
    require(len(roots)==2 and all(type(pid) is int and pid>0 for pid in roots), 'SV-040 trace misses distinct owned roots')
    root_names={'studio':'tikzarium-studio-tauri.exe','node':'node.exe'}
    seen_roots,seen_starts,reused=set(),set(),set()
    active={}
    owned_names={'studio':[], 'node':[]}
    engine_runs,driver_runs=[],[]
    for event in sorted(trace['events'],key=lambda item:stamp(item['created_utc'])):
        pid,parent=event['pid'],event['parent_pid']
        name=ntpath.basename(event['name']).casefold()
        stamp_at=stamp(event['created_utc'])
        identity=pid,stamp_at
        require(type(pid) is int and pid>0 and type(parent) is int and parent>=0 and parent!=pid
                and identity not in seen_starts and start<=stamp_at<=end and name.endswith('.exe'),
                'Invalid or duplicate owned process start in SV-040 trace')
        require(observer!='elevated_ssh_session_0' or trace['observer_pid']!=pid,
                'Elevated SV-040 observer must remain outside the limited desktop process trace')
        seen_starts.add(identity)
        if pid in active:
            reused.add(pid)
            del active[pid]
        if pid in roots:
            root=roots[pid]
            require(root not in seen_roots and name==root_names[root] and parent==trace['launcher_pid'],
                    'Missing or repeated SV-040 process root under the original launcher')
            seen_roots.add(root)
            compiler_ancestor=None
        else:
            require(parent in active,'Orphaned or out-of-order SV-040 process ancestry')
            root,compiler_ancestor=active[parent]
        require(root==event['root'],'SV-040 trace root membership differs from recorded parent links')
        owned_names[root].append(name)
        if root=='studio' and re.fullmatch(r'(?:miktex-)?xelatex[.]exe',name):
            compiler_ancestor=pid
            engine_runs.append({'name':name,'pid':pid})
        if root=='studio' and re.fullmatch(r'(?:miktex-)?x?dvipdfmx[.]exe',name) and compiler_ancestor:
            driver_runs.append({'name':name,'pid':pid,'parent_pid':parent,'xelatex_ancestor_pid':compiler_ancestor})
        active[pid]=root,compiler_ancestor
    require(seen_roots=={'studio','node'} and trace['studio_root_seen'] is True and trace['node_root_seen'] is True and
            trace['xelatex_seen'] is True and trace['pdf_driver_seen'] is True and trace['gnuplot_seen'] is False
            and bool(engine_runs) and bool(driver_runs)
            and not any('gnuplot' in name for names in owned_names.values() for name in names),
            'SV-040 trace does not prove Studio-owned XeLaTeX/PDF driver with no observed Gnuplot process')
    return {'status':'PASS','owned_process_count':len(seen_starts),'reused_pids':sorted(reused),
            'studio_engine_starts':engine_runs,'studio_pdf_drivers':driver_runs,
            'observer':observer,'observer_pid_bound_in_launch':observer=='elevated_ssh_session_0' and
            launch.get('processTraceObserverPid')==trace['observer_pid'],
            'gnuplot_seen':False,'window_start_utc':trace['window_start_utc'],'window_end_utc':trace['window_end_utc']}


def standalone_trace_receipt(path,expected,item):
    with ZipFile(path) as archive:
        original_members(archive)
        report=read_json(archive.read('evidence/results.json'))
        identity=native_identity(archive,report,expected)
        records=report['fixtures']
        require(len(records)==1 and records[0]['key']=='SV-040','Trace proof must be a dedicated SV-040 native Build')
        require(list(report['phases'])==['SV-040-canonical'],'Trace proof must retain the successful canonical Build')
        events=[e for e in report['nativeIpc'] if e['command']=='tz_render_pdf_underlay'
                and e.get('ok') is True and e.get('responseHasPdf') is True and e.get('sourceDigest')]
        require(len(events)==1,'Trace proof must retain exactly one positive canonical Build')
        receipt=original_case(archive,report,records[0],events,item)
        trace=read_json(archive.read('process-trace.json'))
        return {**process_trace(trace,report['launch']), 'trace_zip_sha256':sha(path.read_bytes()),
                'exact_trace_build':identity, 'exact_source_sha256':receipt['source_sha256'],
                'original_trace_pdf_sha256':receipt['pdf_sha256']}

def native(args, manifest):
    expected=read_json(args.receipt.read_bytes())
    all_results, archived, errors = {}, [], {}
    wanted=set(args.case or (CANONICAL+ALIASES if args.include_sensitivity else CANONICAL))
    for path in args.proof:
        raw_digest=sha(path.read_bytes())
        for archive,label in archives(path):
            original_members(archive)
            report=read_json(archive.read('evidence/results.json'))
            identity=native_identity(archive,report,expected)
            records=report['fixtures']
            present=set(r['key'] for r in records)
            require(len(present)==len(records),'Native proof repeats a fixture')
            events=[event for event in report['nativeIpc'] if event['command']=='tz_render_pdf_underlay'
                    and event.get('ok') is True and event.get('responseHasPdf') is True and event.get('sourceDigest')]
            require(len(events)==len(records),'Expected one positive native Build per fixture')
            archived.append({'archive':label,'sha256':raw_digest,'native_build':identity})
            for record in records:
                key=record['key']
                if key not in wanted:continue
                require(key not in all_results and key not in errors,f'{key}: duplicate proof')
                try:
                    all_results[key]=original_case(archive,report,record,events,manifest[key])
                    if key=='SV-040':
                        all_results[key]['runtime_external_plot_process']={
                            'status':'NOT_RUN','reason':'No verified descendant process trace in this proof'}
                        if 'process-trace.json' in archive.namelist():
                            all_results[key]['runtime_external_plot_process']=process_trace(
                                read_json(archive.read('process-trace.json')),report['launch'])
                except (KeyError,ValueError,TypeError) as error:
                    errors[key]=str(error)
    for key in sorted(wanted-set(all_results)-set(errors)):
        errors[key]='Original matching baseline proof absent'
    response={}
    for key in ALIASES:
        if key in all_results and 'AK-F15_9' in all_results:
            response[key]=sensitivity(all_results,key)
        elif key in all_results:
            errors[key]='Pairwise sensitivity additionally requires original AK-F15_9 canonical proof'
    if args.trace_proof:
        require('SV-040' in all_results,'A separate trace may only supplement an accepted canonical SV-040 baseline')
        try:
            all_results['SV-040']['runtime_external_plot_process']=standalone_trace_receipt(
                args.trace_proof,expected,manifest['SV-040'])
        except (OSError,BadZipFile,ValueError,TypeError,KeyError) as error:
            all_results['SV-040']['runtime_external_plot_process']={'status':'NOT_RUN','reason':str(error)}
    blocked={k:v['runtime_external_plot_process'] for k,v in all_results.items() if
             v.get('runtime_external_plot_process',{}).get('status')=='NOT_RUN'}
    for key,result in all_results.items():
        process=result.get('runtime_external_plot_process',{})
        if process.get('status')=='FAIL':
            errors[key]=process['reason']
    return {'status':'FAIL' if errors else 'PARTIAL' if blocked else 'PASS','scope':'EXACT_NATIVE_PDF_L4_REPLAY',
            'cases':all_results,'archives':archived,'affine_sensitivity':response,'errors':errors,'blocked_checks':blocked}


def local(manifest):
    builds=read_json((ROOT/'build-local-results.json').read_bytes())
    results, errors = {}, {}
    for key in (*CANONICAL,*ALIASES):
        try:
            if key in ALIASES:
                base=ROOT/'historical-variant-smoke'/key
                disk=base/'figure.pdf'
                scope='HISTORICAL_NATIVE_SAVE_SMOKE_ONLY'
            else:
                base=ROOT/'baseline'/key
                disk=base/'figure.pdf'
                scope=builds[key]['scope']
                if scope=='FONT_ALIAS_DIAGNOSTIC_ONLY':
                    disk=ROOT/'font-diagnostic'/key/'figure.pdf'
                    require(disk.with_suffix('.tex').read_bytes()==(base/'figure.tex').read_bytes().replace(
                        b'{Charis SIL}',b'{Noto Serif}',1),'Diagnostic font alias changed other TeX bytes')
            results[key]={'scope':scope,**measure(key,manifest[key],(base/'figure.tex').read_bytes(),disk.read_bytes())}
        except (OSError,ValueError,KeyError,TypeError) as error:
            errors[key]=str(error)
    responses={}
    for key in ALIASES:
        if key in results and 'AK-F15_9' in results:
            responses[key]=sensitivity(results,key)
    return {'status':'FAIL' if errors else 'PASS','scope':'LOCAL_AND_HISTORICAL_SMOKE_ONLY',
            'cases':results,'errors':errors,'affine_sensitivity':responses}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof',type=Path,nargs='*')
    parser.add_argument('--receipt',type=Path)
    parser.add_argument('--trace-proof',type=Path,help='Dedicated original SV-040 run ZIP with owned process trace')
    parser.add_argument('--case',action='append',choices=CANONICAL+ALIASES)
    parser.add_argument('--include-sensitivity',action='store_true')
    parser.add_argument('--local-smoke',action='store_true')
    args=parser.parse_args()
    pinned=(ROOT/'sources.json').read_bytes()
    require(sha(pinned)==SOURCES_SHA256,'Pinned source manifest SHA-256 mismatch')
    manifest=read_json(pinned)['cases']
    if args.local_smoke:
        require(not args.proof and not args.receipt and not args.trace_proof,'Local smoke takes no native proofs')
        return local(manifest)
    require(args.proof and args.receipt,'Native replay requires original ZIP(s) and independent exact receipt')
    return native(args,manifest)


if __name__=='__main__':
    try: result=main()
    except (OSError,KeyError,TypeError,ValueError,BadZipFile) as error:
        result={'status':'FAIL','error':str(error)}
    sys.stdout.buffer.write((json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False)+'\n').encode())
    raise SystemExit({'PASS':0,'FAIL':1,'PARTIAL':2}[result['status']])
