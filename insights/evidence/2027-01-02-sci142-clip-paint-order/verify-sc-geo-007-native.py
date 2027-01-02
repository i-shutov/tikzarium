#!/usr/bin/env python3
"""Replay SC-GEO-007 from the exact native Sketch, Inspector, and Build receipts."""

import argparse
from hashlib import sha256
from io import BytesIO
import json
import math
import ntpath
from pathlib import Path
import re
import sys
from zipfile import BadZipFile, ZipFile

from PIL import Image
import pymupdf as pdf

ROOT = Path(__file__).resolve().parent
KEY = 'SC-GEO-007'
PHASE = KEY + '-canonical'
MANIFEST_SHA = '0d5c60dbda7401422cb774bf6742b3a9655a615f540a83587f8adcb00cfc1dc8'
COLORS = {'red': (255,0,0), 'blue': (0,0,255)}
BP_PER_CM = 72. / 2.54
SAMPLES = ((0,0),(-2,0),(2,0),(0,-2),(0,2))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(raw):
    return sha256(raw).hexdigest()


def read_json(raw):
    return json.loads(raw.decode('utf-8-sig'))


def windows_path(path):
    if path.startswith('\\\\?\\'):
        path = path[4:]
    require(ntpath.isabs(path) and ntpath.splitdrive(path)[0], 'Absolute Windows path expected')
    return ntpath.normcase(ntpath.normpath(path))


def point_in_raster(world, bounds, dimensions):
    x,y=world
    left,bottom,right,top=bounds
    width,height=dimensions
    return (math.floor((x-left)*width/(right-left)+.5),
            math.floor((top-y)*height/(top-bottom)+.5))


def pixel_check(image, pixel, color):
    x,y=pixel
    require(2<=x<image.width-2 and 2<=y<image.height-2,'Color sample is outside the visible raster')
    pixels=[list(image.getpixel((x+dx,y+dy))) for dx,dy in SAMPLES]
    require(all(p[3]==255 and all(abs(v-e)<=5 for v,e in zip(p[:3],COLORS[color])) for p in pixels),
            f'Expected {color} at pixel {pixel}, saw {pixels}')
    return pixels


def read_image(raw):
    with Image.open(BytesIO(raw)) as image:
        require(image.format=='PNG','Expected original PNG screenshot/raster')
        return image.convert('RGBA')


def expected_color_points(image, manifest):
    result=[]
    for p in manifest['probes']:
        pixel=point_in_raster(p['world'],manifest['pageWorldBounds'],image.size)
        result.append({'name':p['name'],'world':p['world'],'color':p['color'],'pixel':list(pixel),
                       'samples':pixel_check(image,pixel,p['color'])})
    return result


def near_points(a,b,tolerance=.025):
    return len(a)==len(b) and all(abs(x-y)<=tolerance for x,y in zip(a,b))


def pdf_visibility(raw, manifest):
    require(raw.startswith(b'%PDF-') and b'%%EOF' in raw[-1024:],'Incomplete native PDF')
    with pdf.open(stream=raw,filetype='pdf') as doc:
        require(len(doc)==1 and doc[0].rotation==0,'Expected one upright PDF page')
        require((doc.metadata['creator'] or '').strip().startswith('XeTeX output ')
                and 'dvipdfmx' in (doc.metadata['producer'] or '').lower(),'Unexpected generating TeX engine')
        page=doc[0]
        require(near_points(tuple(page.rect),(0,0,10.5*BP_PER_CM,3.5*BP_PER_CM)),
                'PDF page lost the fixed world calibration')
        commands=page.get_drawings(extended=True)
        require([(op['type'],op['level'],op.get('fill')) for op in commands]==[
            ('fs',0,(0,0,1)),('clip',0,None),('fs',1,(1,0,0)),
            ('clip',0,None),('fs',1,(1,0,0)),('fs',0,(0,0,1)),
        ],'PDF draw/clip/fill order differs')
        to_page=lambda x,y:((x+.25)*BP_PER_CM,(3.25-y)*BP_PER_CM)
        measured_clips=[]
        for command,left,right in ((commands[1],1,3),(commands[3],7,9)):
            expected=(*to_page(left,3),*to_page(right,0))
            require(near_points(tuple(command['scissor']),expected),'PDF clip bounds differ from the actual source scope')
            measured_clips.append(list(command['scissor']))
        for command,left,right in ((commands[0],0,4),(commands[5],6,10)):
            require(near_points(tuple(command['rect']),(*to_page(left,3),*to_page(right,0))),
                    'PDF rectangle moved relative to its source world region')
        raster=page.get_pixmap(dpi=144,colorspace=pdf.csRGB,alpha=False)
        points=expected_color_points(read_image(raster.tobytes('png')),manifest)
        return {'frame_bp':list(page.rect),'clip_rectangles_bp':measured_clips,'points':points,
                'independent_pdf_render_dpi':144}


