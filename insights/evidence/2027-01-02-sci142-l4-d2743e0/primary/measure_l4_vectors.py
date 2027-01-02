#!/usr/bin/env python3
"""Measure explicit SCI142 invariants on baseline PDF vector geometry."""

from collections import Counter
import math
import re
import unicodedata

CM = 72.0 / 2.54
POINT_TOLERANCE = .035


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def close(x, y, tolerance=POINT_TOLERANCE):
    return abs(x-y) <= tolerance


def coincides(a, b, tolerance=POINT_TOLERANCE):
    return math.dist(a,b) <= tolerance


def centroid(a, b):
    return tuple((x+y)/2 for x,y in zip(a,b))


def point_map(point, origin, xscale=1, yscale=1):
    return (point[0]-origin[0])/(CM*xscale), (origin[1]-point[1])/(CM*yscale)


def width_matches(path, width):
    return path.get('width') is not None and close(path['width'], width, .015)


def stroke(path, color=(0,0,0)):
    return path.get('type') == 's' and path.get('color') == color and path.get('stroke_opacity', 1) > .95


def line(path):
    if len(path.get('items',())) == 1 and path['items'][0][0] == 'l':
        return tuple(tuple(p) for p in path['items'][0][1:])


def horizontal_lines(paths):
    for path in paths:
        segment = line(path)
        if stroke(path) and segment and close(segment[0][1],segment[1][1]):
            yield path, tuple(sorted(segment))


def longest_horizontal(paths, expected_cm=None):
    _, (a,b) = max(horizontal_lines(paths),key=lambda item:math.dist(*item[1]))
    if expected_cm:
        require(close(math.dist(a,b)/CM, expected_cm, .005), 'Wrong visible x-axis or baseline length')
    return a,b


def bezier(points, t):
    u = 1-t
    return tuple(u**3*a+3*u*u*t*b+3*u*t*t*c+t**3*d for a,b,c,d in zip(*points))


def samples(path, subdivisions=4):
    result = []
    end = None
    for kind,*p in path['items']:
        points=tuple(map(tuple,p))
        require(kind in ('l','c') and (end is None or coincides(end,points[0],.004)), 'Discontinuous or unsupported rendered curve')
        if not result:
            result.append(points[0])
        if kind == 'l':
            result.append(points[1])
        else:
            result.extend(bezier(points, i/subdivisions) for i in range(1,subdivisions+1))
        end = points[-1]
    require(len(result)>2 and all(b[0]>a[0] for a,b in zip(result,result[1:])), 'Expected one sampled monotone-x plot')
    return result


def error_of(points, model, limit):
    error = max(abs(y-model(x)) for x,y in points)
    require(error <= limit, f'Rendered profile deviation {error:.8g} exceeds {limit}')
    return error


def peak(points):
    top=max(y for _,y in points)
    peak_x=[x for x,y in points if abs(y-top)<.00003]
    return (peak_x[0]+peak_x[-1])/2,top


def crossings(points, target):
    return [x0+(x1-x0)*(target-y0)/(y1-y0)
            for (x0,y0),(x1,y1) in zip(points,points[1:]) if (y0<target<=y1) or (y1<target<=y0)]


def area(points):
    return math.fsum((x1-x0)*(y1+y0)/2 for (x0,y0),(x1,y1) in zip(points,points[1:]))


def expected_curves(paths,samples_counts,color=(0,0,0)):
    expected=Counter(samples_counts)
    curves=[p for p in paths if stroke(p,color) and len(p.get('items',()))>10]
    require(Counter(len(p['items'])+1 for p in curves)==expected, 'Sampled stroke count or PGF sample count differs')
    return curves


def clean_text(page):
    return [''.join(unicodedata.normalize('NFKC', row).split()).replace('−','-')
            for row in page.get_text().splitlines() if row.strip()]


