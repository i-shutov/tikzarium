#!/usr/bin/env python3
"""Verify the SV-008 right-mirror edit and its linked PDF geometry."""

import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import BadZipFile, ZipFile

import pymupdf as pdf
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parent
ORACLE_SHA = 'ab0123d8ab41281f2f68061f6b024e8b42e4692a408e1599881337fe8a0a0c24'
PROTECTED_SHA = '8cd3d077b5fb332f0899e95f8aabf7d336c6beca58110568f73d17bb834abf6d'
PHASES = ('before', 'edited', 'undo')
BP = 72/2.54
DX = .10*BP
TOL = .02
CAPTION = slice(11, 15)
TEXT = 'Zz=0R1z=LR2IВыхI1K1I2K2'
KINDS = ('l','cc','re','l','re','re','l','re','l','cc','l','l','cc','l','cc','l','cc','l','cc')
STYLE = ('type','width','color','fill','dashes','lineCap','lineJoin','closePath',
         'even_odd','stroke_opacity','fill_opacity','level','scissor')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read_json(raw):
    return json.loads(raw.decode('utf-8-sig'))


def translated(value,x=0,y=0):
    if isinstance(value,pdf.Point):
        return value[0]+x,value[1]+y
    if isinstance(value,pdf.Rect):
        return translated(value.tl,x,y)+translated(value.br,x,y)
    if isinstance(value,(tuple,list,pdf.Quad)):
        return tuple(translated(part,x,y) for part in value)
    return value


def close(a,b):
    if isinstance(a,tuple) and isinstance(b,tuple):
        return len(a)==len(b) and all(close(v,w) for v,w in zip(a,b))
    return abs(a-b)<=TOL if isinstance(a,(int,float)) and isinstance(b,(int,float)) else a==b


def signature(path,x=0,y=0):
    return tuple(translated(path.get(k),x,y) for k in STYLE),translated(path['items'],x,y)


def glyph_signature(glyph,x=0,y=0):
    text,font,size,origin,rect=glyph
    return text,font,size,(origin[0]+x,origin[1]+y),(rect[0]+x,rect[1]+y,rect[2]+x,rect[3]+y)


def hatch_signatures(raw):
    reader=PdfReader(BytesIO(raw))
    page=reader.pages[0]
    resources=page['/Resources']['/Pattern']
    result=[]
    for args,command in page.get_contents().operations:
        if command==b'scn' and args and args[-1] in resources:
            tile=resources[args[-1]]
            keys=('/PatternType','/PaintType','/TilingType','/Matrix','/BBox','/XStep','/YStep')
            require(list(args[:-1])==[0,0,1] and tile['/PatternType']==1 and tile['/PaintType']==2,
                    'Expected the original blue uncolored hatching')
            content=tile.get_data()
            segment=re.search(rb'([-\d.]+)\s+([-\d.]+)\s+m\s+([-\d.]+)\s+([-\d.]+)\s+l\s+S',content)
            require(segment is not None, 'Unknown hatch tile geometry')
            x1,y1,x2,y2=map(float,segment.groups())
            require(x2>x1 and y2<y1 and abs((x2-x1)+(y2-y1))<.00005,'Expected north-west hatch tile')
            result.append(tuple(str(tile[k]) for k in keys)+(sha(content),))
    require(len(result)==2 and result[0]==result[1],'Expected two equal hatch resources')
    return tuple(result)


def extract(raw):
    require(raw.startswith(b'%PDF-') and b'%%EOF' in raw[-1024:],'Incomplete PDF')
    with pdf.open(stream=raw,filetype='pdf') as d:
        require(len(d)==1,'Expected one page')
        page=d[0]
        paths=page.get_drawings(extended=True)
        require(tuple(''.join(i[0] for i in p['items']) for p in paths)==KINDS,'Unexpected PDF drawing topology')
        require([i for i,p in enumerate(paths) if p['type']=='clip']==[2,5],'Expected two independent mirror clips')
        glyphs=[(char['c'],span['font'],span['size'],tuple(char['origin']),tuple(char['bbox']))
                for block in page.get_text('rawdict')['blocks'] if block['type']==0
                for line in block['lines'] for span in line['spans'] for char in span['chars'] if char['c'].strip()]
        require(''.join(g[0] for g in glyphs)==TEXT,'Missing or changed SVG/PDF label text')
        raster=page.get_pixmap(dpi=144)
        return {'frame':tuple(page.rect),'paths':paths,'glyphs':glyphs,'raster_sha256':sha(raster.samples),
                'hatch':hatch_signatures(raw),'producer':d.metadata.get('producer','')}