def check_sketch(archive, report, manifest):
    sketch=report['sketch']
    owners=manifest['owners']
    frames=sketch['actors']
    mapping={f['id']:f for f in frames}
    require([f['id'] for f in sorted(frames,key=lambda x:x['paintIndex'])]==[item['id'] for item in owners],
            'Sketch SVG source-paint ordering differs')
    for owner in owners:
        actor=mapping[owner['id']]
        require(actor['pointerEvents']=='fill' and actor['color']=='rgb('+', '.join(map(str,COLORS[owner['color']]))+')'
                and len(actor['clips'])==(1 if owner['color']=='red' else 0)
                and isinstance(actor['d'],str) and actor['d'],'Sketch shape properties differ')
    native=archive.read('evidence/sketch-before-selection.png')
    require(sha(native)==sketch['frameSha256'],'Sketch screenshot receipt mismatch')
    image=read_image(native)
    viewport=sketch['colors']['viewport']
    require(image.size==tuple(sketch['colors']['dimensions']) and all(v>0 for v in viewport),
            'Sketch raster dimensions differ')
    tests=manifest['probes']
    require(len(tests)==len(sketch['hitProbes'])==len(sketch['colors']['positions'])==len(sketch['points']),
            'Expected one native screenshot sample, hit and Inspector result per point')
    camera=None
    for target, position, hit, measured in zip(tests,sketch['points'],sketch['hitProbes'],sketch['colors']['positions']):
        require(target['name']==position['name']==hit['name']==measured['name'] and all(hit[k]==v for k,v in target.items()),
                'Wrong probe position or identity')
        rectangle=mapping[target['reference']]
        rx,ry,rw,rh=rectangle['box']
        a,b,c,d,e,f=rectangle['matrix']
        require(rw>0 and rh>0 and near_points((rw/rh,b,c),(4/3,0,0),.001) and a>0 and d>0,
                'World calibration rectangle or camera is invalid')
        if camera is None:
            camera=rectangle['matrix']
        require(near_points(camera,rectangle['matrix'],.001),'Same-document world probes use different camera transforms')
        x=rx+(target['world'][0]-target['left'])*rw/4
        y=ry+(3-target['world'][1])*rh/3
        screen=(a*x+c*y+e,b*x+d*y+f)
        require(near_points(screen,(position['x'],position['y']),.001)
                and near_points(screen,(hit['screen']['x'],hit['screen']['y']),.001),'Recorded native pointer was not at its world point')
        expected_pixel=tuple(math.floor(p*extent/view+.5) for p,extent,view in zip(screen,image.size,viewport))
        require(list(expected_pixel)==measured['pixel']
                and pixel_check(image,expected_pixel,target['color'])==measured['samples'],
                'Independent Sketch screenshot sample differs')
        press=hit['press']
        require(hit['domHit']=={'actual':target['owner'],'same':True} and press['owner']==target['owner']
                and press['trusted'] is True and press['type']=='mouse' and press['button']==0
                and near_points((press['x'],press['y']),screen,2.1),'Hit test or trusted native mouse position differs')
        obj=next(owner for owner in owners if owner['id']==target['owner'])
        inspector=hit['inspector']
        require(inspector['line']==obj['line'] and inspector['heading'] and
                (inspector['authoredSource']==obj['text'] or
                 (inspector['authoredSource'] is None and inspector['fill']==obj['color'])),
                'Inspector belongs to the wrong Sketch owner')
        require(archive.read('evidence/hit-'+target['name']+'-screen.png').startswith(b'\x89PNG\r\n\x1a\n'),
                'Missing original Inspector screenshot')
    return {'screenshot_sha256':sha(native),'verified_samples':len(tests),'trusted_hits':len(tests),
            'painted_owners':[item['id'] for item in owners]}


