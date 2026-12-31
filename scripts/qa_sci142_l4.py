#!/usr/bin/env python3
"""Check explicitly specified mathematical invariants for SCI142 fixtures."""
import argparse
import ast
import hashlib
import json
import math
from collections import Counter
from fractions import Fraction
from pathlib import Path
import re


DEFAULT_FIXTURE = (
    Path(__file__).resolve().parents[1]
    / 'roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F3_3/figure.tex'
)
SPECTRAL_FIXTURE = DEFAULT_FIXTURE.parents[1] / 'F6_1/figure.tex'
NUMBER = r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)'
AMPLITUDE = r'(\\pgfmathsetmacro\{\\La\}\{)([^{}\r\n]+)(\})'
DOMAIN = rf'\bdomain=({NUMBER}):({NUMBER})'
WIDTHS = ('Cs', 'Ls', 'Ld')
# Fixture structure with only widths, amplitude and plot bounds masked. Changes outside
# those values must be reviewed as a new model: TeX can redefine the pulse anywhere.
TEMPLATE_SHA256 = '483ba5eea821d1315791276cf2ab044847eb182c85d3d30ee8396fdf97f4bd7b'
SPECTRAL_AMPLITUDE = r'(\\pgfmathsetmacro\\AG\{)([^{}\r\n]+)(\})'
SPECTRAL_TEMPLATE_SHA256 = '7a55c82257e7cbe0243a1bd653f894d263e84df2316fbe9d5914e779205544de'
FIXTURES = DEFAULT_FIXTURE.parents[2]
PAINT_STYLES = frozenset('axis axisplain curve curveb curvedash optbeam optback opt opticplate tick '
                         'textlabel smalllabel baseline trace level virtual photon channel dim lab ticklab '
                         'levlab panel twig wave'.split())
LIBRARIES = frozenset('arrows.meta calc patterns decorations.pathreplacing intersections decorations.markings '
                      'decorations.pathmorphing positioning tikz-dimline patterns.meta shapes.arrows quotes angles '
                      'shapes.geometric babel'.split())
PACKAGES = frozenset('fontspec unicode-math tikz inputenc polyglossia graphicx caption subcaption pgfplots tikz-dimline'.split())
SIZE = rf'{NUMBER}(?:cm|mm|pt)?'
FONT = rf'\\fontsize\{{{SIZE}\}}\{{{SIZE}\}}\\selectfont(?:\\itshape)?'


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def trim_comments(text):
    # Keep TeX control symbols, including \%, and preserve token boundaries across lines.
    return re.sub(r'\\[^\n]|%[^\r\n]*', lambda match: match[0] if match[0].startswith('\\') else '', text)


def balanced_end(text, start):
    closing = {'{': '}', '[': ']', '(': ')'}
    stack = [closing[text[start]]]
    for pos in range(start + 1, len(text)):
        char = text[pos]
        if char in closing:
            stack.append(closing[char])
        elif char in closing.values():
            require(char == stack.pop(), 'Unbalanced fixture syntax')
            if not stack:
                return pos + 1
    raise ValueError('Unterminated fixture group')


def pieces(text, separator):
    start = pos = 0
    while pos < len(text):
        if text[pos] in '{[(':
            pos = balanced_end(text, pos)
            continue
        if text[pos] == separator:
            yield text[start:pos].strip()
            start = pos + 1
        pos += 1
    yield text[start:].strip()


def read_preamble(preamble, used_styles):
    has_tikz = False
    safe_directive = re.compile(
        r'\\(?:documentclass(?:\[(?:tikz\s*,\s*)?border=[0-9]+pt\])?\{standalone\}'
        r'|(?:setmainfont|setsansfont|setmathfont)\{[A-Za-z0-9 .-]+\}'
        r'|pagestyle\{empty\}|(?:setdefaultlanguage|setotherlanguages)\{(?:russian|english)\}'
        r'|newfontfamily\\cyrillicfont\[Script=Cyrillic\]\{Charis SIL\}'
        r'|definecolor\{[A-Za-z]+\}\{HTML\}\{[A-Fa-f0-9]{6}\}'
        r'|usepgfplotslibrary\{fillbetween\}|pgfplotsset\{compat=1\.17\}'
        r'|pgfdeclarelayer\{(?:bg|ft)\}|pgfsetlayers\{bg,main,ft\}'
        r'|pgfmathdeclarefunction\{gauss\}\{3\}\{\\pgfmathparse\{[A-Za-z0-9#.+*/^() -]+\}\})'
    )
    safe_paint = re.compile(
        rf'(?:draw=[A-Za-z]+|text=[A-Za-z]+|line width={SIZE}|inner sep={SIZE}'
        rf'|pattern=north east lines|pattern color=[A-Za-z]+'
        rf'|line (?:join|cap)=(?:round|butt)|dash pattern=on {SIZE} off {SIZE}'
        rf'|font={FONT}|-\{{Latex\[length={SIZE},width={SIZE}\]\}}|double|double distance={SIZE}'
        rf'|decorate|decoration=\{{snake,amplitude={SIZE},segment length={SIZE},pre length={SIZE},post length={SIZE}\}})'
    )
    while preamble.strip():
        preamble = preamble.lstrip()
        match = safe_directive.match(preamble)
        if match:
            has_tikz |= bool(re.match(r'\\documentclass\[tikz\s*,', match[0]))
            preamble = preamble[match.end():]
            continue
        packages = re.match(r'\\(usepackage|usetikzlibrary)(?:\[(utf8)\])?\{([A-Za-z0-9., -]+)\}', preamble)
        if packages:
            kind, encoding, names = packages.groups()
            allowlist = PACKAGES if kind == 'usepackage' else LIBRARIES
            names = set(map(str.strip, names.split(',')))
            require(not encoding or (kind, names) == ('usepackage', {'inputenc'}), 'Unknown package options')
            require(names <= allowlist, 'Unknown fixture package or library')
            has_tikz |= kind == 'usepackage' and 'tikz' in names
            preamble = preamble[packages.end():]
            continue
        style_block = re.match(r'\\tikzset\s*\{', preamble)
        require(style_block, 'Unknown preamble directive')
        end = balanced_end(preamble, style_block.end() - 1)
        for definition in filter(None, pieces(preamble[style_block.end():end - 1], ',')):
            entry = re.fullmatch(r'([A-Za-z ]+)/\.style\s*=\s*\{(.*)\}', definition, re.S)
            require(entry, 'Unknown TikZ style declaration')
            name, contents = entry.groups()
            if name == 'add reference' and 'add reference' not in used_styles:
                # This SV-040 definition is unused by every supported body command.
                continue
            require(name in PAINT_STYLES and all(safe_paint.fullmatch(key) for key in pieces(contents, ',')),
                    'Unsupported TikZ style effect')
        preamble = preamble[end:]
    require(has_tikz, 'Expected TikZ to be loaded explicitly')


