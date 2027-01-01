#!/usr/bin/env python3
"""Check AK-F15_9 energy heights and their common TeX formula binding."""

import argparse
import hashlib
import json
import re
from collections import Counter
from fractions import Fraction
from pathlib import Path
from typing import NamedTuple


FIXTURE = (
    Path(__file__).resolve().parents[1]
    / 'roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F15_9/figure.tex'
)
DECIMAL = r'(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)'
NUMBER = rf'[+-]?{DECIMAL}'
OFFSET = rf'[+-]\s*{DECIMAL}'
ARGUMENT = rf'\{{\s*{NUMBER}\s*\}}'
CALL = rf'\\[A-Za-z]+\s*{ARGUMENT}\s*{ARGUMENT}'
CALL_GROUPS = rf'\\([A-Za-z]+)\s*\{{\s*({NUMBER})\s*\}}\s*\{{\s*({NUMBER})\s*\}}'
MEAN = rf'\(\s*{CALL}\s*\+\s*{CALL}\s*\)\s*/\s*2'
HEIGHT = rf'(?:{NUMBER}|\{{\s*(?:{CALL}|{MEAN})\s*(?:{OFFSET})?\s*\}})'
POINT = rf'\(\s*({NUMBER})\s*,\s*({HEIGHT})\s*\)'
FORMULA = re.compile(rf'\\newcommand\s*\{{\\([A-Za-z]+)\}}\s*\[2\]\s*'
                     rf'\{{\s*({NUMBER})\s*\+\s*({NUMBER})\s*\*\s*\(\s*#1\s*\)\s*'
                     rf'\+\s*({NUMBER})\s*\*\s*\(\s*#2\s*\)\s*\}}')
DIMENSION = rf'{NUMBER}(?:pt|mm)'
LEVEL = re.compile(r'\\textit\{([0-9]+)\s*,\s*([0-9]+)\}')
OMEGA = re.compile(r'\\hbar\\omega_([12])')
DRAW = re.compile(rf'\\draw\s*\[(ax|fine|light|dim)\]\s*{POINT}\s*--\s*{POINT}')
NODE = re.compile(rf'\\node\s*\[([^\[\]]+)\]\s*at\s*{POINT}\s*\{{\$([^$]+)\$\}}')
LABEL_OPTION = re.compile(rf'(?:lab|small|anchor=(?:south|west)|fill=white|fill opacity={NUMBER}|text opacity=1|rotate=90)')
TIP = rf'\{{Latex\[length={DIMENSION},width={DIMENSION}\]\}}'
PAINT = re.compile(rf'(?:line width={DIMENSION}|line cap=butt|inner sep={DIMENSION}|-{TIP}|{TIP}-{TIP}'
                   rf'|font=\\fontsize\{{{NUMBER}\}}\{{{NUMBER}\}}\\selectfont)')
USED_STYLES = frozenset({'fine', 'light', 'ax', 'dim', 'lab', 'small'})
UNUSED_STYLES = frozenset({'lev', 'curve', 'ray', 'flow', 'panel'})
STATES_BY_M = (7, 6, 6, 5, 5, 5, 4, 4, 3, 3, 3, 2, 2)
EXPECTED_STATES = {(n, m) for m, count in enumerate(STATES_BY_M) for n in range(count)}


class Height(NamedTuple):
    value: Fraction
    references: tuple[tuple[str, Fraction, Fraction], ...] = ()
    offset: Fraction = Fraction(0)

    def follows(self, state, offset=0):
        return self.references == (('EnergyAt', *state),) and self.offset == offset

    def follows_midpoint(self, first, second, offset):
        # Two references are only parsed from the equally weighted mean syntax.
        expected = [('EnergyAt', *first), ('EnergyAt', *second)]
        return sorted(self.references) == sorted(expected) and self.offset == offset


class Stroke(NamedTuple):
    style: str
    x1: Fraction
    y1: Height
    x2: Fraction
    y2: Height

    def crosses(self, x):
        return min(self.x1, self.x2) < x < max(self.x1, self.x2)


