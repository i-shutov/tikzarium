# QA / Release acceptance contract

## Current release status — 2026-12-21 (`v1.0.0` / `v1.0.1` released; `v1.1.0` `ST-SCI` on `develop`)

- **`v1.0.0` (`f3a5829a`)** and **`v1.0.1` (`66b80eaf`)** are released on `main` (Tauri v2 + Rust, qualified on **Windows 11 Pro x64 `build 22631`, `96 DPI / 100%`**; see [RELEASE_NOTES_1_0_1_RU.md](RELEASE_NOTES_1_0_1_RU.md), [KNOWN_ISSUES_WINDOWS_1_0_RU.md](KNOWN_ISSUES_WINDOWS_1_0_RU.md), [WINDOWS_1_0_RELEASE_CONTROL_RU.md](WINDOWS_1_0_RELEASE_CONTROL_RU.md)).
- **`v1.1.0` (`ST-SCI`)** on `develop` has passed `shiny239` Linux/Xvfb QA (`17/17 = 0`, `20/20` MSU courses corpus, `10/10` Asymptote `2.87` smoke, `6/6` Typst `0.15.1` offline CeTZ smoke, `14/14` static UX audit), **NOT yet natively qualified on Windows 11 (`Wave D`)**.
- **Post-`1.0` backlog (NOT qualified):** Windows `120/192 DPI`, physical Windows 10 `W3`, Authenticode signing, native Linux/macOS desktop releases.

---

## Historical archive — 2026-11-11 / 2026-11-07 (preserved for traceability)

### SCIENTIFIC STUDIO v1.0.0 ACCEPTANCE OVERRIDE — 11.11.2026

[Approved entire ST-SCI release scope](RELEASE_SCOPE_SCIENTIFIC_STUDIO_1_0_RU.md) supersedes any outdated UX-only, 96DPI-only or Scientific-after-1.0 claim below. Complete multi-document polished Studio, all UX-F01…14/G3, corpus SCI142 142/103, science AI88, PGFPlots and Asymptote/Typst/CeTZ real scoped native scientific source-edit/Undo/build/export, independent scientific/visual QA, exact-final-source W0–W4 on Windows10/Server, IME and 96/120/192. Old source SHA passes do not qualify current scientific release. Stable 1.0 NO-GO; no relaxed tests.


**LATEST RELEASE STATUS (2026-11-07):** Windows 1.0 first. Current main 4b79d71a has W0 hosted native/ZIP PASS, W1 personal Server current-user MiKTeX PDF PASS, W2 actual RDP visible native HWND @125% but foreground/F1/PNG BLOCKED, physical Windows10 W3 NOT_RUN, installer/stable W4 BLOCKED. Existing HIGH Administrator is supported with visible trusted-document warning; old non-admin/HIGH restrictions below are historical, not release gates. [Canonical W0–W4](WINDOWS_1_0_RELEASE_CONTROL_RU.md) · [79 problems/solutions](TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md).


## 1. Test matrix

| Layer | Windows 10 22H2 x64 | macOS ARM64 | CI-only notes |
| --- | --- | --- | --- |
| Rust build/tests/clippy | required physical smoke | required physical smoke (M1/M4) | GitHub `windows-2022` and `macos-15` jobs |
| Launch and UI | font/IME/Cyrillic, dpi, file chooser | Retina, clipboard, menus | CI alone not enough |
| TeX integration | existing XeLaTeX distribution | existing XeLaTeX distribution | install pinned fixture TeX in CI where feasible |
| Full project | nested includes, spaces/Cyrillic paths | package install paths/permissions | use local fixture projects |
| Runtime failures | no TeX, no package, timeout, cancel | same | failure injection |

Current GitHub-hosted macOS labels `macos-15` are ARM64 M1; `windows-2022` is Windows Server and cannot prove Windows 10 compatibility. The user's actual hardware is the final acceptance environment.

## 2. Fixture categories

- G00: minimal source/preview, UTF-8/Cyrillic and `fontspec` XeLaTeX.
- G01: standalone / full document / multifile / external assets.
- G02: basic PGF/TikZ nodes, paths, styles, scopes, expressions.
- G03: unknown macros, comments, user style keys, opaque regions (byte-preserving).
- G04: editable visuals / minimal source edits / undo / copy/paste.
- G05: geometry DAG: intersections, degeneracies, cycles, constraints.
- G06: third-party packages with XeLaTeX: verified profiles per TeX version.
- G07: incompatible engine dependencies: explicit reporting, no silent compiler change.
- G08: security: untrusted source, shell-escape off, helper permissions, resource limits.
- G09: PDF preview/export high DPI, crops, PDF/vector/text fidelity.
- G10: both native OS release artifacts, installed versus portable setup.

## 3. R4 legacy reference acceptance

Research pack dated 2026-10-29:
- 135 active source → PDF runs; 158 pages; 18 semantic fixtures.
- Earlier reported **135/135 clean-compile**, **131/135 warning gate**.
- Four examples **O027/O028/O030/O047** carry unresolved extra nullfont .01pt diagnostics.
- 72 dpi raster equality confirmed for the frozen original environment only. Does not prove pixel identity across different TeX versions, fonts, rasterizers or OS.
- Seven retained historical themes not rerun in R4.
- External Asymptote/MetaPost/Graphviz examples are separate workflows and not XeLaTeX library compatibility tests.

Re-run on Windows and macOS with recorded exact TeX environment and hashes. For differences use vector/text inspection and measured page/geometry comparisons before assigning a failure or exception.

Do not ship binaries or copyrighted image assets from the research pack until provenance/licensing review. Store fixture checksums and source locators.

## 4. Release gates

1. **Build/CI**: formatting, clippy (documented exceptions only), tests, dependency inventory and binaries for Windows and macOS ARM64.
2. **Integration**: open, compile XeLaTeX, render, edit, save, reopen, export, recovery; typed and unknown constructs.
3. **Visual**: no clipped panels, truncated critical data, broken glyphs, stale previews mislabeled exact, alignment/anchor errors.
4. **Compatibility**: package matrix status is evidence-based; Lua-only limitations are visible.
5. **Security**: default no shell escape; no unreviewed external process or network use; no corrupted documents.
6. **Provenance**: Git SHA, dependency-lock hashes, environment, artifact hashes and `KNOWN_ISSUES.md`.
7. **Manual acceptance**: Windows 10 x64 + physical M1/M4; document actual OS/TeX versions and observed user flows.

Never change a fixture merely to make a failing render pass without an explicit review and explanation. Never turn “not tested” into “pass.”

## 5. Release evidence records

```text
release/
  manifest.json         # SHA, build profile, package versions, binaries
  hashes.sha256
  qa-results.json       # machine-readable per-fixture/per-platform PASS/FAIL/SKIP
  visual-review.md
  compatibility.csv
  known-issues.md
  win10-smoke.md
  macos-arm64-smoke.md
```

A missing physical smoke record blocks a production release but can be documented for an internal unaccepted development artifact.