def read_picture(source, used_styles, *, scaled=False):
    text = trim_comments(source.decode('utf-8-sig').replace('\r\n', '\n'))
    match = re.fullmatch(r'(.*?)\\begin\{document\}\s*\\begin\{tikzpicture\}\s*\[([^\]]+)\]'
                         r'(.*?)\\end\{tikzpicture\}\s*\\end\{document\}\s*', text, re.S)
    require(match, 'Expected one standalone TikZ picture')
    preamble, options, body = match.groups()
    read_preamble(preamble, used_styles)
    keys = list(pieces(options, ','))
    scale_prefix = rf'scale=({NUMBER})' if scaled else rf'(?:x|y)=({NUMBER})cm'
    allowed = rf'(?:{scale_prefix}|>=Latex|line cap=round|line join=round|font={FONT})'
    require(all(re.fullmatch(allowed, option) for option in keys), 'Unsupported global picture transform or style')
    for key in keys:
        scale = re.fullmatch(scale_prefix, key)
        require(not scale or Fraction(scale[1]) > 0, 'Nonpositive picture scale')
    return body


def commands(body):
    while body.strip():
        body = body.lstrip()
        macro = re.match(r'\\(?:def|pgfmathsetmacro)\s*\\[A-Za-z]+\s*\{', body)
        loop = re.match(r'\\foreach\s+\\[A-Za-z]+(?:/\\[A-Za-z]+)?\s+in\s*\{', body)
        scope = re.match(r'\\(?:begin|end)\{scope\}\s*', body)
        if macro or loop:
            end = balanced_end(body, (macro or loop).end() - 1)
            if loop:
                end += len(body[end:]) - len(body[end:].lstrip())
                require(end < len(body) and body[end] == '{', 'Unsupported foreach body')
                end = balanced_end(body, end)
        elif scope:
            end = scope.end()
            if end < len(body) and body[end] == '[':
                end = balanced_end(body, end)
        else:
            statement = next(pieces(body, ';'))
            end = len(statement)
            end += len(body[end:]) - len(body[end:].lstrip())
            require(end < len(body) and body[end] == ';', 'Unsupported or unterminated picture statement')
            end += 1
        yield body[:end].strip()
        body = body[end:]


def polynomial(expression, names):
    expression = expression.strip()
    require(0 < len(expression) <= 256 and '**' not in expression and
            re.fullmatch(r'(?:\\[A-Za-z]+|[0-9.+*/()^\s-])+', expression, re.ASCII),
            'Expression outside the supported arithmetic syntax or bound')
    text = re.sub(r'\\([A-Za-z]+)', r'\1', expression.replace('^', '**'))

    def constant(value):
        return {(): value} if value else {}

    def add(left, right, sign=1):
        result = left.copy()
        for term, value in right.items():
            result[term] = result.get(term, 0) + sign * value
        return {term: value for term, value in result.items() if value}

    def multiply(left, right):
        result = {}
        for a, va in left.items():
            for b, vb in right.items():
                term = tuple(sorted(a + b))
                require(len(term) <= 4, 'Polynomial degree outside the supported bound')
                result[term] = result.get(term, 0) + va * vb
        return {term: value for term, value in result.items() if value}

    def parse(node):
        if isinstance(node, ast.Constant):
            token = ast.get_source_segment(text, node)
            require(re.fullmatch(NUMBER, token), 'Only exact decimal constants are supported')
            return constant(Fraction(token))
        if isinstance(node, ast.Name) and node.id in names:
            return names[node.id]
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
            return multiply(constant(-1 if isinstance(node.op, ast.USub) else 1), parse(node.operand))
        if isinstance(node, ast.BinOp):
            left, right = parse(node.left), parse(node.right)
            if isinstance(node.op, (ast.Add, ast.Sub)):
                return add(left, right, -1 if isinstance(node.op, ast.Sub) else 1)
            if isinstance(node.op, ast.Mult):
                return multiply(left, right)
            if isinstance(node.op, ast.Div) and set(right) == {()} and right[()]:
                return multiply(left, constant(Fraction(1) / right[()]))
            if isinstance(node.op, ast.Pow) and right in [constant(i) for i in range(5)]:
                result = constant(1)
                for _ in range(int(right.get((), 0))):
                    result = multiply(result, left)
                return result
        raise ValueError('Unsupported arithmetic or unknown macro')

    return parse(ast.parse(text, mode='eval').body)