def start(data):
    return data['paths'][0]['items'][0][1]


def origin_offset(a,b):
    return tuple(x-y for x,y in zip(start(a),start(b)))


def phase_relationship(data,rmirr):
    paths=data['paths']
    left,right=paths[4]['rect'],paths[7]['rect']
    axis=paths[0]['items'][0][1]
    require(close(tuple(paths[2]['scissor']),tuple(left)) and close(tuple(paths[5]['scissor']),tuple(right)),
            'Mirror clip no longer follows its rectangle')
    require(close((left.width,right.width,left.height,right.height),(.15*BP,.15*BP,3*BP,3*BP)),
            'Mirror thickness ww or height changed')
    require(close((left.x0-axis.x,left.x1-axis.x,right.x0-left.x1,right.x1-left.x1),
                  (.85*BP,BP,rmirr*BP,(rmirr+.15)*BP)), 'Mirror placement or gap differs')
    require(close((left.y0-axis.y,left.y1-axis.y,right.y0-axis.y,right.y1-axis.y),
                  (-1.5*BP,1.5*BP,-1.5*BP,1.5*BP)), 'Mirror heights moved off the axis')

    output_start=paths[8]['items'][0][1]
    _,return_start,return_end=paths[10]['items'][0]
    output_tip=paths[9]['rect'].x1+paths[9]['width']/2
    require(close((output_start.x,return_start.x,return_end.x,output_start.y-axis.y,return_start.y-axis.y),
                  (left.x1,left.x1,right.x0,-BP,BP)),
            'A ray is no longer bound to the corresponding mirror face')
    require(close(output_tip-right.x0,BP),'Output ray does not extend one centimeter beyond R2 inner face')

    glyphs=data['glyphs']
    labels=[(glyphs[i][4][0]+glyphs[j][4][2])/2 for i,j in ((1,3),(6,8))]
    require(all(abs(label-rect.x0-rect.width/2)<=.04 for label,rect in zip(labels,(left,right))),
            'The z=0 / z=L label no longer centers under its mirror')
    return {'inner_face_gap_bp':round(right.x0-left.x1,5),
            'mirror_thickness_bp':round(right.width,5),
            'mirror_center_separation_bp':round((right.x0+right.x1-left.x0-left.x1)/2,5),
            'ray_overhang_bp':round(output_tip-right.x0,5),
            'left_mirror_local_cm':[-.15,0], 'right_mirror_local_cm':[rmirr,round(rmirr+.15,2)]}