class Label(NamedTuple):
    x: Fraction
    y: Height
    text: str


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def split_options(text):
    brackets = {'{': '}', '[': ']'}
    stack = []
    start = 0
    for pos, char in enumerate(text):
        if char in brackets:
            stack.append(brackets[char])
        elif char in brackets.values():
            require(stack and stack.pop() == char, 'Unbalanced TikZ style declaration')
        elif char == ',' and not stack:
            yield text[start:pos].strip()
            start = pos + 1
    require(not stack, 'Unbalanced TikZ style declaration')
    yield text[start:].strip()


def check_preamble(preamble):
    match = re.fullmatch(
        r'\s*\\documentclass\[border=[0-9]+pt\]\{standalone\}\s*'
        r'\\usepackage\{fontspec,unicode-math\}\s*\\setmainfont\{[A-Za-z0-9 .-]+\}\s*'
        r'\\setmathfont\{[A-Za-z0-9 .-]+\}\s*\\usepackage\{tikz\}\s*'
        r'\\usetikzlibrary\{([A-Za-z.,\s]+)\}\s*\\tikzset\{(.+)\}\s*\\pagestyle\{empty\}\s*(.*)',
        preamble, re.S,
    )
    require(match, 'Expected the known stand-alone TikZ preamble')
    libraries, styles, rules = match.groups()
    require({name.strip() for name in libraries.split(',')} <= {
        'arrows.meta', 'calc', 'patterns', 'decorations.markings', 'decorations.pathmorphing', 'decorations.pathreplacing',
    }, 'Unknown TikZ library')
    defined = set()
    for entry in split_options(styles):
        style = re.fullmatch(r'([a-z]+)\s*/\.style\s*=\s*\{(.*)\}', entry, re.S)
        require(style, 'Unknown TikZ style declaration')
        name, options = style.groups()
        require(name not in defined and name in (USED_STYLES | UNUSED_STYLES), 'Unknown or duplicate level style')
        defined.add(name)
        if name in USED_STYLES:
            require(all(PAINT.fullmatch(option) for option in split_options(options)), 'Level style has a non-paint effect')
    require(USED_STYLES <= defined, 'Missing standard level styles')
    formulas = {}
    while rules.strip():
        rules = rules.lstrip()
        declaration = FORMULA.match(rules)
        require(declaration, 'Unknown energy formula declaration')
        name, origin, step_n, step_m = declaration.groups()
        require(name not in formulas, 'Duplicate definition of an energy formula')
        formulas[name] = tuple(map(Fraction, (origin, step_n, step_m)))
        rules = rules[declaration.end():]
    return formulas


def read_height(raw, formulas):
    if not raw.startswith('{'):
        return Height(Fraction(raw))
    expression = raw[1:-1].strip()
    direct = re.fullmatch(rf'{CALL_GROUPS}\s*({OFFSET})?', expression)
    mean = re.fullmatch(rf'\(\s*{CALL_GROUPS}\s*\+\s*{CALL_GROUPS}\s*\)\s*/\s*2\s*({OFFSET})?', expression)
    require(direct or mean, 'Unknown energy height expression')
    groups = (direct or mean).groups()
    offset = Fraction(''.join(groups[-1].split())) if groups[-1] else Fraction(0)
    values, references = [], []
    for i in range(0, len(groups) - 1, 3):
        name, n_raw, m_raw = groups[i:i + 3]
        require(name in formulas, 'Undefined energy formula in a coordinate')
        n, m = Fraction(n_raw), Fraction(m_raw)
        origin, step_n, step_m = formulas[name]
        values.append(origin + n * step_n + m * step_m)
        references.append((name, n, m))
    return Height(sum(values) / len(values) + offset, tuple(references), offset)


