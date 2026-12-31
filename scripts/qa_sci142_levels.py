#!/usr/bin/env python3
"""Check literal AK-F15_9 energy levels separately from their live TeX binding."""

import argparse
import hashlib
import json
import re
from collections import Counter
from fractions import Fraction
from pathlib import Path
from typing import NamedTuple


FIXTURE = Path(__file__).resolve().parents[1] / 'roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F15_9/figure.tex'
NUMBER = r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)'
POINT = rf'\(\s*({NUMBER})\s*,\s*({NUMBER})\s*\)'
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


class Stroke(NamedTuple):
    style: str
    x1: Fraction
    y1: Fraction
    x2: Fraction
    y2: Fraction

    def crosses(self, x):
        return min(self.x1, self.x2) < x < max(self.x1, self.x2)


class Label(NamedTuple):
    x: Fraction
    y: Fraction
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
        r'\\usetikzlibrary\{([A-Za-z.,\s]+)\}\s*\\tikzset\{(.+)\}\s*\\pagestyle\{empty\}\s*',
        preamble, re.S,
    )
    require(match, 'Expected the static stand-alone TikZ preamble')
    libraries, styles = match.groups()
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


def read_items(source):
    text = source.decode('utf-8-sig').replace('\r\n', '\n')
    # Preserve control symbols, including \%, and keep comment endings as token boundaries.
    active = re.sub(r'\\[^\n]|%[^\r\n]*', lambda match: match[0] if match[0].startswith('\\') else '', text)
    match = re.fullmatch(r'(.*?)\\begin\{document\}\s*\\begin\{tikzpicture\}\s*'
                         r'\[\s*x=1cm\s*,\s*y=1cm\s*,\s*line join=round\s*\]'
                         r'(.*?)\\end\{tikzpicture\}\s*\\end\{document\}\s*', active, re.S)
    require(match, 'Expected a single literal level picture with centimetre axes')
    preamble, body = match.groups()
    check_preamble(preamble)
    parts = body.split(';')
    require(len(parts) > 1 and not parts[-1].strip(), 'Unterminated picture command')
    items = []
    for part in parts[:-1]:
        draw = DRAW.fullmatch(part.strip())
        if draw:
            items.append(Stroke(draw[1], *map(Fraction, draw.groups()[1:])))
            continue
        node = NODE.fullmatch(part.strip())
        require(node and all(LABEL_OPTION.fullmatch(option) for option in split_options(node[1])),
                'Unsupported literal-level command or label options')
        label = node[4].strip()
        require(LEVEL.fullmatch(label) or OMEGA.fullmatch(label) or label in {'n', 'm', 'E_{nm}'}, 'Unknown picture label')
        items.append(Label(Fraction(node[2]), Fraction(node[3]), label))
    return items


def literal_levels(source):
    items = read_items(source)
    rows, dimensions, origins = [], {}, []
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
            require(0 < index < len(items) - 1, 'A state label lacks its adjacent literal stroke pair')
            left, right = items[index - 1], items[index + 1]
            require(isinstance(left, Stroke) and isinstance(right, Stroke) and (left.style, right.style) == ('fine', 'light'),
                    'A state label lacks its adjacent literal stroke pair')
            rows.append((tuple(map(int, state.groups())), item, left, right))
        elif omega:
            dimension = items[index - 1] if index else None
            require(isinstance(dimension, Stroke) and dimension.style == 'dim' and omega[1] not in dimensions,
                    'Expected one labeled dimension per energy spacing')
            dimensions[omega[1]] = dimension
    require(len(origins) == 1 and set(dimensions) == {'1', '2'} and rows, 'Missing origin, dimensions, or level rows')
    origin = origins[0]
    zero = origin.y1
    step_n, step_m = (dimensions[key].y2 - dimensions[key].y1 for key in ('1', '2'))
    deviations, detached_labels, regular_label_offsets = [], [], set()
    for (n, m), label, left, right in rows:
        expected = zero + n * step_n + m * step_m
        residual = max(abs(y - expected) for y in (left.y1, left.y2, right.y1, right.y2))
        if residual:
            deviations.append({'n': n, 'm': m, 'expected_y': str(expected), 'max_residual': str(residual)})
        label_offset = label.y - left.y1
        if (n, m) != (0, 0):
            regular_label_offsets.add(label_offset)
        wrong_side = label_offset >= 0 if (n, m) == (0, 0) else label_offset <= 0
        if (label.x != (left.x1 + left.x2) / 2 or wrong_side or
                not (left.x1 < left.x2 < energy_x and right.crosses(energy_x))):
            detached_labels.append([n, m])
    pairs = Counter(state for state, *_ in rows)
    expected_steps_present = {(0, 0), (1, 0), (0, 1)} <= pairs.keys()
    left_count = sum(isinstance(item, Stroke) and item.style == 'fine' for item in items) - 1
    right_count = sum(isinstance(item, Stroke) and item.style == 'light' and item.crosses(energy_x) for item in items)
    checks = {
        'origin_and_spacings': origin.y1 == origin.y2 and step_n > 0 and step_m > 0 and
            all(dim.x1 == dim.x2 and dim.y1 == zero for dim in dimensions.values()),
        'one_pair_per_labeled_state': expected_steps_present and all(count == 1 for count in pairs.values()) and
            len(rows) == left_count == right_count,
        'label_and_energy_axis_alignment': not detached_labels and len(regular_label_offsets) == 1,
        'both_strokes_match_linear_energy': not deviations,
    }
    heights = {left.y1 for _, _, left, _ in rows}
    return {
        'checks': checks,
        'numerical_consistency': 'PASS' if all(checks.values()) else 'FAIL',
        'common_formula_binding': 'FAIL',
        'binding_evidence': 'Both energy strokes in every row use literal coordinates.',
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
        return result | {'status': 'FAIL'} | literal_levels(source)
    except (ValueError, ArithmeticError) as error:
        return result | {'status': 'NOT_RUN', 'numerical_consistency': 'NOT_RUN', 'common_formula_binding': 'NOT_RUN',
                         'reason': str(error)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, nargs='?', default=FIXTURE)
    args = parser.parse_args()
    result = check(args.source.read_bytes())
    print(json.dumps(result, indent=2, allow_nan=False))
    return {'FAIL': 1, 'NOT_RUN': 2}[result['status']]


if __name__ == '__main__':
    raise SystemExit(main())