def compare(raw_pdfs,native=False,reference=None):
    before,edited,undo=map(extract,raw_pdfs)
    require(before['frame']==undo['frame'] and before['producer']==undo['producer']
            and before['hatch']==edited['hatch']==undo['hatch'] and before['glyphs']==undo['glyphs']
            and [signature(p) for p in before['paths']]==[signature(p) for p in undo['paths']]
            and before['raster_sha256']==undo['raster_sha256'],'Undo or original hatch resource changed')
    require(before['raster_sha256']!=edited['raster_sha256'],'No visible edit')
    require(close((edited['frame'][2]-before['frame'][2],edited['frame'][3]-before['frame'][3]),(DX,0)),
            'Page frame did not grow solely with the translated output label')
    a,b=before['paths'],edited['paths']
    off=origin_offset(before,edited)
    moved_paths={5,7,9}
    endpoint_paths={8,10}
    for i,(left,right) in enumerate(zip(a,b)):
        if i in endpoint_paths:
            require(close(signature(left)[0],signature(right,*off)[0]),f'Ray {i}: stroke style differs')
            _,p,q=left['items'][0]
            _,r,s=right['items'][0]
            require(close(translated(p),translated(r,*off)) and close(translated(q,DX),translated(s,*off)),
                    f'Ray {i}: only its R2-dependent endpoint should move')
        else:
            require(close(signature(left,DX if i in moved_paths else 0),signature(right,*off)),
                    f'Path {i}: wrong mirror, arrowhead or stationary geometry')

    moves=[]
    for i,(left,right) in enumerate(zip(before['glyphs'],edited['glyphs'])):
        dx=DX if 6<=i<=14 else 0
        require(close(glyph_signature(left,dx),glyph_signature(right,*off)),f'Glyph {i} has wrong placement or font')
        if dx:
            moves.append(right[3][0]+off[0]-left[3][0])
    cyr_fonts=sorted({g[1] for g in before['glyphs'][12:15]})
    if native:
        require(all('charissil' in re.sub(r'[^a-z]','',font.lower()) for font in cyr_fonts),
                'Native Cyrillic output label did not use Charis SIL')

    details={}
    if reference is not None:
        require(sha(reference)==PROTECTED_SHA,'Unexpected protected reference PDF checksum')
        published=extract(reference)
        ref_off=origin_offset(published,before)
        require(all(close(signature(p),signature(q,*ref_off)) for p,q in zip(published['paths'],before['paths'])),
                'Local diagnostic vector geometry differs from protected reference')
        require(all(close(glyph_signature(p),glyph_signature(q,*ref_off))
                    for i,(p,q) in enumerate(zip(published['glyphs'],before['glyphs'])) if not CAPTION.start<=i<CAPTION.stop),
                'Local diagnostic has a text difference beyond the font-dependent output caption')
        details={'protected_reference_geometry_match':True,'protected_reference_sha256':sha(reference),
                 'reference_excluded_caption':'IВых','published_cyrillic_font':published['glyphs'][12][1],
                 'local_and_published_width_bp':[round(x['frame'][2],3) for x in (before,published)]}
    return {
        **details,'geometry_before':phase_relationship(before,4.35),'geometry_edited':phase_relationship(edited,4.45),
        'translated_vectors':len(moved_paths),'dependent_ray_endpoints':len(endpoint_paths),
        'stationary_vectors':len(a)-len(moved_paths)-len(endpoint_paths),
        'translated_glyphs':len(moves),'stationary_glyphs':len(TEXT)-len(moves),
        'glyph_translation_x_bp':[round(min(moves),5),round(max(moves),5)],
        'page_width_bp':[round(x['frame'][2],3) for x in (before,edited,undo)],
        'cyrillic_output_fonts':cyr_fonts,'producer':before['producer'],
        'undo_exact_geometry_text_raster':True,'pdf_sha256':dict(zip(PHASES,map(sha,raw_pdfs))),
        'raster_sha256':{k:v['raster_sha256'] for k,v in zip(PHASES,(before,edited,undo))},
    }


def native_receipt(archive,prefix,report,expected_receipt):
    launch=read_json(archive.read(prefix+'launch.json'))
    proof=read_json(archive.read(prefix+'PROVENANCE.json'))
    require(report['launch']==launch and proof['source_sha']==launch['sourceSha']==report['sourceSha']
            and proof['app_sha256']==launch['exeSha256'] and int(launch['build'])>=22000,
            'Native launch does not match build provenance')
    if expected_receipt:
        verify=read_json(expected_receipt.read_bytes())
        require(all(verify[key]==proof[key] for key in ('source_sha','app_sha256','frontend_sha256','source_archive_sha256')),
                'Proof build does not match the independent exact build receipt')
    return {'source_sha':launch['sourceSha'],'exe_sha256':launch['exeSha256'],
            'independent_exact_receipt_supplied':bool(expected_receipt)}