def read_items(source):
    text = source.decode('utf-8-sig').replace('\r\n', '\n')
    # Preserve control symbols, including \%, and keep comment endings as token boundaries.
    active = re.sub(r'\\[^\n]|%[^\r\n]*', lambda match: match[0] if match[0].startswith('\\') else '', text)
    match = re.fullmatch(r'(.*?)\\begin\{document\}\s*\\begin\{tikzpicture\}\s*'
                         r'\[\s*x=1cm\s*,\s*y=1cm\s*,\s*line join=round\s*\]'
                         r'(.*?)\\end\{tikzpicture\}\s*\\end\{document\}\s*', active, re.S)
    require(match, 'Expected a single level picture with centimetre axes')
    preamble, body = match.groups()
    formulas = check_preamble(preamble)
    parts = body.split(';')
    require(len(parts) > 1 and not parts[-1].strip(), 'Unterminated picture command')
    items = []
    for part in parts[:-1]:
        draw = DRAW.fullmatch(part.strip())
        if draw:
            style, x1, y1, x2, y2 = draw.groups()
            items.append(Stroke(style, Fraction(x1), read_height(y1, formulas), Fraction(x2), read_height(y2, formulas)))
            continue
        node = NODE.fullmatch(part.strip())
        require(node and all(LABEL_OPTION.fullmatch(option) for option in split_options(node[1])),
                'Unsupported level geometry or label options')
        label = node[4].strip()
        require(LEVEL.fullmatch(label) or OMEGA.fullmatch(label) or label in {'n', 'm', 'E_{nm}'}, 'Unknown picture label')
        items.append(Label(Fraction(node[2]), read_height(node[3], formulas), label))
    return items, formulas


