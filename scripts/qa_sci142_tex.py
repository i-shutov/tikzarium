"""XeLaTeX command for local SCI142 evidence runs."""

import subprocess


def xelatex_command(engine):
    version = subprocess.run([engine, '--version'], capture_output=True, timeout=15, check=True).stdout
    if b'MiKTeX' in version:
        installer = ['--disable-installer']
    elif b'TeX Live' in version:
        installer = []
    else:
        raise ValueError('Unable to verify an engine with package installation disabled')
    return [engine, *installer, '-no-shell-escape', '-interaction=nonstopmode', '-halt-on-error']
