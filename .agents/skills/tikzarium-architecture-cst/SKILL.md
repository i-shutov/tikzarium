---
name: tikzarium-architecture-cst
description: >-
  Architectural invariants and Clean-TikZ CST engineering rules for TikZarium
  Studio (Tauri v2 + Rust + React/TypeScript). Use when modifying parsing,
  patching, selection, Undo/Redo, Inspector, Canvas, quick-bars, Control API
  operations, or Tauri IPC commands inside TikZarium.
---

# TikZarium Architecture & Clean-TikZ CST Rules

## 1. Shell, Crates & Protected Boundaries
- **Primary UI:** `apps/tikzarium-studio-tauri/` (Tauri v2 + React 19 + TypeScript + Vite). Shared Rust crates: `crates/tikzarium-core`, `crates/tikzarium-extensions`, `crates/tikzarium-cli`.
- **Frozen / protected:** Never develop GUI features in `crates/tikzarium-app` (archived `egui` donor). Do not alter `roadmap/**`, `docs/WINDOWS_1_0_RELEASE_CONTROL_RU.md`, `docs/TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md`, release tags, or `Cargo.lock`/`package.json`/`package-lock.json` without explicit owner approval.
- **Domain order:** `ST-SCI` is active; `ST-DATA` (new tabular import/mapping/cleaning/Data Figure UI) is strictly `QUEUED_BY_PRIORITY` (preserve existing `.dat`/`.csv` resource hashing only).
- **CSS, bundle & EOL hygiene:** Use only defined `--tz-*` tokens from `src/index.css` (e.g., `--tz-err`, never `--tz-danger`). Keep every Vite chunk `< 500 kB` with `0` warnings. Repository files use **LF (`\n`)**; on Windows, restore LF line endings before committing.

## 2. Clean-TikZ Authoring (Zero Legacy `% tikzarium:n1:` Emission)
- All Studio authoring surfaces (default startup doc `optics_lens.tex`, templates via `emitLegacyN1: false`, drawing gestures, Inspector inserts, package adapters) emit **pure idiomatic `.tex`/`.tikz`** with zero `% tikzarium:n1:<hex>` comments.
- Legacy `% tikzarium:n1:` files remain readable strictly for backward compatibility (reconciled against actual TeX tokens) and can be cleaned via `tikz.clean_legacy_n1` / `tz_plan_tikz_constraint_patch`.
- Native TeX (`'native-tex'`) is the sole authoring mode; legacy `'canvas-n1'` and `'hybrid'` modes are retired.

## 3. Dual-Runtime Span-Preserving CST & Patching
- **Parity contract:** Rust (`crates/tikzarium-extensions/src/tikz_cst/`) and TypeScript (`apps/tikzarium-studio-tauri/src/domain/tikz-cst/`) must stay byte-equivalent under `apps/tikzarium-studio-tauri/tests/tikz-cst-patch-contract-v1.json`.
- **3-Class Decidability Boundary:**
  - *Class A*: declarative balanced TikZ/PGF grammar → lossless visual edit & `1× Undo`.
  - *Class B* (`OpaqueSpanNode`): user macros, `\input`, `\ifnum`, large `\foreach` (`> 256`) → isolated byte-preserving span; never reject the whole document.
  - *Class C* (`RefusedControlNode`): `\catcode`, `\csname`, `\expandafter`, `\pgfextra`, `\write18`, `\directlua` (outside explicit LuaLaTeX profiles) → refuse visual patching on that node while keeping `ME-L2` editor/build/export functional.
- **4 Editability Modes:** `FreeLiteral`, `ParametricVar`, `RelationalOffset`, `DerivedZeroDof` (derived read-only points jump to parent dependencies on click).
- **Safety invariants:**
  - Exact revision/SHA-256 checking, rejection of overlapping/stale ranges, preservation of comments, unknown macros, Unicode, and CRLF/LF.
  - Strict UTF-16 ↔ UTF-8 conversion (`Option<usize>` returning `None` for mid-surrogate or out-of-range offsets; never silent rounding).
  - Zero `eval` / `new Function` in math evaluation (`pgfmath` / `\tikzmath`).
  - No-op Open/Save must never reformat user source.

## 4. Two-Tier Geometry & Synchronized Selection
- **Tier 2 (Authoritative Engine Telemetry):** Non-invasive `-no-shell-escape` `_tz_driver.tex` + `_tz_pgf_telemetry.tex` inside temp `work_dir` writing `.log` `\wlog` stream `-1` (never touches user `.tex`, `0` shift in `/CropBox`, `< 0.05 mm` PDF underlay alignment using exact TeX `pt` `72.27/in` vs PDF `bp` `72/in`). Publication export (`tz_export_pdf`, CLI `build`) compiles clean user source without telemetry wrappers.
- **Tier 1 (Interactive 60fps Drag):** `< 2 ms` incremental `SceneDependencyDag` with **zero** IPC calls during `pointermove`; commit one atomic `MultiSpanCheckedPatch` on `pointerup`.
- **4-way selection & low-travel UX:** Keep legacy primitive, Clean-TikZ primitive, package object, and CST statement selections synchronized. Render a non-occluding contextual `CanvasSelectionQuickBar` (`d_coupled <= 240 px`) alongside the selection-first above-the-fold Inspector card, and clear stale IDs when inserting/switching documents.

## 5. Modularity, Editor Performance & `ARCH-API-01`
- Avoid inflating `App.tsx`, `InspectorAndHelpPane.tsx`, `CanvasStage.tsx`, or `TexSourceEditor.tsx`: extract cohesive cards, quick-bars, formatters, and metric engines into focused modules with dedicated unit tests.
- **No per-keystroke full-buffer scans** in `TexSourceEditor` (`internalActiveLineRef` pattern): preserve 10k-line/1 MiB (`p95 <= 50 ms`) and 100k-line/10 MiB input budgets, IME composition guards (`isImeComposingEvent`), and layout-independent hotkeys (`ev.code`).
- **UI ↔ API parity (`ARCH-API-01`):** Route headless automation and live UI bridge mutations (`liveStudioAutomationBridge.ts` + `studioControlApi.ts`, `162` canonical ops + `18` TZ v3.2 aliases) through undoable source transactions respecting `dryRun: true` and explicit `params.source`.
- Preserve all `data-testid` attributes used by QA scripts during refactors.
