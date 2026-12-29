/**
 * Read-only SCI142 L2 audit using the Studio CST, path graph, and native Rust CLI.
 * Manifest features are hints for review, not assertions about support or editability.
 * Run from the Studio directory: npx tsx scripts/qa-sci142-l2.ts <cli.exe> <output.json>
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  buildStyleCascadeFromSource, extractPgfMathEnvFromSource, parsePathActionGraph,
  parseDirectFillBetweenStyle, parsePgfKeysAst, parseTikzCst, resolveTikzCoord, scanAllScientificPackages,
} from '../src/domain/tikz-cst';
import type { TikzStatement } from '../src/domain/tikz-cst';
import { isSourceBoundary } from '../src/domain/sourceDigest';
import { parseScenePackageObjects } from '../src/domain/packageCanvasSemantics';
import { SCI142_HINT_REVIEW } from './qa-sci142-l2-hints';

type Fixture = { id: string; corpus: string; source_path: string; source_sha256: string; features: string[] };
type NativeSpan = { start: number; end: number; line_start: number };
type NativeNode = {
  kind: string | Record<string, { body?: NativeNode[]; body_span?: NativeSpan }>;
  span: NativeSpan;
  raw_command: string;
  decidability: string;
};
type NativeDoc = {
  source_sha256: string; byte_len: number; revision: number; opaque_count: number; refused_count: number;
  pictures: { span: NativeSpan; statements: NativeNode[] }[];
};
type Response<T> = { id: string; ok: boolean; result: T; error?: string };

const [cli, output, mode] = process.argv.slice(2);
assert.ok(cli && output && (!mode || mode === '--observe'),
  'usage: qa-sci142-l2.ts <cli> <report.json> [--observe]');
const root = resolve('../../roadmap/Tikzarium_Scientific_142_R4');
const manifest = JSON.parse(readFileSync(join(root, 'QA_MANIFEST.json'), 'utf8')) as {
  source_git_sha: string; figures: Fixture[];
};
assert.equal(manifest.figures.length, 142);
assert.equal(new Set(manifest.figures.map((f) => f.id)).size, 142);
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const sources = manifest.figures.map((f) => {
  const file = join(root, f.source_path);
  const bytes = readFileSync(file);
  assert.equal(digest(bytes), f.source_sha256, f.id);
  return { ...f, file, bytes, source: bytes.toString('utf8') };
});

const requests = sources.map(({ id, source }) =>
  JSON.stringify({ id, op: 'tikz.cst.parse', params: { source, revision: 1 } }));
const rust = spawnSync(cli, ['control'], {
  input: requests.join('\n') + '\n', encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60_000,
});
if (rust.error) throw rust.error;
assert.equal(rust.status, 0, rust.stderr);
const native = new Map(
  rust.stdout.trim().split(/\r?\n/).map((line) => {
    const response = JSON.parse(line) as Response<NativeDoc>;
    assert.ok(response.ok, response.error);
    return [response.id, response.result];
  })
);
assert.equal(native.size, 142);

function walk<T>(nodes: readonly T[], children: (node: T) => readonly T[]): T[] {
  return nodes.flatMap((node) => [node, ...walk(children(node), children)]);
}

function validateTsSpans(nodes: readonly TikzStatement[], source: string, start: number, end: number): void {
  let prev = start;
  for (const n of nodes) {
    assert.ok(n.span.start >= prev && n.span.end <= end && n.span.end > n.span.start, n.id);
    assert.ok(isSourceBoundary(source, n.span.start) && isSourceBoundary(source, n.span.end), n.id);
    validateTsSpans(n.children, source, n.span.start, n.span.end);
    prev = n.span.end;
  }
}

function nativeBody(node: NativeNode): NativeNode[] {
  return typeof node.kind === 'string' ? [] : Object.values(node.kind)[0]?.body ?? [];
}

function validateRustSpans(nodes: readonly NativeNode[], bytes: Buffer, start: number, end: number): void {
  let prev = start;
  const utf8Boundary = (offset: number) => offset === bytes.length || (bytes[offset] & 0xC0) !== 0x80;
  for (const n of nodes) {
    assert.ok(n.span.start >= prev && n.span.end <= end && n.span.end > n.span.start, n.raw_command);
    assert.ok(utf8Boundary(n.span.start) && utf8Boundary(n.span.end), n.raw_command);
    validateRustSpans(nativeBody(n), bytes, n.span.start, n.span.end);
    prev = n.span.end;
  }
}

const cases = sources.map(({ id, corpus, features, file, source, bytes, source_sha256 }) => {
  const ts = parseTikzCst(source, 1);
  assert.equal(ts.truncated, false, id);
  assert.equal(ts.revision, 1, id);
  assert.equal(ts.sourceLength, source.length, id);
  assert.equal(ts.pictures.length, 1, id);
  const picture = ts.pictures[0];
  assert.ok(picture.closed, id);
  validateTsSpans(picture.statements, source, picture.bodySpan.start, picture.bodySpan.end);
  const rs = native.get(id);
  assert.ok(rs, id);
  assert.equal(rs.source_sha256, source_sha256, id);
  assert.equal(rs.byte_len, bytes.length, id);
  assert.equal(rs.revision, 1, id);
  assert.equal(rs.pictures.length, 1, id);
  validateRustSpans(rs.pictures[0].statements, bytes, rs.pictures[0].span.start, rs.pictures[0].span.end);
  const statements = walk(picture.statements, (n) => n.children);
  const rsStatements = walk(rs.pictures[0].statements, nativeBody);
  const graphs = statements.filter((n) => n.kind === 'path')
    .map((n) => parsePathActionGraph(source.slice(n.span.start, n.span.end), n.span.start))
    .filter((g) => g !== null);
  const segments = graphs.flatMap((g) => g.segments);
  const pkg = scanAllScientificPackages(source);
  const math = extractPgfMathEnvFromSource(source);
  const style = buildStyleCascadeFromSource(source);
  const featuresSeen = new Set<string>();
  const record = (feature: string, found: boolean) => { if (found) featuresSeen.add(feature); };
  const pathOptions = [
    picture.optionsSpan && source.slice(picture.optionsSpan.start, picture.optionsSpan.end),
    ...graphs.map((g) => g.optionsRaw),
    ...segments.map((s) => s.optionsRaw),
    ...statements.map((s) => s.optionsSpan && source.slice(s.optionsSpan.start, s.optionsSpan.end)),
    ...Object.values(style.styles).map((entry) => entry.bodyRaw),
  ].filter((s): s is string => !!s);
  const keys = pathOptions.flatMap((options) => parsePgfKeysAst(options.replace(/^\[|\]$/g, '')));
  const directFills = statements.filter((s) => s.kind === 'package' && s.head === '\\tikzfillbetween');
  const fillStyles = directFills.map((stmt) => parseDirectFillBetweenStyle(source, stmt));
  const coords = segments.flatMap((seg) => [seg.coordRaw, seg.control1Raw, seg.control2Raw])
    .filter((coord): coord is string => !!coord);
  const plots = segments.filter((s) => s.kind === 'plot').map((s) => s.plotBodyRaw ?? '');
  const series = statements.filter((s) => s.kind === 'path' && /^\\addplot(?:3)?$/.test(s.head));
  record('node', statements.some((s) => s.kind === 'node' && s.head === '\\node')
    || segments.some((s) => s.inlineNodes.some((n) => n.kind === 'node')));
  record('math_definition', statements.some((s) => /^(?:\\def|\\newcommand)$/.test(s.head))
    || Object.keys(math.vars).length > 0 || Object.keys(math.functions ?? {}).length > 0);
  record('math_function_call', [...coords, ...plots, ...series.map((s) => source.slice(s.span.start, s.span.end))]
    .some((raw) => /(?:^|[^\\\w])[A-Za-z]+\s*\(/.test(raw)));
  record('scope_transform', keys.some(({ keyName }) => /^(shift|xshift|yshift|rotate|rotate around|scale|xscale|yscale|cm)$/.test(keyName))
    || coords.some((raw) => /\[\s*(?:shift|rotate|scale|xshift|yshift)\s*=/.test(raw)));
  record('foreach', statements.some((s) => s.kind === 'foreach'));
  record('bezier', segments.some((s) => s.kind === 'bezierControls' || s.kind === 'toCurve'));
  const hasPatternKey = (entry: { keyName: string }) => /^pattern(?:$|[ .])/.test(entry.keyName);
  record('patterns', keys.some(hasPatternKey) || fillStyles.some((entries) => entries.some(hasPatternKey)));
  record('named_path', keys.some(({ keyName }) => /^name path(?: global)?$/.test(keyName)));
  record('tikz_plot_formula', plots.some((raw) => /^\s*[{(]/.test(raw)));
  record('tikz_plot_coordinates', plots.some((raw) => /^\s*coordinates\b/.test(raw)));
  record('tikz_plot_file', plots.some((raw) => /^\s*file\b/.test(raw)));
  record('pgfplots_axis', pkg.pgfplotsAxes.some((axis) => axis.closed));
  record('pgfplots_series', series.length > 0);
  record('pgfplots_fillbetween', directFills.length > 0
    || series.some((s) => /\bfill\s+between\b/.test(source.slice(s.span.start, s.span.end))));
  record('calc_coordinates', coords.some((raw) => /\(\s*\$/.test(raw))
    || statements.some((s) => /^\s*\$.*\$\s*$/s.test(s.nodeAtRaw ?? '')));
  record('clip', graphs.some((g) => g.action === 'clip') || statements.some((s) => s.head === '\\clip'));
  record('decorations', keys.some(({ keyName }) => /^decorat/.test(keyName)));
  record('external_macro_usage', ts.preamble.some((p) => p.kind === 'input'));
  record('dimline', pkg.dimlines.length > 0);
  record('angle_pic', statements.some((s) => s.head === '\\pic' && /\bangle\s*=/.test(source.slice(s.span.start, s.span.end)))
    || segments.some((s) => s.inlineNodes.some((n) => n.kind === 'pic')));
  record('layer', statements.some((s) => s.kind === 'layer')
    || directFills.length > 0 && keys.some(({ keyName }) => keyName === 'on layer'));

  const macroCandidates = statements.filter((n) => /^(?:\\draw|\\fill)$/.test(n.head))
    .filter((n) => /\\myrect\s*;/.test(source.slice(n.span.start, n.span.end)));
  const nativeMacroCandidates = rsStatements.filter((n) => /^(?:\\draw|\\fill)$/.test(n.raw_command))
    .filter((n) => /\\myrect\s*;/.test(bytes.subarray(n.span.start, n.span.end).toString('utf8')));
  const spacedRelative = segments.filter((s) => /^\+\+?\s+\(/.test(s.coordRaw ?? ''));
  assert.equal(digest(readFileSync(file)), source_sha256, id);
  return {
    id, corpus, source_sha256, pictures: 1, hints: features,
    observed: [...featuresSeen].sort(), hintsNotObserved: features.filter((f) => !featuresSeen.has(f)),
    counts: { tsStatements: statements.length, rustStatements: rsStatements.length, pathGraphs: graphs.length,
      segments: segments.length, tsOpaque: ts.opaqueCount, rustOpaque: rs.opaque_count,
      tsRefused: ts.refusedCount, rustRefused: rs.refused_count },
    directFillBetween: directFills.map((stmt, i) => ({
      line: stmt.span.lineStart,
      options: stmt.optionsSpan && source.slice(stmt.optionsSpan.start, stmt.optionsSpan.end),
      styleArgument: stmt.bodySpan && source.slice(stmt.bodySpan.start, stmt.bodySpan.end),
      styleKeys: fillStyles[i],
    })),
    nativeFillStyleArguments: rsStatements
      .filter((stmt) => stmt.raw_command === '\\tikzfillbetween' && typeof stmt.kind !== 'string')
      .map((stmt) => (stmt.kind as Record<string, { body_span?: NativeSpan }>).PackageStatement?.body_span)
      .filter((span): span is NativeSpan => !!span)
      .map((span) => bytes.subarray(span.start, span.end).toString('utf8')),
    softClips: id === 'SV-007'
      ? parseScenePackageObjects(source).filter((obj) => obj.kind === 'pgfplots-fillbetween')
        .map((obj) => ({ ofA: obj.props?.ofA, ofB: obj.props?.ofB, softClip: obj.props?.softClip }))
      : [],
    opaqueArrowInvocations: id === 'SV-035' || id === 'SV-038' ? {
      ts: statements.filter((stmt) => stmt.head === '\\myarrow' && stmt.decidability === 'class-b').length,
      rust: rsStatements.filter((stmt) => stmt.raw_command === '\\myarrow' && stmt.decidability === 'ClassB').length,
    } : undefined,
    macroPaths: macroCandidates.map((n) => ({ line: n.span.lineStart, kind: n.kind, decidability: n.decidability })),
    nativeMacroPaths: nativeMacroCandidates.map((n) => ({ line: n.span.line_start, kind: Object.keys(n.kind)[0], decidability: n.decidability })),
    spacedRelative: spacedRelative.map((s) => ({
      kind: s.kind, raw: s.coordRaw, resolved: resolveTikzCoord(s.coordRaw!, { env: { vars: {} } }).ok,
    })),
  };
});
const hintCounts = Object.fromEntries([...new Set(cases.flatMap((c) => c.hints))].sort().map((feature) => [
  feature, {
    hinted: cases.filter((c) => c.hints.includes(feature)).length,
    observedAmongHinted: cases.filter((c) => c.hints.includes(feature) && c.observed.includes(feature)).length,
  },
]));
const rowsById = new Map(cases.map((row) => [row.id, row]));
const sourceById = new Map(sources.map((row) => [row.id, row.source]));
const reviewedHints = SCI142_HINT_REVIEW.flatMap(({ hint, finding, reason, fixtures }) =>
  Object.entries(fixtures).map(([id, lines]) => {
    const row = rowsById.get(id);
    assert.ok(row, id);
    assert.ok(row.hints.includes(hint), `${id}/${hint}: reviewed hint missing from the manifest`);
    const sourceLines = sourceById.get(id)!.split(/\r?\n/);
    const evidence = lines.map((line) => {
      assert.ok(sourceLines[line - 1]?.trim(), `${id}:${line}`);
      return { line, text: sourceLines[line - 1].trim().slice(0, 180) };
    });
    return { id, hint, finding, reason, evidence, observed: row.observed.includes(hint) };
  }));
const key = (id: string, hint: string) => `${id}/${hint}`;
const knownUnmatched = new Set(reviewedHints.filter((row) => row.finding !== 'parser-fix')
  .map((row) => key(row.id, row.hint)));
const currentUnmatched = cases.flatMap((row) => row.hintsNotObserved.map((hint) => key(row.id, hint))).sort();
const unreviewedMismatches = currentUnmatched.filter((value) => !knownUnmatched.has(value));
const summary = {
  fixtures: cases.length, AK: cases.filter((c) => c.corpus === 'AK').length,
  Sarov: cases.filter((c) => c.corpus === 'SR').length, manifestSource: manifest.source_git_sha,
  boundChecks: 'Passed UTF-8/UTF-16 spans, revision and source SHA checks per fixture',
  hintCounts, casesWithUnmatchedHints: cases.filter((c) => c.hintsNotObserved.length > 0).length,
  classAPureMacroPathsTs: cases.flatMap((c) => c.macroPaths).filter((n) => n.decidability === 'class-a').length,
  classAPureMacroPathsRust: cases.flatMap((c) => c.nativeMacroPaths).filter((n) => n.decidability === 'ClassA').length,
  spacedRelativeEndpoints: cases.flatMap((c) => c.spacedRelative).length,
  directFillBetweenCommands: cases.flatMap((c) => c.directFillBetween).length,
  casesWithExplicitBoundaries: cases.filter((c) => c.counts.tsOpaque + c.counts.rustOpaque
    + c.counts.tsRefused + c.counts.rustRefused > 0).length,
  review: {
    figures: new Set(reviewedHints.map((row) => row.id)).size,
    hints: reviewedHints.length,
    findings: Object.fromEntries([...new Set(reviewedHints.map((row) => row.finding))].sort()
      .map((finding) => [finding, reviewedHints.filter((row) => row.finding === finding).length])),
    unreviewedMismatches,
  },
};
writeFileSync(output, JSON.stringify({ ...summary, cases, reviewedHints }, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(summary, null, 2));


// An explicit observation-only run is useful against a pre-fix baseline.
if (mode !== '--observe') {
  for (const id of ['SV-035', 'SV-038']) {
    const row = cases.find((fixture) => fixture.id === id);
    assert.ok(row, id);
    assert.equal(row.macroPaths.length, 2, id);
    assert.ok(row.macroPaths.every((node) => node.kind === 'opaque' && node.decidability === 'class-b'), id);
    assert.equal(row.nativeMacroPaths.length, 2, id);
    assert.ok(row.nativeMacroPaths.every((node) =>
      node.kind === 'OpaqueSpanNode' && node.decidability === 'ClassB'), id);
  }
  const relative = cases.find((fixture) => fixture.id === 'SV-012');
  assert.ok(relative?.spacedRelative.some((endpoint) =>
    endpoint.kind === 'lineTo' && endpoint.raw === '++ (0,7)' && endpoint.resolved), 'SV-012');
  const fill = cases.find((fixture) => fixture.id === 'SV-006');
  assert.equal(fill?.directFillBetween.length, 2, 'SV-006');
  assert.ok(fill?.directFillBetween.every((command) =>
    command.options?.includes('on layer=ft')
    && command.styleArgument === '{pattern=north east lines}'
    && command.styleKeys.some((entry) => entry.keyName === 'pattern' && entry.valueRaw === 'north east lines')), 'SV-006');
  assert.deepEqual(fill.nativeFillStyleArguments, fill.directFillBetween.map((cmd) => cmd.styleArgument));
  assert.deepEqual(rowsById.get('SV-007')?.softClips, [{ ofA: 'S', ofB: 'G', softClip: 'domain=90:7*90' }]);
  for (const id of ['SV-035', 'SV-038']) {
    assert.deepEqual(rowsById.get(id)?.opaqueArrowInvocations, { ts: 2, rust: 2 }, id);
  }
  assert.equal(new Set(reviewedHints.map((row) => key(row.id, row.hint))).size, 28);
  assert.deepEqual(currentUnmatched, [...knownUnmatched].sort(), 'reviewed manifest mismatches changed');
}