def native_phase(archive,stem,tag,phase,report,raw,source_sha):
    item=report['phases'][tag]
    revision=str(item['revision'])
    require(item['sourceSha256']==source_sha and item['pdfSha256']==sha(raw),f'{tag}: Build mismatch')
    require('XeLaTeX' in item['engineLabel'] and 'XeLaTeX' in item['freshness'] and
            re.search(rf'Актуален\s*·\s*ревизия #{revision}\b',item['freshness']),f'{tag}: wrong native build revision')
    events=[event for event in report['nativeIpc'] if event.get('command')=='tz_render_pdf_underlay'
            and event.get('ok') is True and event.get('sourceDigest') and event.get('responseHasPdf') is True]
    ordinal=item['buildOrdinal']
    require(type(ordinal) is int and 1<=ordinal<=len(events),f'{tag}: missing native Build ordinal')
    event=events[ordinal-1]
    require(event['status']==200 and event['sourceDigest']==source_sha and str(event['revision'])==revision and
            event['dependencyHashesVerified'] is True and item['dependencyHashesVerified'] is True,
            f'{tag}: stale or unmatched native XeLaTeX IPC')
    fls=archive.read(stem+'.fls')
    require(sha(fls)==item['recorder']['sha256'] and re.search(
            rb'^INPUT [^\r\n]*[\\/]xelatex\.fmt\r?$',fls,re.MULTILINE|re.IGNORECASE),f'{tag}: recorder mismatch')
    require(phase!='undo' or item['undoCount']==1,f'{tag}: expected one Undo')
    return item['engineLabel']


def verify(archive_path,oracle_path,local,reference,receipt):
    oracle=oracle_path.read_bytes().replace(b'\r\n', b'\n')
    require(sha(oracle)==ORACLE_SHA,'Unexpected local source oracle')
    expected=read_json(oracle)
    archive_sha=sha(archive_path.read_bytes())
    if local:
        require(archive_sha==expected['archive_sha256'],'Local smoke expects the pinned diagnostic archive')
    with ZipFile(archive_path) as archive:
        names=archive.namelist()
        require(len(names)==len(set(names)) and archive.testzip() is None,'ZIP integrity failure')
        report,prefix,identity=None,'',{}
        if not local:
            results=[n for n in names if re.fullmatch(r'(?:.*/)?evidence/results\.json',n)]
            require(len(results)==1,'Expected one original results.json')
            prefix=results[0].removesuffix('evidence/results.json')
            report=read_json(archive.read(results[0]))
            identity=native_receipt(archive,prefix,report,receipt)
        streams, engines=[],set()
        for phase in PHASES:
            tag='SV-008-'+phase
            stem=prefix+'evidence/'+tag
            source_sha=expected['phases'][phase]['source_sha256']
            require(sha(archive.read(stem+'.tex'))==source_sha,f'{tag}: saved source differs')
            raw=archive.read(stem+'.pdf')
            if local:
                require(sha(raw)==expected['phases'][phase]['pdf_sha256'],f'{tag}: local PDF differs')
            else:
                engines.add(native_phase(archive,stem,tag,phase,report,raw,source_sha))
            streams.append(raw)
        require(len(engines)<=1,'XeLaTeX engine changed between phases')
    result=compare(streams,not local,reference.read_bytes() if reference else None)
    return {'status':'PASS','scope':expected['render_mode'] if local else 'NATIVE_PDF_GEOMETRY',
            'archive_sha256':archive_sha,'engine':next(iter(engines),expected['engine']),**identity,**result}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof',type=Path)
    parser.add_argument('--local-smoke',action='store_true')
    parser.add_argument('--oracle',type=Path,default=ROOT/'local-builds.json')
    parser.add_argument('--reference',type=Path)
    parser.add_argument('--receipt',type=Path,help='Independent exact native build receipt')
    args=parser.parse_args()
    try:
        result=verify(args.proof,args.oracle,args.local_smoke,args.reference,args.receipt)
    except (OSError,ValueError,TypeError,KeyError,RuntimeError,BadZipFile) as error:
        result={'status':'FAIL','error':str(error)}
    print(json.dumps(result,indent=2,allow_nan=False))
    return 0 if result['status']=='PASS' else 1


if __name__=='__main__':
    raise SystemExit(main())