def rendered_echo(page, paths, source, formal):
    axis,_ = longest_horizontal(paths)
    center_values = [float_fraction(x) for x in formal['pulse_centers']]
    delay = float_fraction(formal['shared_delay'])
    origin = axis[0]-.55*CM,axis[1]
    curves = expected_curves(paths,[150,150,130])
    graphs = sorted([list(point_map(p,origin) for p in samples(path)) for path in curves])
    observed=[peak(points)[0] for points in graphs]
    intervals=[b-a for a,b in zip(observed,observed[1:])]
    require(all(close(a,b,.006) for a,b in zip(observed,center_values)) and
            all(close(value,delay,.006) for value in intervals), 'Rendered pulse centres do not share the declared delay')
    x_goal=[origin[0]+x*CM for x in center_values]
    witnesses=[]
    for path in paths:
        p = line(path)
        if stroke(path) and width_matches(path,.69739) and p and close(p[0][0],p[1][0]):
            witnesses.append(p)
    witnesses.sort()
    require(len(witnesses)==3 and all(close(a[0],x) and close(a[1],axis[1]) and close(b[1],axis[1]+.83*CM)
            for (a,b),x in zip(witnesses,x_goal)), 'Rendered vertical witness lines miss the echo peaks or basal axis')
    shafts=[p for path,p in horizontal_lines(paths) if width_matches(path,.84683)]
    heads=[tuple(p['items'][0][1]) for p in paths if p['type']=='fs' and width_matches(p,.84683) and len(p['items'])==3]
    shafts.sort()
    heads.sort()
    require(len(shafts)==2 and len(heads)==4, 'Expected exactly two double-headed delay arrows')
    setbacks=[]
    for i, ((a,b), left, right) in enumerate(zip(shafts,heads[::2],heads[1::2])):
        require(x_goal[i]<left[0]<a[0]<b[0]<right[0]<x_goal[i+1]
                and all(close(p[1],axis[1]+.77*CM) for p in (a,b,left,right)),
                'Delay arrow shafts or heads do not attach to consecutive witness lines')
        setbacks.extend((left[0]-x_goal[i],x_goal[i+1]-right[0]))
    require(all(close(gap,1.746,.04) for gap in setbacks), 'Visible arrowhead setbacks differ from the canonical arrow placement')
    text=clean_text(page)
    require(text.count('τ')==2 and all(text.count(str(i))==1 for i in range(1,4)), 'Missing echo order or delay labels')
    return {'centres_cm': observed,'interpeak_delays_cm':intervals,'witnesses':3,
            'double_arrows':2,'arrowhead_setbacks_bp':setbacks}


def float_fraction(value):
    from fractions import Fraction
    return float(Fraction(value))


def zero_area(_page,paths,source,formal):
    axis,_ = longest_horizontal(paths)
    x0=axis[0]+(5.94-.55)*CM
    [curve] = expected_curves(paths,[500])
    points=[point_map(p,(x0,axis[1]),1.28,3.86) for p in samples(curve)]
    source=source.decode('utf-8-sig')
    a,b,c=(float(re.search(rf'\\def\\{name}\{{([^}}]+)\}}',source)[1]) for name in ('Cs','Ls','Ld'))
    model=lambda x: math.exp(-(x/a)**2)-a/(2*b)*(math.exp(-((x-c)/b)**2)+math.exp(-((x+c)/b)**2))
    bounds = points[0][0], points[-1][0]
    require(all(close(a,b,.003) for a,b in zip(bounds,formal['plot_domain'])), 'Visible curve domain differs')
    residual=error_of(points,model,.0012)
    finite_area=area(points)
    require(close(finite_area,formal['plot_domain_area'],.0007),'Rendered area on finite window is inconsistent with the explicit pulse')
    lobe_points=[(x,y) for x,y in points if abs(x) <= c+1.25*b]
    resolved_crossings=crossings(lobe_points,0)
    require(len(resolved_crossings)==2 and lobe_points[0][1]<0 and lobe_points[-1][1]<0,
            'The positive central lobe and both negative lobes must be visible')
    return {'analytic_full_area_over_sqrt_pi':formal['full_domain_area_over_sqrt_pi'],
            'analytic_finite_domain_area':formal['plot_domain_area'],'pdf_finite_domain_area':finite_area,
            'sampled_model_max_error':residual,'visible_domain':bounds,'resolved_lobe_zero_crossings':resolved_crossings}