def variable(name):
    return {(name,): Fraction(1)}


def evaluate(poly, values):
    return sum((coefficient * math.prod(values[name] for name in term) for term, coefficient in poly.items()), Fraction(0))


def parse_definition(command):
    return re.fullmatch(r'\\(def|pgfmathsetmacro)\s*\\([A-Za-z]+)\s*\{([^{}]+)\}', command)


def declare(definition, allowed, names):
    kind, name, expression = definition.groups()
    require(name in allowed and name not in names, 'Unknown or duplicate PGF variable definition')
    # A TeX \def substitutes its tokens directly, so an expression would not act as a grouped value.
    require(kind != 'def' or re.fullmatch(NUMBER, expression.strip()), 'Nonliteral TeX macro substitution')
    names[name] = polynomial(expression, names)


def formal_check(case_id, source_bytes, verifier):
    result = {'id': case_id, 'level': 'L4', 'source_sha256': hashlib.sha256(source_bytes).hexdigest()}
    try:
        checks, details = verifier(source_bytes)
        return result | {'status': 'PASS' if all(checks.values()) else 'FAIL', 'checks': checks} | details
    except (ValueError, SyntaxError, ArithmeticError, RecursionError) as error:
        return result | {'status': 'NOT_RUN', 'reason': str(error)}


PLOT = re.compile(r'\\draw\s*\[([^\[\]]+)\]\s*plot\s*(?:\[([^\[\]]+)\])?\s*'
                  r'\(\s*\\x\s*,\s*\{([^{}]+)\}\s*\)\s*;')
POINT = rf'\(\s*({NUMBER})\s*,\s*({NUMBER})\s*\)'
X_EXPRESSION = rf'(?:\\[A-Za-z]+|{NUMBER}|\{{[^{{}}]+\}})'
AXIS_POINT = rf'\(\s*({X_EXPRESSION})\s*,\s*({NUMBER})\s*\)'


def plot_parameters(keys, *, style):
    remaining = {}
    for key in pieces(keys, ','):
        if key in (style, 'smooth', 'thick'):
            continue
        pair = re.fullmatch(r'([a-z]+)\s*=\s*(.*?)', key)
        require(pair and pair[1] in ('domain', 'samples') and pair[1] not in remaining, 'Unknown plot option')
        remaining[pair[1]] = pair[2]
    domain = re.fullmatch(rf'({NUMBER})\s*:\s*({NUMBER})', remaining.get('domain', ''))
    samples = re.fullmatch(r'[0-9]+', remaining.get('samples', ''))
    require(domain and samples, 'Expected a literal plot domain and sample count')
    low, high = map(Fraction, domain.groups())
    return low, high, int(samples[0])


def x_position(expression, names):
    return polynomial(expression[1:-1] if expression.startswith('{') else expression, names)


