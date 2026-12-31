#!/usr/bin/env python3
"""Check explicitly specified mathematical invariants for SCI142 fixtures."""
import argparse
import hashlib
import json
import math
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
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, nargs='?')
    parser.add_argument('--case', choices=['AK-F3_3', 'AK-F6_1'], default='AK-F3_3')
    args = parser.parse_args()
    if args.case == 'AK-F6_1':
        result = check_spectral_lines((args.source or SPECTRAL_FIXTURE).read_bytes())
    else:
        result = check((args.source or DEFAULT_FIXTURE).read_bytes())
    print(json.dumps(result, indent=2, allow_nan=False))
    return {'PASS': 0, 'FAIL': 1, 'NOT_RUN': 2}[result['status']]


if __name__ == '__main__':
    raise SystemExit(main())