def spectra(_page,paths,_source,formal):
    axis,_=longest_horizontal(paths)
    origin=axis[0]+(4.38-.45)*CM,axis[1]
    curves=expected_curves(paths,[410,410])
    curves.sort(key=lambda c:c['width'],reverse=True)
    amplitude=math.sqrt(math.pi*math.log(2))
    out={}
    for path,name,model in zip(curves,('Gaussian','Lorentzian'),
          (lambda x:amplitude*math.exp(-math.log(2)*x*x),lambda x:1/(1+x*x))):
        points=[point_map(p,origin,1,3.77) for p in samples(path)]
        residual=error_of(points,model,.002)
        require(close(points[0][0],-3.72,.003) and close(points[-1][0],3.72,.003), 'Rendered spectrum window differs')
        x,y=peak(points)
        widths=crossings(points,y/2)
        require(len(widths)==2 and abs(x)<.012 and close(widths[1]-widths[0],2,.006),
                f'{name} has a different peak or half-maximum width')
        out[name]={'pdf_peak':[x,y],'pdf_fwhm':widths[1]-widths[0],
                   'pdf_finite_domain_area':area(points),'sampled_model_max_error':residual}
    return {'analytic_full_domain_area_ratio':formal['full_domain_gaussian_to_lorentzian_area_ratio'],'curves':out}


def gaussian(_page,paths,_source,formal):
    axis,_=longest_horizontal(paths)
    vertical=[p for path in paths if stroke(path) and (p:=line(path)) and close(p[0][0],p[1][0])
              and abs(p[0][1]-p[1][1])>70 and coincides(p[0],(p[0][0],axis[1]))]
    require(len(vertical)==1,'Cannot locate unique visible Gaussian axes')
    origin=(vertical[0][0][0],axis[1])
    [curve]=expected_curves(paths,[50],(0,0,.5))
    points=[point_map(p,origin,2,2) for p in samples(curve)]
    x,y=peak(points)
    require(abs(x)<.01 and close(y,1,.003),'Rendered exp(-x²) peak differs')
    model_error=error_of(points,lambda x:math.exp(-x*x),.002)
    bounds=points[0][0],points[-1][0]
    require(all(close(a,float_fraction(b),.003) for a,b in zip(bounds,formal['plot_domain'])),
            'Rendered exp(-x²) bounds differ')
    return {'native_pgf_plot_count_in_source':formal['native_plot_count'],'vector_curve_count':1,
            'sampled_path_segments':len(curve['items']),'vector_peak':[x,y],'visible_domain':bounds,
            'sampled_model_max_error':model_error,'external_process_provenance_requires_trace':True}


def arrow_geometry(start, shaft_end, tip, target):
    length=math.dist(start,target)
    unit=tuple((b-a)/length for a,b in zip(start,target))
    def projected(p):
        direction=tuple(a-b for a,b in zip(p,start))
        return unit[0]*direction[0]+unit[1]*direction[1], abs(unit[0]*direction[1]-unit[1]*direction[0])
    shaft,shaft_perp=projected(shaft_end)
    head,head_perp=projected(tip)
    require(max(shaft_perp,head_perp)<.025 and 0<shaft<head<length and length-head<3.0 and head-shaft>3.0,
            'Arrow is reversed, detached or misses the intended energy level')
    return length-head