def verify_echo_delays(source):
    body = read_picture(source, PAINT_STYLES)
    names = {name: variable(name) for name in ('Pa', 'Delay')}
    values, peaks, arrows, witness_paths, labels = {}, [], [], [], {}
    for command in commands(body):
        definition = parse_definition(command)
        if definition:
            require(not (peaks or arrows or witness_paths or labels), 'Definitions after echo annotations are unsupported')
            kind, name, expr = definition.groups()
            if name in values:
                raise ValueError('Duplicate echo input')
            if name in ('Pa', 'Delay'):
                require(kind == 'def' and re.fullmatch(NUMBER, expr.strip()), 'Expected literal initial echo position and delay')
                values[name] = Fraction(expr.strip())
            else:
                require(kind == 'pgfmathsetmacro' and len(values) == 2, 'Expected PGF-computed echo centers after the inputs')
                declare(definition, {'Pb', 'Pc'}, names)
            continue
        plot = PLOT.fullmatch(command)
        if plot:
            require(plot[2] is None, 'Unknown secondary options in echo plot')
            low, high, samples = plot_parameters(plot[1], style='curve')
            formula = re.fullmatch(
                rf'\s*({NUMBER})\s*\+\s*({NUMBER})\s*\*\s*exp\s*\(\s*-\s*\(\s*\(\s*\\x\s*-\s*'
                rf'(.+?)\s*\)\s*/\s*({NUMBER})\s*\)\s*\^\s*2\s*\)\s*', plot[3])
            require(formula, 'Expected a literal Gaussian pulse with one center expression')
            base, amplitude, center, width = formula.groups()
            peaks.append((polynomial(center, names), Fraction(base), Fraction(amplitude), Fraction(width), low, high, samples))
            continue
        arrow = re.fullmatch(rf'\\draw\s*\[\s*<->\s*,\s*draw=ScienceInk\s*,\s*line width={SIZE}\s*,\s*>=Latex\s*\]\s*'
                             rf'{AXIS_POINT}\s*--\s*node\s*\[\s*above\s*,\s*inner sep={SIZE}\s*\]\s*'
                             rf'\{{\$\\tau\$\}}\s*{AXIS_POINT}\s*;', command)
        if arrow:
            left, y1, right, y2 = arrow.groups()
            arrows.append((x_position(left, names), Fraction(y1), x_position(right, names), Fraction(y2)))
            continue
        witness = re.fullmatch(rf'\\foreach\s+\\x\s+in\s*\{{([^{{}}]+)\}}\s*\{{\s*'
                               rf'\\draw\s*\[axisplain\]\s*\(\\x,\s*({NUMBER})\s*\)\s*--\s*'
                               rf'\(\\x,\s*({NUMBER})\s*\)\s*;\s*\}}', command)
        if witness:
            centers, y1, y2 = witness.groups()
            witness_paths.extend((x_position(x.strip(), names), Fraction(y1), Fraction(y2)) for x in centers.split(','))
            continue
        label = re.fullmatch(rf'\\node\s*\[textlabel,\s*anchor=south\]\s*at\s*{AXIS_POINT}\s*\{{\$([123])\$\}}\s*;', command)
        if label:
            require(label[3] not in labels, 'Duplicate echo label')
            labels[label[3]] = x_position(label[1], names)
            continue
        decoration = (re.fullmatch(rf'\\(?:path\[use as bounding box\]\s*{POINT}\s*rectangle\s*{POINT}'
                                   rf'|draw\[axis\]\s*{POINT}\s*--\s*{POINT}'
                                   rf'|node\[textlabel,\s*anchor=west\]\s*at\s*{POINT}\s*\{{\$(?:\\mathscr E\(t\)|t)\$\}})\s*;', command))
        require(decoration, 'Unrecognized echo-picture statement')

    require(set(values) == {'Pa', 'Delay'} and set(names) == {'Pa', 'Delay', 'Pb', 'Pc'}, 'Missing echo variables')
    expected = [variable('Pa'), polynomial(r'\Pa+\Delay', names), polynomial(r'\Pa+2*\Delay', names)]
    peaks.sort(key=lambda peak: evaluate(peak[0], values))
    witness_paths.sort(key=lambda witness: evaluate(witness[0], values))
    canonical = lambda poly: tuple(sorted(poly.items()))
    pairs = Counter(frozenset((canonical(a), canonical(b))) for a, _, b, _ in arrows)
    expected_pairs = Counter(frozenset((canonical(a), canonical(b))) for a, b in zip(expected, expected[1:]))
    witness_by_center = {canonical(x): (y1, y2) for x, y1, y2 in witness_paths}
    reaches_baseline = len(peaks) == len(witness_paths) == 3 and all(
        canonical(center) in witness_by_center and base in witness_by_center[canonical(center)]
        for center, base, *_ in peaks)
    reaches_arrows = all(y1 == y2 and all(canonical(center) in witness_by_center and
                           min(witness_by_center[canonical(center)]) <= y1 <= max(witness_by_center[canonical(center)])
                           for center in (a, b)) for a, y1, b, y2 in arrows)
    return {
        'positive_shared_delay': values['Delay'] > 0,
        'symbolic_centers': [names['Pa'], names['Pb'], names['Pc']] == expected and [p[0] for p in peaks] == expected,
        'tau_connects_consecutive_centers': pairs == expected_pairs,
        'witnesses_connect_pulses_and_arrows': [w[0] for w in witness_paths] == expected and reaches_baseline and reaches_arrows,
        'labels_follow_centers': [labels.get(str(i)) for i in range(1, 4)] == expected,
        'peaks_on_plotted_domains': len(peaks) == 3 and all(
            amplitude > 0 and width > 0 and samples >= 2 and low < evaluate(center, values) < high
            for center, _, amplitude, width, low, high, samples in peaks),
    }, {
        'shared_delay': str(values['Delay']),
        'pulse_centers': [str(evaluate(p[0], values)) for p in peaks],
        'tau_distances': [str(abs(evaluate(b, values) - evaluate(a, values))) for a, _, b, _ in arrows],
    }


def verify_native_gaussian(source):
    body = read_picture(source, set(), scaled=True)
    plots = []
    external = 0
    labels = r'\{\$(?:t|I\(t\)/I_0|t_\{0\.5\}|1|0\.5)\$\}'
    annotation = re.compile(rf'\\draw\s*(?:\[\s*(?:-Stealth|->|dashed)\s*\])?\s*{POINT}\s*'
                            rf'(?:(?:--\s*\+?\s*{POINT})?\s*node\s*\[\s*(?:below right|below|above left)\s*\]\s*{labels}'
                            rf'|--\s*\+?\s*{POINT})\s*;')
    for command in commands(body):
        plot = PLOT.fullmatch(command)
        if plot:
            require(plot[2] and set(pieces(plot[1], ',')) <= {'blue!50!black', 'smooth', 'thick'},
                    'Unsupported native plot options')
            low, high, samples = plot_parameters(plot[2], style='')
            expression = re.fullmatch(r'\s*exp\s*\((.*)\)\s*', plot[3])
            require(expression, 'Expected the exponential PGF Math model')
            exponent = polynomial(expression[1], {'x': variable('x')})
            plots.append((low, high, samples, exponent))
        elif re.fullmatch(r'\\(?:draw|path)\s*(?:\[[^\[\]]*\])?\s*plot\s*(?:\[[^\[\]]*\])?\s*'
                          r'(?:function|gnuplot)(?:\s*\[[^\[\]]*\])?\s*\{[^{}]+\}\s*;', command):
            external += 1
        else:
            require(annotation.fullmatch(command), 'Unrecognized native-plot picture statement')
    return {
        'one_native_pgf_math_plot': len(plots) == 1,
        'no_external_plot_backend': external == 0,
        'original_gaussian_exponent': len(plots) == 1 and plots[0][3] == {('x', 'x'): Fraction(-1)},
        'plotted_domain_contains_peak': len(plots) == 1 and plots[0][0] < 0 < plots[0][1] and plots[0][2] >= 2,
    }, {'native_plot_count': len(plots), 'external_plot_count': external,
        'plot_domain': [str(value) for value in plots[0][:2]] if len(plots) == 1 else None}


