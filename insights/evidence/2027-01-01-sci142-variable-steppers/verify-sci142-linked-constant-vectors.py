#!/usr/bin/env python3
"""Verify SCI142 linked zone/level motion from original PDF and native build receipts."""

import argparse
from collections import Counter
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import unicodedata
from zipfile import BadZipFile, ZipFile

import numpy as np
import pymupdf as pdf

ROOT = Path(__file__).resolve().parent
ORACLE_SHA = '866f86f1bcf498bed62f0217ae0d1f7937e3fe92e2da92bd029b729b3a3f0e54'
CASES = ('AK-F11_1', 'AK-F11_2', 'SV-024', 'SV-025')
PHASES = ('before', 'edited', 'undo')
BP = 72 / 2.54
STEP = .1 * BP
TOL = .02
STYLE = ('type','width','color','fill','dashes','lineCap','lineJoin','closePath',
         'even_odd','stroke_opacity','fill_opacity','level','scissor')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read_json(raw):
    return json.loads(raw.decode('utf-8-sig'))


def moved(value, x=0, y=0):
    if isinstance(value, pdf.Point):
        return value[0]+x, value[1]+y
    if isinstance(value, pdf.Rect):
        return moved(value.tl,x,y)+moved(value.br,x,y)
    if isinstance(value, (tuple,list,pdf.Quad)):
        return tuple(moved(item,x,y) for item in value)
    return value


def center(path,axis):
    return (path['rect'][axis]+path['rect'][axis+2])/2


def stroke(path,width):
    return abs((path.get('width') or 0) - width * 72/72.27) < .004


def simple_line(path):
    return path['type']=='s' and len(path['items'])==1 and path['items'][0][0]=='l'


def flat(path):
    p,q=path['items'][0][1:]
    return abs(q.y-p.y)<TOL


def vertical(path):
    p,q=path['items'][0][1:]
    return abs(q.x-p.x)<TOL


def close(a,b):
    if isinstance(a,tuple) and isinstance(b,tuple):
        return len(a)==len(b) and all(close(v,w) for v,w in zip(a,b))
    return abs(a-b)<=TOL if isinstance(a,float) and isinstance(b,float) else a==b


def read_pdf(raw):
    require(raw.startswith(b'%PDF-') and b'%%EOF' in raw[-1024:], 'Incomplete PDF')
    with pdf.open(stream=raw,filetype='pdf') as d:
        require(len(d)==1, 'Expected one page')
        page=d[0]
        pix=page.get_pixmap(dpi=144)
        return {'frame':tuple(page.rect),'paths':page.get_drawings(extended=True),
                'words':page.get_text('words'),'raster':pix.samples,
                'dimensions':(pix.width,pix.height,pix.n),'producer':d.metadata.get('producer','')}


def word_geometry(word,x=0,y=0):
    return word[4], (word[0]+x,word[1]+y,word[2]+x,word[3]+y)


def signature(path,x=0,y=0):
    return tuple(moved(path.get(k),x,y) for k in STYLE),moved(path['items'],x,y)


def ordered(paths,indices):
    return sorted(indices,key=lambda i:-center(paths[i],1))


class Motion:
    def __init__(self,a,b,offset):
        self.a=a['paths']
        self.b=b['paths']
        self.x,self.y=offset
        self.checked=set()
        require(len(self.a)==len(self.b),'Vector count changed')

    def group(self,indices,translations):
        require(len(indices)==len(translations),'Wrong number of expected shifts')
        for index, dy in zip(indices,translations):
            require(index not in self.checked,f'Vector {index} was counted twice')
            self.checked.add(index)
            require(close(signature(self.a[index],0,dy),signature(self.b[index],self.x,self.y)),
                    f'Wrong rigid shift for SVG/PDF vector {index}, expected y delta {dy:.5f} bp')

    def stem(self,index,delta_start,delta_end):
        require(index not in self.checked,f'Vector {index} was counted twice')
        self.checked.add(index)
        old,new=self.a[index],self.b[index]
        require(simple_line(old) and simple_line(new),'Expected a single pump stem')
        p,q=old['items'][0][1:]
        t,u=new['items'][0][1:]
        require(close(signature(old)[0],signature(new,self.x,self.y)[0]) and
                close(moved(p,0,delta_start),moved(t,self.x,self.y)) and
                close(moved(q,0,delta_end),moved(u,self.x,self.y)),f'Wrong pump stem: vector {index}')

    def finish(self):
        require(len(self.checked)==len(self.a),'Some vectors were not tested')