def photons(page,paths,_source,formal):
    levels=[centroid(*segment) for path,segment in horizontal_lines(paths) if width_matches(path,2.09216)]
    require(len(levels)==14,'Expected two principal and twelve replica energy-strokes')
    levels.sort()
    a2,a1=sorted(levels[:2],key=lambda p:p[1])
    require(close(a1[0],a2[0]) and close((a1[1]-a2[1])/CM,5*1.14,.005),'Visible energy ladder does not span five equal increments')
    replicas={}
    for k in range(6):
        group=sorted(levels[2+2*k:4+2*k],key=lambda p:p[1])
        for family,which in zip(('U','L'),group):
            expected=(a1[0]+(4.35-1.55+k*2.05)*CM,a1[1]-(5-k+(5 if family=='U' else 0))*.57*CM)
            require(coincides(which,expected),f'Rendered replica {family}{k} does not match the photon order')
            replicas[f'{family}{k}']=which
    shafts=[]
    for i,path in enumerate(paths[:-1]):
        segment=line(path)
        if not (stroke(path) and width_matches(path,1.04608) and segment):
            continue
        arrow=paths[i+1]
        require(arrow.get('type')=='fs' and width_matches(arrow,1.04608) and len(arrow['items'])==3,
                'Missing filled arrowhead after photon shaft')
        shafts.append((*segment,tuple(arrow['items'][0][1])))
    require(len(shafts)==10, 'Expected five photon and five quantum transition arrows')
    setbacks=[]
    for k,(a,b,tip) in enumerate(shafts[:5]):
        expected=(a1[0],a1[1]-k*1.14*CM)
        require(coincides(a,expected),f'Photon ladder shaft {k+1} is detached')
        setbacks.append(arrow_geometry(a,b,tip,(a1[0],a1[1]-(k+1)*1.14*CM)))
    for (name,target), (a,b,tip) in zip(formal['transitions'],shafts[5:]):
        require(coincides(a,replicas[name]), f'Missing directed transition from replica {name}')
        setbacks.append(arrow_geometry(a,b,tip,replicas[target]))
    labels=clean_text(page)
    expected_labels=['1','2']+[f'{level},{-k}' for level in (1,2) for k in range(6)]
    require(all(labels.count(label)==1 for label in expected_labels),'Missing or duplicate photon state label')
    return {'principal_gap_in_quanta':round((a1[1]-a2[1])/(CM*1.14),6),'replica_strokes':len(replicas),
            'visible_state_labels':len(expected_labels),'directed_transitions':formal['transitions'],
            'arrowhead_setback_range_bp':[min(setbacks),max(setbacks)]}


def endpoint_pair(path):
    first,last=path['items'][0],path['items'][-1]
    require(first[0] in ('l','c') and last[0] in ('l','c'),'Unsupported tree stroke endpoint')
    return tuple(first[1]),tuple(last[-1])


def trees(_page,paths,source,formal, checker):
    source=source.decode('utf-8-sig')
    selections=re.split(r'\\begin\{scope\}\[shift=\{\(([-.0-9]+)cm,([-.0-9]+)cm\)\}\]',source)
    require(len(selections)==7,'Cannot locate three named tree coordinate frames')
    named={}
    for body,dx,dy in ((selections[0],0,0),(selections[3],float(selections[1]),float(selections[2])),
                      (selections[6],float(selections[4]),float(selections[5]))):
        for name,x,y in re.findall(r'\\coordinate \(([ABW]_\w+)\) at \(([-.0-9]+),([-.0-9]+)\);',body):
            named[name]=(float(x)+dx,float(y)+dy)
    markers=[]
    branch_strokes=[]
    white=[]
    baselines=[]
    for path in paths:
        if path.get('type')=='f' and path.get('fill')==(0,0,0):
            r=path['rect']
            require(len(path['items'])==4 and all(i[0]=='c' for i in path['items'])
                    and close(r.width,r.height) and close(r.width,.11*CM), 'Non-circular or missing L4 tree vertex marker')
            markers.append(centroid(tuple(r.tl),tuple(r.br)))
        elif stroke(path):
            segment=endpoint_pair(path)
            if width_matches(path,.64757):
                baselines.append(segment)
            else:
                branch_strokes.append(segment)
        elif stroke(path,(1,1,1)):
            white.append(endpoint_pair(path))
    require(len(markers)==len(named)==32,'Rendered marker count differs')
    anchor=named['A_root']
    origin=(markers[0][0]-anchor[0]*CM,markers[0][1]+anchor[1]*CM)
    coords={}
    for name,(x,y) in named.items():
        expected=(origin[0]+x*CM,origin[1]-y*CM)
        hits=[p for p in markers if coincides(p,expected)]
        require(len(hits)==1,f'Missing or duplicated visible tree vertex {name}')
        coords[name]=hits[0]
    require(len(set(coords.values()))==32,'Tree vertex model does not resolve uniquely')
    def owner(point):
        return next((name for name,location in coords.items() if coincides(point,location)),None)
    observed=Counter()
    for a,b in branch_strokes:
        left,right=owner(a),owner(b)
        if left is None and right is None:
            baselines.append((a,b))
        else:
            require(left is not None and right is not None and left!=right,'A visible edge is detached from its marker')
            observed[frozenset((left,right))]+=1
    expected=[frozenset((f'{panel}_{parent}',f'{panel}_{child}'))
       for panel,branches in checker.TREE_BRANCHES.items() for parent,children in branches.items() for child in children.split()]
    require(observed==Counter(expected),'Visible tree adjacency differs or an extra edge was drawn')
    white_pairs=Counter(frozenset((owner(a),owner(b))) for a,b in white)
    require(white_pairs==Counter(edge for edge in expected if not next(iter(edge)).startswith('W_')),
            'Double strokes do not correspond to their actual tree edges')
    crossing_roots=[]
    for a,b in baselines:
        hit=[name for name,location in coords.items() if name.endswith('_root') and close(a[1],b[1])
             and close(location[1],a[1]) and min(a[0],b[0])<location[0]<max(a[0],b[0])]
        require(len(hit)==1,'A decorative baseline does not belong to one tree root')
        crossing_roots.extend(hit)
    require(Counter(crossing_roots)==Counter(('A_root','B_root','W_root')),
            'The three root baselines must be individually represented')
    return {'visible_markers':len(markers),'visible_edges':sum(observed.values()),'decorative_baselines':len(baselines),
            'panels':formal['panels'],'adjacency_checked_against_named_physical_tree':True}