def native(archive_path, receipt_path, manifest, exact_manifest):
    receipt=read_json(receipt_path.read_bytes())
    with ZipFile(archive_path) as archive:
        members=archive.namelist()
        require(len(members)==len(set(members)) and archive.testzip() is None,'Corrupt or duplicate original ZIP member')
        report=read_json(archive.read('evidence/results.json'))
        provenance=read_json(archive.read('PROVENANCE.json'))
        launch=read_json(archive.read('launch.json'))
        require(report['status']=='PASS' and report['step']=='complete' and report['errors']==[],
                'Native scenario did not finish: '+str(report.get('step')))
        fields=('source_sha','app_sha256','frontend_sha256','source_archive_sha256')
        require(all(receipt[f]==provenance[f] for f in fields)
                and provenance['source_sha']==launch['sourceSha']==report['sourceSha']
                and provenance['app_sha256']==launch['exeSha256'] and launch['additionalExeHashVerified'] is True
                and provenance['frontend_sha256']==launch['frontendSha256'] and report['launch']==launch
                and provenance['profile']==launch['builtProfile']=='dev/custom-protocol' and provenance['cargo_exit']==0,
                'Exact independent build receipt mismatch')
        web=report['webview']
        require(re.fullmatch(r'Microsoft Windows 11\b.*',launch['os']) and launch['session']>0 and int(launch['build'])>=22000
                and web['url'] in ('http://tauri.localhost/','https://tauri.localhost/')
                and re.fullmatch(r'(?:Edg|Chrome)/[0-9.]+',web['browser']),'Expected native Win11 WebView2')
        require(read_json(archive.read('cleanup.json'))=={'task_result':0,'port_open':False,'task_registered':False}
                and archive.read('exit-code.txt').decode('utf-8-sig').strip()=='0','Native task/process cleanup failed')
        require(archive.read('evidence/fixture-manifest.json')==exact_manifest
                and report['fixtureManifestSha256']==MANIFEST_SHA,'Unexpected authored fixture')
        opened=report['opens'][KEY]
        inv=opened['nativeOpen']
        require(report['openMethod']==opened['method']=='staged-picker-path-only'
                and opened['studioPid']==launch['launchPid'] and opened['injectedPickerResults']==1 and opened['observedNativeOpens']==1
                and opened['error'] is None and inv['command']=='tz_open_document'
                and inv['responseStatus']==200 and inv['responseKind']=='ok'
                and windows_path(inv['requestedPath'])==windows_path(inv['responsePath'])==windows_path(opened['stagedPath'])
                and inv['sourceSha256']==manifest['sha256'] and inv['requestedDocId'] and inv['requestedDocId']==inv['responseDocId'],
                'Genuine Rust Open/source receipt mismatched')
        require(list(report['phases'])==[PHASE],'Expected one complete current PDF Build')
        record=report['phases'][PHASE]
        source,payload,raw_png,fls=(archive.read(f'evidence/{PHASE}.{ext}') for ext in ('tex','pdf','png','fls'))
        require(sha(source)==manifest['sha256']==record['sourceSha256']==report['unchangedSourceSha256']
                and archive.read(f'projects/{KEY}/{KEY}.tex')==source,'Source changed between actual Rust Open, Sketch and Build')
        require(sha(payload)==record['pdfSha256'] and sha(raw_png)==record['rasterSha256']
                and sha(fls)==record['recorder']['sha256']
                and re.search(rb'^INPUT [^\r\n]*[\\/]xelatex\.fmt\r?$',fls,re.I|re.M),'Original PDF/raster/TeX recorder mismatch')
        require(re.search(rf'Актуален\s*·\s*ревизия #{record["revision"]}\b',record['freshness'])
                and 'XeLaTeX' in record['engineLabel'] and 'XeLaTeX' in record['freshness']
                and record['dependencyHashesVerified'] is True and record['buildOrdinal']==1,
                'Expected one fresh XeLaTeX Build at the original saved revision')
        events=report['nativeIpc']
        positive=[e for e in events if e['command']=='tz_render_pdf_underlay'
                  and e.get('ok') is True and e.get('responseHasPdf') is True]
        require(len(positive)==1,'Expected one positive native renderer response')
        [event]=positive
        require(events[record['ipcIndex']]==event and event['status']==200 and event['responseHasRaster'] is True
                and event['sourceDigest']==manifest['sha256'] and str(event['revision'])==str(record['revision'])
                and event['dependencyHashesVerified'] is True and event['dependenciesCount']==record['dependenciesCount'],
                'Stale or unrelated native Build IPC result')
        image=read_image(raw_png)
        require(list(image.size)==record['dimensions']==report['pdfColors']['dimensions'],'Native PNG dimensions differ')
        computed=expected_color_points(image,manifest)
        for actual,observed in zip(computed,report['pdfColors']['positions'],strict=True):
            require(all(actual[k]==observed[k] for k in ('name','pixel','samples')),'Native PDF build PNG color receipt mismatch')
        return {'status':'PASS','scope':'NATIVE_SKETCH_AND_PDF','native_commit':provenance['source_sha'],
                'archive_sha256':sha(archive_path.read_bytes()),'fixture_sha256':sha(source),
                'sketch':check_sketch(archive,report,manifest),'pdf':pdf_visibility(payload,manifest),
                'native_pdf_sha256':sha(payload),'native_png_sha256':sha(raw_png),
                'recovered_build_failures':report.get('buildRetries',[])}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('proof',type=Path)
    mode=parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--receipt',type=Path)
    mode.add_argument('--local-pdf-shape',action='store_true')
    args=parser.parse_args()
    raw_manifest=(ROOT/'fixtures.json').read_bytes()
    require(sha(raw_manifest)==MANIFEST_SHA,'Unexpected verified fixture manifest')
    manifest=read_json(raw_manifest)
    if args.local_pdf_shape:
        return {'status':'PASS','scope':'LOCAL_PDF_ONLY','pdf':pdf_visibility(args.proof.read_bytes(),manifest)}
    return native(args.proof,args.receipt,manifest,raw_manifest)


if __name__=='__main__':
    try: result=main()
    except (OSError,BadZipFile,RuntimeError,ValueError,TypeError,KeyError) as error:
        result={'status':'FAIL','error':str(error)}
    sys.stdout.buffer.write((json.dumps(result,ensure_ascii=False,indent=2)+'\n').encode())
    raise SystemExit(0 if result['status']=='PASS' else 1)