# Named reference adjacency from the three separately annotated trees in the F10_6 fixture.
TREE_BRANCHES = {
    'A': {'root': 'j0', 'j0': 'j1 l5', 'j1': 'j2 j3', 'j2': 'l1 l2', 'j3': 'l3 l4'},
    'B': {'root': 'l0 r0', 'l0': 'l1 l2', 'l1': 'a b', 'l2': 'c d', 'r0': 'e r1', 'r1': 'f r2', 'r2': 'g h'},
    'W': {'root': 'j1', 'j1': 'a b j2', 'j2': 'c d'},
}


def tree_metrics(vertices, edges):
    adjacency = {name: set() for name in vertices}
    for edge in edges:
        if not edge <= adjacency.keys() or len(edge) != 2:
            return False
        a, b = edge
        adjacency[a].add(b)
        adjacency[b].add(a)
    if not adjacency or len(edges) != len(vertices) - 1:
        return False
    visited = set()
    pending = [next(iter(adjacency))]
    while pending:
        name = pending.pop()
        if name not in visited:
            visited.add(name)
            pending.extend(adjacency[name] - visited)
    return visited == vertices.keys()


def verify_branching_trees(source):
    body = read_picture(source, {'twig', 'wave'})
    panels = {name: ({}, [], [], []) for name in TREE_BRANCHES}
    panels_in_order = iter(panels)
    current = next(panels_in_order)
    in_scope = False
    name = r'([A-Za-z][A-Za-z_0-9]*)'
    for command in commands(body):
        if re.fullmatch(rf'\\begin\{{scope\}}\s*\[\s*shift\s*=\s*\{{\(\s*{NUMBER}cm\s*,\s*{NUMBER}cm\s*\)\}}\s*\]', command):
            require(not in_scope and (current := next(panels_in_order, None)), 'Unexpected tree scope')
            in_scope = True
            continue
        if command == r'\end{scope}':
            require(in_scope, 'Unmatched tree scope end')
            in_scope, current = False, None
            continue
        require(current, 'Expected a tree panel scope')
        vertices, edges, marks, strokes = panels[current]
        coordinate = re.fullmatch(rf'\\coordinate\s*\({name}\)\s*at\s*{POINT}\s*;', command)
        edge = re.fullmatch(rf'\\draw\s*\[(?:twig|wave)\]\s*\({name}\)\s*--\s*\({name}\)\s*;', command)
        mark = re.fullmatch(rf'\\fill\s*\[black\]\s*\({name}\)\s*circle\s*\[radius=({NUMBER})cm\]\s*;', command)
        if coordinate:
            vertex, x, y = coordinate.groups()
            require(vertex not in vertices, 'Duplicate tree vertex')
            vertices[vertex] = (Fraction(x), Fraction(y))
        elif edge:
            edges.append(frozenset(edge.groups()))
        elif mark:
            require(Fraction(mark[2]) > 0, 'Nonpositive tree vertex marker')
            marks.append(mark[1])
        else:
            stroke = re.fullmatch(rf'\\draw\s*\[(draw=black,\s*line width={SIZE}|wave|twig)\]\s*'
                                  rf'{POINT}\s*--\s*{POINT}\s*;', command)
            require(stroke, 'Unrecognized tree-picture statement')
            style, x1, y1, x2, y2 = stroke.groups()
            strokes.append((style, (Fraction(x1), Fraction(y1)), (Fraction(x2), Fraction(y2))))
    require(not in_scope, 'Unclosed tree scope')

    checks, details = {}, {}
    for panel, (vertices, edges, marks, strokes) in panels.items():
        expected = [frozenset((f'{panel}_{parent}', f'{panel}_{child}'))
                    for parent, children in TREE_BRANCHES[panel].items() for child in children.split()]
        by_position = {position: name for name, position in vertices.items()}
        root = vertices.get(f'{panel}_root')
        baselines, unexpected = 0, 0
        for style, start, end in strokes:
            if start in by_position and end in by_position:
                edges.append(frozenset((by_position[start], by_position[end])))
            elif (root and start[1] == end[1] == root[1] and min(start[0], end[0]) < root[0] < max(start[0], end[0]) and
                  (style == 'wave' if panel == 'W' else style.startswith('draw=black,'))):
                baselines += 1
            else:
                unexpected += 1
        counts = Counter(edges)
        expected_vertices = set().union(*expected)
        checks[f'{panel}_topology'] = set(vertices) == expected_vertices and counts == Counter(expected)
        checks[f'{panel}_connected_tree'] = tree_metrics(vertices, edges)
        checks[f'{panel}_visible_nodes'] = len(set(vertices.values())) == len(vertices) and Counter(marks) == Counter(vertices.keys())
        checks[f'{panel}_known_non_tree_strokes'] = baselines == 1 and unexpected == 0
        details[panel] = {'vertices': len(vertices), 'edges': len(edges), 'unique_edges': len(counts)}
    return checks, {'panels': details}