def energy(page,paths,_source,formal,checker):
    states=sorted(checker.EXPECTED_STATES)
    zero,coefficient_n,coefficient_m=map(float_fraction,formal['energy_formulas']['EnergyAt'])
    a,b=longest_horizontal(paths,16.53)
    x0=a[0]+.65*CM
    y0=a[1]+zero*CM
    actual={'state':[],'axis':[]}
    for path,segment in horizontal_lines(paths):
        length=math.dist(*segment)/CM
        for family,size,width in (('state',.52,.54796),('axis',.84,.39851)):
            if width_matches(path,width) and close(length,size,.002):
                actual[family].append(segment)
    require(all(len(s)==55 for s in actual.values()),'Expected 55 rendered fine state strokes and 55 independent axis strokes')
    errors=[]
    heights=[]
    position_by_state={}
    for n,m in states:
        energy_cm=zero+coefficient_n*n+coefficient_m*m
        center=1.3+m-.3*n
        height_pdf=y0-energy_cm*CM
        position_by_state[(n,m)]={}
        for family,(l,r) in (('state',(center-.26,center+.26)),('axis',(14.96,15.8))):
            a=(x0+l*CM,height_pdf)
            b=(x0+r*CM,height_pdf)
            choices=[(x,y) for x,y in actual[family] if coincides(x,a) and coincides(y,b)]
            require(len(choices)==1,f'{family} stroke ({n},{m}) differs from E(n,m)')
            x,y=choices[0]
            actual[family].remove((x,y))
            errors += [math.dist(x,a),math.dist(y,b)]
            heights += [abs(x[1]-a[1]),abs(y[1]-b[1])]
            position_by_state[(n,m)][family]=[x[1]-y0,y[1]-y0]
    text=clean_text(page)
    require(all(text.count(f'{n},{m}')==1 for n,m in states),'Missing or duplicated energy state glyph label')
    return {'states':len(states),'state_strokes':55,'axis_strokes':55,'endpoints':len(errors),
            'common_formula_binding':formal['common_formula_binding'],'coefficients':[zero,coefficient_n,coefficient_m],
            'max_endpoint_error_bp':max(errors),'max_height_error_bp':max(heights),'visible_state_labels':len(states),
            'endpoint_y_relative_to_energy_origin_bp':{f'{n},{m}':p for (n,m),p in position_by_state.items()}}
