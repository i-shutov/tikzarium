#!/usr/bin/env python3
"""Generate exact-size TikZ documents for native G3 input and save tests."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys


FIXTURES = (
    ("g3-baseline-10k.tex", 10_000, 1_048_576),
    ("g3-stress-100k.tex", 100_000, 10_485_760),
)
HEADER = r"""\documentclass{article}
\usepackage{tikz}
\begin{document}
\begin{tikzpicture}
% G3NATIVE
  \draw[blue, thick] (0,0) -- (2,1) -- (3,0);
  \fill[orange] (2,1) circle (2pt);
  \draw[gray] (0,0) rectangle (3,1.3);
""".encode("ascii")
FOOTER = b"\\end{tikzpicture}\n\\end{document}\n"
PADDING = b"% Padding for the native editor benchmark"


def make_source(lines: int, size: int) -> bytes:
    padding_lines = lines - HEADER.count(b"\n") - FOOTER.count(b"\n")
    width, remainder = divmod(size - len(HEADER) - len(FOOTER), padding_lines)
    line = PADDING.ljust(width - 1, b".")
    return HEADER + (line + b".\n") * remainder + (line + b"\n") * (padding_lines - remainder) + FOOTER


def write_fixtures(target_dir: Path) -> Path:
    target_dir.mkdir(parents=True, exist_ok=True)
    files = {}
    fixtures = []
    for name, lines, size in FIXTURES:
        source = make_source(lines, size)
        files[target_dir / name] = source
        fixtures.append({
            "file": name,
            "lines": source.count(b"\n"),
            "bytes": len(source),
            "sha256": hashlib.sha256(source).hexdigest(),
        })

    manifest_path = target_dir / "manifest.json"
    files[manifest_path] = (json.dumps({"fixtures": fixtures}, indent=2) + "\n").encode("utf-8")
    for path, data in files.items():
        if path.exists() and path.read_bytes() != data:
            raise FileExistsError(f"Existing file has different contents: {path}")
    for path, data in files.items():
        try:
            output = path.open("xb")
        except FileExistsError:
            if path.read_bytes() != data:
                raise FileExistsError(f"Existing file has different contents: {path}") from None
        else:
            try:
                with output:
                    output.write(data)
            except OSError:
                path.unlink(missing_ok=True)
                raise
    return manifest_path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target_dir", type=Path, help="Directory for the TeX fixtures and manifest.json")
    args = parser.parse_args()
    try:
        print(write_fixtures(args.target_dir))
    except OSError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