PHOTON_NAMES = frozenset('Photon Eone Etwo BaseA ScaleB ScaleA BaseB Xzero DX HalfLevel LabelGap'.split())
COMPONENT = rf'(?:{NUMBER}|\\[A-Za-z]+|\{{[^{{}}]+\}})'
PHOTON_POINT = rf'\(\s*({COMPONENT})\s*,\s*({COMPONENT})\s*\)'
PHOTON_SEGMENT = re.compile(rf'\\draw\s*\[photon\]\s*{PHOTON_POINT}\s*--\s*{PHOTON_POINT}\s*;')
REPLICA_POSITION = re.compile(rf'\\coordinate\s*\(([LU])\\k\)\s*at\s*{PHOTON_POINT}\s*;')
REPLICA_HELPER = re.compile(r'\\coordinate\s*\(([LU])\\k left\)\s*at\s*\(\$\(\1\\k\)\+\(-\\HalfLevel,0\)\$\)\s*;')
REPLICA_LEVEL = re.compile(r'\\draw\s*\[level\]\s*\(([LU])\\k left\)\s*--\s*\(\$\(\1\\k\)\+\(\\HalfLevel,0\)\$\)\s*;')
REPLICA_LABEL = (r'\\node\s*\[levlab,anchor=(?:east|west)\]\s*\(([LU])label\\k\)\s*at\s*'
                 r'\(\$\(([LU])\\k(?: left)?\)\+\((?:-\\LabelGap|\\HalfLevel\+\\LabelGap),0\)\$\)\s*'
                 r'\{\$\\mathit\{([12]),(0|-\\k)\}\$\}\s*;')


def loop_indices(specification):
    parts = [part.strip() for part in specification.split(',')]
    if len(parts) == 3 and parts[1] == '...':
        require(all(re.fullmatch(r'-?[0-9]{1,2}', value) for value in (parts[0], parts[2])), 'Unbounded foreach range')
        start, end = int(parts[0]), int(parts[2])
        step = 1 if end >= start else -1
        result = list(range(start, end + step, step))
    else:
        require(all(re.fullmatch(r'-?[0-9]{1,2}', value) for value in parts), 'Unsupported foreach indices')
        result = list(map(int, parts))
    require(len(result) <= 64, 'Too many foreach indices')
    return result


def replica_family(body, names):
    names = names | {'k': variable('k')}
    centers, helpers, levels = {}, [], []
    for command in commands(body):
        definition = parse_definition(command)
        position = REPLICA_POSITION.fullmatch(command)
        helper = REPLICA_HELPER.fullmatch(command)
        level = REPLICA_LEVEL.fullmatch(command)
        if definition:
            declare(definition, {'xc', 'lo', 'hi'}, names)
        elif position:
            family, x, y = position.groups()
            require(family not in centers, 'Duplicate replica family')
            centers[family] = (x_position(x, names), x_position(y, names))
        elif helper:
            helpers.append(helper[1])
        elif level:
            levels.append(level[1])
        else:
            raise ValueError('Unknown replica construction')
    require(set(centers) == {'L', 'U'}, 'Expected two defined replica families')
    expected_x = polynomial(r'\Xzero+\k*\DX', names)
    expected_y = {family: polynomial(rf'\BaseB+\ScaleB*(\{level}-\k*\Photon)', names)
                  for family, level in [('L', 'Eone'), ('U', 'Etwo')]}
    return {
        'replicas_follow_level_and_photon_order': all(centers[family] == (expected_x, expected_y[family]) for family in centers),
        'replica_levels_follow_anchors': sorted(helpers) == ['L', 'U'] and sorted(levels) == ['L', 'U'],
    }