def shifted_words(a,b,offset,deltas):
    require(len(a)==len(b)==len(deltas),'Text word count changed')
    require(all(close(word_geometry(left,0,dy),word_geometry(right,*offset))
                for left,right,dy in zip(a,b,deltas)), 'One or more labels shifted unexpectedly')


def fixed_gamma(words):
    matches=[word for word in words if unicodedata.normalize('NFKC',word[4]).startswith('γ')]
    require(len(matches)==1,'Expected one fixed gamma label')
    return matches[0][:2]


def verify_zones(fig,a,b):
    zone_count=4 if fig=='AK-F11_1' else 3
    paths=a['paths']
    levels=[i for i,path in enumerate(paths) if simple_line(path) and flat(path) and stroke(path,.62) and
            abs(path['items'][0][2].x-path['items'][0][1].x-2.35*BP)<TOL]
    levels=ordered(paths,levels)
    require(len(levels)==13*zone_count,'Expected 13 level strokes per zone')
    centers=[center(paths[levels[i*13+6]],1) for i in range(zone_count)]
    require(all(abs(p-q-2.45*BP)<=TOL for p,q in zip(centers,centers[1:])), 'Wrong baseline zone spacing')

    pumps=ordered(paths,[i for i,path in enumerate(paths) if simple_line(path) and vertical(path) and stroke(path,.8)])
    expected_pumps=5 if zone_count==4 else 2
    require(len(pumps)==expected_pumps,'Wrong number of pump stems')
    if zone_count==4:
        start_a,start_b=(data['paths'][pumps[0]]['items'][0][1] for data in (a,b))
    else:
        start_a,start_b=(fixed_gamma(data['words']) for data in (a,b))
    offset=tuple(p-q for p,q in zip(start_a,start_b))
    motion=Motion(a,b,offset)
    def zone(y):
        return min(range(zone_count),key=lambda i:abs(y-centers[i]))

    motion.group(levels,[-STEP*(i//13) for i in range(len(levels))])
    profiles=ordered(paths,[i for i,path in enumerate(paths) if stroke(path,1.35) and len(path['items'])==179])
    require(len(profiles)==zone_count,'Expected one 180-sample profile per zone')
    motion.group(profiles,[-STEP*i for i in range(zone_count)])
    pump_x=paths[pumps[0]]['items'][0][1].x
    pump_heads=ordered(paths,[i for i,path in enumerate(paths) if path['type']=='fs' and stroke(path,.8) and
                              abs(center(path,0)-pump_x)<TOL])
    require(len(pump_heads)==expected_pumps,'Wrong number of axial pump arrowheads')
    starts,ends=([0,0,-1,-2,-3],[0,-1,-2,-3,0]) if zone_count==4 else ([0,-1],[-1,-2])
    for index,start,end in zip(pumps,starts,ends):
        motion.stem(index,start*STEP,end*STEP)
    motion.group(pump_heads,[end*STEP for end in ends])

    remaining=[i for i in range(len(paths)) if i not in motion.checked]
    continuum=0
    if zone_count==4:
        require(len(remaining)==16 and all(stroke(paths[i],.72) for i in remaining),'Expected four pairs of local axes and their heads')
        denominators=Counter(zone(center(paths[i],1)) for i in remaining)
        require(denominators == {i:4 for i in range(4)}, 'Incorrect local-axis distribution')
        motion.group(remaining,[-STEP*zone(center(paths[i],1)) for i in remaining])
    else:
        white=[i for i in remaining if paths[i]['type']=='f' and [op[0] for op in paths[i]['items']]==['re']]
        require(len(white)==1,'Expected one fixed label backdrop')
        motion.group(white,[0])
        remaining=[i for i in remaining if i not in motion.checked]
        counts=Counter((zone(center(paths[i],1)), 'ticks' if stroke(paths[i],.3) else
                       'continuum_box' if stroke(paths[i],.9) else 'outgoing') for i in remaining)
        require(counts=={(i,group):n for i in range(3) for group,n in
                         [('ticks',29),('continuum_box',1),('outgoing',6)]},'Wrong continuum or outgoing geometry families')
        continuum=87
        motion.group(remaining,[-STEP*zone(center(paths[i],1)) for i in remaining])
    motion.finish()

    word_moves=[]
    photon=0
    for word in a['words']:
        if word[4].startswith('ℏ'):
            word_moves.append(-STEP*(photon+.5))
            photon+=1
        elif zone_count==3 and word[0]>100:
            word_moves.append(0)
        else:
            word_moves.append(-STEP*zone((word[1]+word[3])/2))
    require(photon==zone_count-1,'Wrong photon-label count')
    shifted_words(a['words'],b['words'],offset,word_moves)

    observed=[center(b['paths'][levels[i*13+6]],1)+offset[1]-centers[i] for i in range(zone_count)]
    return {'baseline_zone_spacing_bp':round(centers[0]-centers[1],5),
            'edited_zone_spacing_bp':round(center(b['paths'][levels[6]],1)-center(b['paths'][levels[19]],1),5),
            'relative_zone_shifts_y_bp':[round(x,5) for x in observed],
            'profiles_preserved':zone_count,'levels_preserved':len(levels),'continuum_ticks_preserved':continuum,
            'pump_stems_checked':expected_pumps,'words_checked':len(word_moves),'vectors_checked':len(paths),
            'page_origin_correction_bp':[round(v,5) for v in offset]}


def verify_levels(fig,a,b):
    paths=a['paths']
    levels=[i for i,path in enumerate(paths) if simple_line(path) and flat(path) and stroke(path,.4)]
    require(len(levels)==8,'Expected four upper and four lower level strokes')
    upper=sorted(levels,key=lambda i:center(paths[i],1))[:4]
    lower=[i for i in levels if i not in upper]
    upper.sort(key=lambda i:center(paths[i],0))
    lower.sort(key=lambda i:center(paths[i],0))
    first=min(lower,key=lambda i:center(paths[i],0))
    offset=tuple(v-w for v,w in zip(paths[first]['items'][0][1],b['paths'][first]['items'][0][1]))
    motion=Motion(a,b,offset)
    motion.group(lower,[0]*4)
    motion.group(upper,[-STEP]*4)

    circles=sorted([i for i,path in enumerate(paths) if path['type']=='fs' and [item[0] for item in path['items']]==['c']*4],
                   key=lambda i:center(paths[i],0))
    require(len(circles)==4,'Expected four circular markers')
    attached_to_upper={0} if fig=='SV-024' else {0,2}
    for column,circle in enumerate(circles):
        bound=upper[column] if column in attached_to_upper else lower[column]
        require(all(abs(center(paths[circle],axis)-center(paths[bound],axis))<=TOL for axis in (0,1)),
                f'Baseline marker-to-level binding differs in column {column+1}')
    motion.group(circles,[-STEP if i in attached_to_upper else 0 for i in range(4)])
    motion.finish()
    require([w[4] for w in a['words']]==['+','⇒','+'], 'Expected both plus signs and the implication label')
    shifted_words(a['words'],b['words'],offset,[-STEP/2]*3)
    level_shifts=[center(b['paths'][i],1)+offset[1]-center(paths[i],1) for i in upper]
    glyph_shifts=[next_word[1]+offset[1]-word[1] for word,next_word in zip(a['words'],b['words'])]
    return {'upper_level_shifts_y_bp':[round(y,5) for y in level_shifts],
            'middle_glyph_shifts_y_bp':[round(y,5) for y in glyph_shifts],
            'lower_levels_preserved':4,'upper_markers_moved':['abcd'[i] for i in sorted(attached_to_upper)],
            'lower_markers_preserved':4-len(attached_to_upper),
            'vectors_checked':len(paths),'words_checked':3,'page_origin_correction_bp':[round(v,5) for v in offset]}


def compare(fig,streams,reference=None):
    before,edited,undo=map(read_pdf,streams)
    require(before['frame']==undo['frame'] and before['producer']==undo['producer'] and
            before['raster']==undo['raster'] and [signature(p) for p in before['paths']]==
            [signature(p) for p in undo['paths']] and before['words']==undo['words'],
            'Undo did not reproduce original vectors, text and pixels')
    require(before['raster']!=edited['raster'],'No visible edit')
    geometry=verify_zones(fig,before,edited) if fig.startswith('AK-') else verify_levels(fig,before,edited)
    if reference is not None:
        baseline=read_pdf(reference)
        require(close(before['frame'],baseline['frame']) and
                close(tuple(signature(p) for p in before['paths']),tuple(signature(p) for p in baseline['paths'])) and
                close(tuple(word_geometry(w) for w in before['words']),tuple(word_geometry(w) for w in baseline['words'])),
                'Diagnostic baseline geometry/text differs from protected reference')
        require(before['dimensions']==baseline['dimensions'],'Diagnostic reference raster dimensions differ')
        channels=before['dimensions'][2]
        a=np.frombuffer(before['raster'],np.uint8).reshape((-1,channels))
        b=np.frombuffer(baseline['raster'],np.uint8).reshape((-1,channels))
        geometry['protected_reference_compatible_geometry_and_text']=True
        geometry['protected_reference_different_pixels_144dpi']=int(np.count_nonzero(np.any(a!=b,axis=1)))
        geometry['protected_reference_sha256']=sha(reference)
    return {**geometry,'page_height_bp':[round(stage['frame'][3],3) for stage in (before,edited,undo)],
            'undo_exact_geometry_text_raster':True,'pdf_sha256':dict(zip(PHASES,map(sha,streams))),
            'raster_sha256':{k:sha(d['raster']) for k,d in zip(PHASES,(before,edited,undo))}}


def native_binding(archive,prefix,report,key,phase,raw,expected):
    ident=f'{key}-{phase}'
    record=report['phases'][ident]
    require(record['sourceSha256']==expected and record['pdfSha256']==sha(raw),f'{ident}: incorrect native Save/Build')
    require('XeLaTeX' in record['freshness'] and 'XeLaTeX' in record['engineLabel'],f'{ident}: missing engine receipt')
    fls=archive.read(f'{prefix}evidence/{ident}.fls')
    require(sha(fls)==record['recorder']['sha256'] and re.search(
            rb'^INPUT [^\r\n]*[\\/]xelatex\.fmt\r?$',fls,re.MULTILINE|re.IGNORECASE),f'{ident}: incorrect recorder')
    require(phase!='undo' or record['undoCount']==1,f'{ident}: expected one Undo')
    return record['engineLabel']


def runs(path):
    with ZipFile(path) as outer:
        inner=[name for name in outer.namelist() if re.fullmatch(r'proofs/run-[0-9]+\.zip',name)]
        if not inner:
            yield outer,path.name
        else:
            for name in inner:
                with ZipFile(BytesIO(outer.read(name))) as child:
                    yield child,f'{path.name}:{name}'


def verify(inputs,cases,oracle,local,ref_dir):
    raw=oracle.read_bytes().replace(b'\r\n', b'\n')
    require(sha(raw)==ORACLE_SHA,'Unexpected linked-constant source oracle')
    manifest=read_json(raw)
    expectations={item['id']:item for item in manifest['cases']}
    require(tuple(expectations)==CASES,'Unexpected fixture IDs')
    if local:
        require(len(inputs)==1 and sha(inputs[0].read_bytes())==manifest['archive_sha256'],'Use the exact local PDF archive')
    res={'status':'FAIL','scope':'LOCAL_SOURCE_AND_ENGINE_PREFLIGHT' if local else 'NATIVE_PDF_GEOMETRY',
         'archive_sha256':{},'cases':{},'errors':{}}
    builds=set()
    for path in inputs:
        res['archive_sha256'][path.name]=sha(path.read_bytes())
        for archive,label in runs(path):
            names=archive.namelist()
            require(len(names)==len(set(names)) and archive.testzip() is None,f'{label}: ZIP integrity problem')
            prefix,report='',None
            if not local:
                receipts=[name for name in names if re.fullmatch(r'(?:.*/)?evidence/results\.json',name)]
                require(len(receipts)==1,f'{label}: expected one original results.json')
                prefix=receipts[0].removesuffix('evidence/results.json')
                report=read_json(archive.read(receipts[0]))
                launch=read_json(archive.read(prefix+'launch.json'))
                proof=read_json(archive.read(prefix+'PROVENANCE.json'))
                require(report['launch']==launch and proof['source_sha']==launch['sourceSha']==report['sourceSha']
                        and proof['app_sha256']==launch['exeSha256'] and int(launch['build'])>=22000,
                        f'{label}: native launch provenance mismatch')
                builds.add((launch['sourceSha'],launch['exeSha256']))
            for fig in cases:
                stems=[f'{prefix}evidence/{fig}-{phase}' for phase in PHASES]
                if not any(stem+'.pdf' in names for stem in stems):
                    continue
                require(fig not in res['cases'] and fig not in res['errors'],f'{fig}: duplicate proof')
                try:
                    streams,engines=[],set()
                    for stem,phase in zip(stems,PHASES):
                        item=expectations[fig]['phases'][phase]
                        require(sha(archive.read(stem+'.tex'))==item['source_sha256'],f'{fig}-{phase}: saved TeX differs')
                        data=archive.read(stem+'.pdf')
                        if local:
                            require(sha(data)==item['pdf_sha256'],f'{fig}-{phase}: wrong local PDF')
                        else:
                            engines.add(native_binding(archive,prefix,report,fig,phase,data,item['source_sha256']))
                        streams.append(data)
                    require(len(engines)<=1,f'{fig}: XeLaTeX engine changed between phases')
                    reference=(ref_dir/'SR'/(fig+'.pdf')).read_bytes() if local and ref_dir and fig.startswith('SV-') else None
                    res['cases'][fig]={**compare(fig,streams,reference),'archive':label,
                                       'engine':next(iter(engines),manifest['engine']),
                                       'render_mode':expectations[fig]['render_mode'] if local else 'NATIVE'}
                except (KeyError,ValueError,TypeError,RuntimeError) as error:
                    res['errors'][fig]=str(error)
    require(len(builds)<=1,'Different native source/exe pairs used')
    for fig in cases:
        if fig not in res['cases'] and fig not in res['errors']:
            res['errors'][fig]='No original PDF evidence found'
    if not res['errors']:
        res['status']='PASS'
    return res


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof',type=Path,nargs='+')
    parser.add_argument('--case',action='append',choices=CASES)
    parser.add_argument('--local-smoke',action='store_true')
    parser.add_argument('--oracle',type=Path,default=ROOT/'local-builds.json')
    parser.add_argument('--reference-dir',type=Path,help='Protected R4 reference root, for local Sarov diagnostic')
    args=parser.parse_args()
    try:
        result=verify(args.proof,list(dict.fromkeys(args.case or CASES)),args.oracle,args.local_smoke,args.reference_dir)
    except (OSError,ValueError,KeyError,TypeError,BadZipFile) as error:
        result={'status':'FAIL','errors':{'archive':str(error)}}
    print(json.dumps(result,indent=2,allow_nan=False))
    return 0 if result['status']=='PASS' else 1


if __name__=='__main__':
    raise SystemExit(main())