def check_levels(source):
    items, formulas = read_items(source)
    rows, dimensions, dimension_labels, origins = [], {}, {}, []
    vertical = [item for item in items if isinstance(item, Stroke) and item.style == 'ax' and item.x1 == item.x2]
    require(len(vertical) == 1, 'Expected one vertical energy axis')
    energy_x = vertical[0].x1
    for index, item in enumerate(items):
        if isinstance(item, Stroke):
            if item.style == 'fine' and item.crosses(energy_x):
                origins.append(item)
            continue
        state = LEVEL.fullmatch(item.text)
        omega = OMEGA.fullmatch(item.text)
        if state:
            require(0 < index < len(items) - 1, 'A state label lacks its adjacent stroke pair')
            left, right = items[index - 1], items[index + 1]
            require(isinstance(left, Stroke) and isinstance(right, Stroke) and (left.style, right.style) == ('fine', 'light'),
                    'A state label lacks its adjacent stroke pair')
            rows.append((tuple(map(int, state.groups())), item, left, right))
        elif omega:
            dimension = items[index - 1] if index else None
            require(isinstance(dimension, Stroke) and dimension.style == 'dim' and omega[1] not in dimensions,
                    'Expected one labeled dimension per energy spacing')
            dimensions[omega[1]] = dimension
            dimension_labels[omega[1]] = item
    require(len(origins) == 1 and set(dimensions) == {'1', '2'} and rows, 'Missing origin, dimensions, or level rows')
    origin = origins[0]
    zero = origin.y1.value
    step_n, step_m = (dimensions[key].y2.value - dimensions[key].y1.value for key in ('1', '2'))
    deviations, detached_labels, unbound_rows, regular_label_offsets = [], [], [], set()
    for state, label, left, right in rows:
        n, m = state
        expected = zero + n * step_n + m * step_m
        stroke_heights = (left.y1, left.y2, right.y1, right.y2)
        residual = max(abs(y.value - expected) for y in stroke_heights)
        if residual:
            deviations.append({'n': n, 'm': m, 'expected_y': str(expected), 'max_residual': str(residual)})
        label_offset = label.y.value - left.y1.value
        if state != (0, 0):
            regular_label_offsets.add(label_offset)
        wrong_side = label_offset >= 0 if state == (0, 0) else label_offset <= 0
        if (label.x != (left.x1 + left.x2) / 2 or wrong_side or
                not (left.x1 < left.x2 < energy_x and right.crosses(energy_x))):
            detached_labels.append([n, m])
        if not (all(y.follows(state) for y in stroke_heights) and label.y.follows(state, label_offset)):
            unbound_rows.append([n, m])
    pairs = Counter(state for state, *_ in rows)
    left_count = sum(isinstance(item, Stroke) and item.style == 'fine' for item in items) - 1
    right_count = sum(isinstance(item, Stroke) and item.style == 'light' and item.crosses(energy_x) for item in items)
    omega_annotations = {'1': ((1, 0), Fraction(0)), '2': ((0, 1), Fraction(1, 4))}
    guides = [item for item in items if isinstance(item, Stroke) and item.style == 'light' and not item.crosses(energy_x)]
    guides_by_dimension = {key: sorted((guide for guide in guides if guide.crosses(dim.x1)), key=lambda g: g.y1.value)
                           for key, dim in dimensions.items()}
    guides_paired = len(guides) == 4 and all(len(pair) == 2 for pair in guides_by_dimension.values()) and all(
        sum(guide.crosses(dim.x1) for dim in dimensions.values()) == 1 for guide in guides)
    guide_heights_match = guides_paired and all(
        guide.y1.value == guide.y2.value == endpoint.value
        for key, dim in dimensions.items()
        for guide, endpoint in zip(guides_by_dimension[key], (dim.y1, dim.y2)))
    label_heights_match = all(
        dimension_labels[key].y.value == (dim.y1.value + dim.y2.value) / 2 + omega_annotations[key][1]
        for key, dim in dimensions.items())
    checks = {
        'origin_and_spacings': origin.y2.value == zero and step_n > 0 and step_m > 0 and
            all(dim.x1 == dim.x2 and dim.y1.value == zero for dim in dimensions.values()),
        'one_pair_per_labeled_state': pairs == Counter(EXPECTED_STATES) and len(rows) == left_count == right_count,
        'label_and_energy_axis_alignment': not detached_labels and len(regular_label_offsets) == 1,
        'both_strokes_match_linear_energy': not deviations,
        'dimension_guides_and_labels_align': guide_heights_match and label_heights_match,
    }
    binding_checks = {
        'one_declared_energy_formula': set(formulas) == {'EnergyAt'},
        'level_strokes_and_labels_follow_state': not unbound_rows,
        'origin_and_dimensions_follow_formula': origin.y1.follows((0, 0)) and origin.y2.follows((0, 0)) and
            all(dimensions[key].y1.follows((0, 0)) and dimensions[key].y2.follows(state)
                for key, (state, _) in omega_annotations.items()),
        'dimension_guides_follow_formula': guides_paired and all(
            guide.y1.follows(state) and guide.y2.follows(state)
            for key, (excited, _) in omega_annotations.items()
            for guide, state in zip(guides_by_dimension[key], ((0, 0), excited))),
        'dimension_labels_follow_formula_midpoints': all(
            dimension_labels[key].y.follows_midpoint((0, 0), excited, offset)
            for key, (excited, offset) in omega_annotations.items()),
    }
    heights = {left.y1.value for _, _, left, _ in rows}
    return {
        'checks': checks,
        'numerical_consistency': 'PASS' if all(checks.values()) else 'FAIL',
        'binding_checks': binding_checks,
        'common_formula_binding': 'PASS' if all(binding_checks.values()) else 'FAIL',
        'energy_formulas': {name: list(map(str, coefficients)) for name, coefficients in formulas.items()},
        'unbound_rows': unbound_rows,
        'states': len(rows),
        'distinct_energy_heights': len(heights),
        'state_strokes': left_count,
        'axis_strokes': right_count,
        'states_by_m': dict(sorted(Counter(m for (_, m), *_ in rows).items())),
        'geometry_cm': {'origin': str(zero), 'step_n': str(step_n), 'step_m': str(step_m),
                        'height_min': str(min(heights)), 'height_max': str(max(heights))},
        'step_m_over_step_n': str(step_m / step_n) if step_n else None,
        'deviations': deviations,
        'detached_labels': detached_labels,
    }


def check(source):
    result = {'id': 'AK-F15_9', 'level': 'L4', 'source_sha256': hashlib.sha256(source).hexdigest()}
    try:
        levels = check_levels(source)
        status = 'PASS' if levels['numerical_consistency'] == levels['common_formula_binding'] == 'PASS' else 'FAIL'
        return result | {'status': status} | levels
    except (ValueError, ArithmeticError) as error:
        return result | {'status': 'NOT_RUN', 'numerical_consistency': 'NOT_RUN', 'common_formula_binding': 'NOT_RUN',
                         'reason': str(error)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, nargs='?', default=FIXTURE)
    args = parser.parse_args()
    result = check(args.source.read_bytes())
    print(json.dumps(result, indent=2, allow_nan=False))
    return {'PASS': 0, 'FAIL': 1, 'NOT_RUN': 2}[result['status']]


if __name__ == '__main__':
    raise SystemExit(main())