def verify_photon_transitions(source):
    body = read_picture(source, PAINT_STYLES)
    names, anchors, ladder, transitions = {}, {}, [], []
    replica_indices, replica_checks, displayed_levels = [], [], []
    ladder_labels, replica_label_loops = [], []
    for command in commands(body):
        definition = parse_definition(command)
        position = re.fullmatch(rf'\\coordinate\s*\((A[12])\)\s*at\s*{PHOTON_POINT}\s*;', command)
        loop = re.fullmatch(r'\\foreach\s+(\\[A-Za-z]+(?:/\\[A-Za-z]+)?)\s+in\s*\{([^{}]+)\}\s*\{(.*)\}', command, re.S)
        level = re.fullmatch(rf'\\draw\s*\[level\]\s*\(\$\((A[12])\)\+\(({NUMBER}),0\)\$\)\s*--\s*'
                             rf'\(\$\(\1\)\+\(({NUMBER}),0\)\$\)\s*;', command)
        label = re.fullmatch(rf'\\node\s*\[lab,anchor=east\]\s*at\s*\(\$\((A[12])\)\+\({NUMBER},0\)\$\)'
                             r'\s*\{\$\\mathit\{([12])\}\$\}\s*;', command)
        if definition:
            require(not (anchors or ladder or transitions or replica_checks), 'Unexpected late photon variable')
            declare(definition, PHOTON_NAMES, names)
        elif position:
            anchor, x, y = position.groups()
            require(anchor not in anchors, 'Duplicate photon anchor')
            anchors[anchor] = (evaluate(x_position(x, names), {}), evaluate(x_position(y, names), {}))
        elif level:
            anchor, left, right = level.groups()
            displayed_levels.append((anchor, Fraction(left), Fraction(right)))
        elif label:
            ladder_labels.append(label.groups())
        elif loop:
            iterator, specification, inner = loop.groups()
            if iterator == r'\from/\to':
                require(re.fullmatch(r'\s*\\draw\s*\[photon\]\s*\(\\from\)\s*--\s*\(\\to\)\s*;\s*', inner),
                        'Unsupported resonant transition body')
                for transition in specification.split(','):
                    edge = re.fullmatch(r'\s*([LU][0-9]+)\s*/\s*([LU][0-9]+)\s*', transition)
                    require(edge, 'Unknown resonant transition endpoint')
                    transitions.append(edge.groups())
                continue
            require(iterator == r'\k', 'Unexpected photon loop variable')
            indices = loop_indices(specification)
            segment = PHOTON_SEGMENT.fullmatch(inner.strip())
            if segment:
                terms = [x_position(value, names | {'k': variable('k')}) for value in segment.groups()]
                ladder.extend(tuple(evaluate(term, {'k': index}) for term in terms) for index in indices)
            elif inner.lstrip().startswith(r'\pgfmathsetmacro'):
                replica_indices.extend(indices)
                replica_checks.append(replica_family(inner, names))
            else:
                require(re.fullmatch(rf'\s*\\ifnum\s*\\k\s*=\s*0\s*{REPLICA_LABEL}\s*{REPLICA_LABEL}\s*'
                                     rf'\\else\s*{REPLICA_LABEL}\s*{REPLICA_LABEL}\s*\\fi\s*', inner),
                        'Unsupported replica labeling loop')
                *zero, other_upper, other_lower = re.findall(REPLICA_LABEL, inner)
                zero_matches = set(zero) == {('U', 'U', '2', '0'), ('L', 'L', '1', '0')}
                other_matches = {other_upper, other_lower} == {('U', 'U', '2', r'-\k'), ('L', 'L', '1', r'-\k')}
                replica_label_loops.append(sorted(indices) == list(range(6)) and zero_matches and other_matches)
        else:
            decoration = re.fullmatch(
                rf'\\(?:draw\s*\[virtual\]\s*\(\$\(L0\)\+\(\\HalfLevel,0\)\$\)\s*--\s*\(\$\(U5\)\+\(-\\HalfLevel,0\)\$\)'
                rf'|node\s*\[panel\]\s*at\s*{PHOTON_POINT}\s*\{{[аб]\}})\s*;', command)
            require(decoration, 'Unrecognized photon-picture statement')

    require(set(names) == PHOTON_NAMES and set(anchors) == {'A1', 'A2'}, 'Missing photon-model definitions')
    constants = {name: evaluate(value, {}) for name, value in names.items()}
    quantum = constants['Photon']
    step = constants['ScaleA'] * quantum
    x, y = anchors['A1']
    expected_ladder = [(x, y + k * step, x, y + (k + 1) * step) for k in range(5)]
    expected_transitions = [(f'{"LU"[k % 2]}{k}', f'{"UL"[k % 2]}{k + 1}') for k in range(5)]
    return {
        'energy_gap_is_five_photon_quanta': quantum > 0 and constants['Etwo'] - constants['Eone'] == 5 * quantum,
        'nondegenerate_replica_coordinates': all(constants[key] > 0 for key in ('ScaleB', 'DX', 'HalfLevel')),
        'five_equal_steps_connect_level_anchors': step > 0 and anchors['A2'] == (x, y + 5 * step) and Counter(ladder) == Counter(expected_ladder),
        'both_ladder_levels_are_visible_at_anchors': sorted(a for a, left, right in displayed_levels if left <= 0 <= right and left < right) == ['A1', 'A2'],
        'ladder_labels_follow_level_anchors': sorted(ladder_labels) == [('A1', '1'), ('A2', '2')],
        'both_replica_families_cover_orders_zero_through_five': sorted(replica_indices) == list(range(6)) and len(replica_checks) == 1,
        'replicas_follow_level_and_photon_order': len(replica_checks) == 1 and replica_checks[0]['replicas_follow_level_and_photon_order'],
        'replica_levels_follow_anchors': len(replica_checks) == 1 and replica_checks[0]['replica_levels_follow_anchors'],
        'replica_labels_follow_quantum_states': replica_label_loops == [True],
        'five_transitions_preserve_directed_quantum_connectivity': Counter(transitions) == Counter(expected_transitions),
    }, {'photon_quantum': str(quantum), 'ladder_steps': len(ladder), 'replica_orders': replica_indices, 'transitions': transitions}


def unique(pattern, source, name):
    matches = re.findall(pattern, source)
    if len(matches) != 1:
        raise ValueError(f'Expected exactly one recognized {name}')
    return matches[0]


def check(source_bytes):
    result = {'id': 'AK-F3_3', 'level': 'L4', 'source_sha256': hashlib.sha256(source_bytes).hexdigest()}
    try:
        source = source_bytes.decode('utf-8-sig').replace('\r\n', '\n')
        template = source
        for name in WIDTHS:
            template = re.sub(rf'(\\def\\{name}\{{){NUMBER}(\}})', r'\1<value>\2', template)
        template = re.sub(AMPLITUDE, r'\1<amplitude>\3', template)
        template = re.sub(DOMAIN, 'domain=<domain>', template)
        if hashlib.sha256(template.encode()).hexdigest() != TEMPLATE_SHA256:
            raise ValueError('The source differs from the verified Gaussian model outside its parameters')
        center, lobe, separation = (
            Fraction(unique(rf'\\def\\{name}\{{({NUMBER})\}}', source, name)) for name in WIDTHS
        )
        if center <= 0 or lobe <= 0 or separation <= 0:
            raise ValueError('The Gaussian widths and separation must be positive')

        _, amplitude, _ = unique(AMPLITUDE, source, 'La')
        expression = amplitude.strip(' \t')
        factor = re.fullmatch(rf'\\Cs\s*/\s*\(\s*({NUMBER})\s*\*\s*\\Ls\s*\)', expression, re.ASCII)
        if re.fullmatch(NUMBER, expression):
            coefficient = Fraction(expression)
        elif factor and Fraction(factor[1]) != 0:
            coefficient = center / (Fraction(factor[1]) * lobe)
        else:
            raise ValueError('Unsupported literal or width ratio for La')

        # A translated Gaussian still has integral sigma * sqrt(pi) over the real line.
        area_over_sqrt_pi = center - 2 * coefficient * lobe
        result.update(status='PASS' if area_over_sqrt_pi == 0 else 'FAIL',
                      full_domain_area_over_sqrt_pi=str(area_over_sqrt_pi))

        plotted = re.search(rf'domain=({NUMBER}):({NUMBER})[^\n]*plot\s*\(\\x,\{{zp\(\\x\)\}}\)', source)
        if plotted:
            lower, upper = (float(value) for value in plotted.groups())
            if not (math.isfinite(lower) and math.isfinite(upper) and lower < upper):
                raise ValueError('Invalid plot domain')

            def area(width, shift):
                width, shift = float(width), float(shift)
                return width * math.sqrt(math.pi) / 2 * (
                    math.erf((upper - shift) / width) - math.erf((lower - shift) / width)
                )

            plot_area = area(center, 0) - float(coefficient) * (
                area(lobe, separation) + area(lobe, -separation)
            )
            if not math.isfinite(plot_area):
                raise ValueError('Non-finite area on the plot domain')
            result.update(plot_domain=[lower, upper], plot_domain_area=plot_area)
    except (ValueError, ArithmeticError) as error:
        return {key: result[key] for key in ('id', 'level', 'source_sha256')} | {'status': 'NOT_RUN', 'reason': str(error)}
    return result


def check_spectral_lines(source_bytes):
    result = {'id': 'AK-F6_1', 'level': 'L4', 'source_sha256': hashlib.sha256(source_bytes).hexdigest()}
    try:
        source = source_bytes.decode('utf-8-sig').replace('\r\n', '\n')
        template = re.sub(SPECTRAL_AMPLITUDE, r'\1<amplitude>\3', source)
        if hashlib.sha256(template.encode()).hexdigest() != SPECTRAL_TEMPLATE_SHA256:
            raise ValueError('The plotted lines differ from the verified Gaussian and Lorentzian templates')
        _, amplitude, _ = unique(SPECTRAL_AMPLITUDE, source, 'AG')
        expression = amplitude.strip(' \t')
        required_amplitude = math.sqrt(math.pi * math.log(2))
        if re.fullmatch(r'sqrt\s*\(\s*pi\s*\*\s*ln\s*\(\s*2\s*\)\s*\)', expression, re.ASCII):
            actual_amplitude = required_amplitude
        elif re.fullmatch(NUMBER, expression):
            actual_amplitude = float(expression)
        else:
            raise ValueError('Unsupported Gaussian amplitude')
        if not math.isfinite(actual_amplitude) or actual_amplitude <= 0:
            raise ValueError('The Gaussian amplitude must be finite and positive')

        # Both recognized profiles attain half maximum at x=±1. Their full-domain
        # areas before the common display scale are AG*sqrt(pi/log(2)) and pi.
        area_ratio = actual_amplitude / required_amplitude
        result.update(status='PASS' if math.isclose(area_ratio, 1, rel_tol=1e-12) else 'FAIL',
                      gaussian_fwhm=2, lorentzian_fwhm=2, full_domain_gaussian_to_lorentzian_area_ratio=area_ratio)
    except (ValueError, ArithmeticError) as error:
        result.update(status='NOT_RUN', reason=str(error))
    return result


def main():
    formal_cases = {
        'AK-F3_1': ('AK/F3_1/figure.tex', verify_echo_delays),
        'SV-040': ('SR/SV-040/figure.tex', verify_native_gaussian),
        'AK-F9_5': ('AK/F9_5/figure.tex', verify_photon_transitions),
        'AK-F10_6': ('AK/F10_6/figure.tex', verify_branching_trees),
    }
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, nargs='?')
    parser.add_argument('--case', choices=['AK-F3_3', 'AK-F6_1', *formal_cases], default='AK-F3_3')
    args = parser.parse_args()
    if args.case in formal_cases:
        relative, verifier = formal_cases[args.case]
        result = formal_check(args.case, (args.source or FIXTURES / relative).read_bytes(), verifier)
    elif args.case == 'AK-F6_1':
        result = check_spectral_lines((args.source or SPECTRAL_FIXTURE).read_bytes())
    else:
        result = check((args.source or DEFAULT_FIXTURE).read_bytes())
    print(json.dumps(result, indent=2, allow_nan=False))
    return {'PASS': 0, 'FAIL': 1, 'NOT_RUN': 2}[result['status']]


if __name__ == '__main__':
    raise SystemExit(main())
