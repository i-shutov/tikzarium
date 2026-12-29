import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import {
  applyAffinePoint,
  applyMultiSpanCheckedPatch,
  buildPathSvgD,
  computeScopeCtmStack,
  extractPgfLayersAndClips,
  inspectForeachStatement,
  parsePathActionGraph,
  parseTikzCst,
  planPatchPathSegmentCoord,
  resolveTikzCoord,
} from './tikz-cst';
import type { CoordEvalContext, MultiSpanPatchResult, TikzStatement } from './tikz-cst';
import { planPatchPgfplotsAxis, scanPgfplotsAxes } from './tikz-cst/scientificPackageAdapters';

const fixtureDir = new URL('../../../../fixtures/tikz-semantics/', import.meta.url);

function readFixture(name: string): string {
  return readFileSync(new URL(name + '.tex', fixtureDir), 'utf8');
}

function statementText(source: string, stmt: TikzStatement): string {
  return source.slice(stmt.span.start, stmt.span.end);
}

function pathGraph(source: string, stmt: TikzStatement) {
  const graph = parsePathActionGraph(statementText(source, stmt), stmt.span.start);
  assert.ok(graph);
  return graph;
}

function assertExactUndo(source: string, patch: MultiSpanPatchResult): void {
  assert.ok(patch.ok, patch.errorRu);
  const undo = applyMultiSpanCheckedPatch(patch.nextSource, patch.inverseItems, patch.afterDigest);
  assert.ok(undo.ok, undo.errorRu);
  assert.equal(undo.nextSource, source);
}

function assertPoint(point: { x: number; y: number }, x: number, y: number): void {
  assert.ok(Math.abs(point.x - x) < 1e-9, 'x: ' + point.x + ' instead of ' + x);
  assert.ok(Math.abs(point.y - y) < 1e-9, 'y: ' + point.y + ' instead of ' + y);
}

function sketch(source: string, stmt: TikzStatement, ctx: CoordEvalContext = { env: { vars: {} } }) {
  return buildPathSvgD(pathGraph(source, stmt), ctx, (x, y) => ({ x, y }));
}

test('relative Bézier controls match their absolute references, including one repeated control', () => {
  const source = readFixture('relative-bezier');
  const [reference, relative, singleReference, singleRelative] = parseTikzCst(source).pictures[0]
    .statements.filter((stmt) => stmt.kind === 'path');
  assert.equal(sketch(source, reference), 'M 1 1 L 3 1 C 3 2 5 2 4 3 L 4 4');
  assert.equal(sketch(source, relative), sketch(source, reference));
  assert.equal(sketch(source, singleReference), 'M 1 0 C 2 -1 2 -1 4 0');
  assert.equal(sketch(source, singleRelative), sketch(source, singleReference));

  const curve = pathGraph(source, relative).segments[2];
  assert.ok(curve.control2Span);
  assert.equal(source.slice(curve.control2Span.start, curve.control2Span.end), '+(1,-1)');
  const patch = planPatchPathSegmentCoord(source, relative.id, 2, '++(3,3)', computeSourceDigest(source));
  assert.equal(patch.nextSource, source.replace('++(3,2)', '++(3,3)'));
  assertExactUndo(source, patch);
  assert.equal(planPatchPathSegmentCoord(source, relative.id, 2, '+(3,3)').ok, false);
});

test('weighted center feeds an orthogonal calc projection on an oblique line', () => {
  const source = readFixture('weighted-projection');
  const statements = parseTikzCst(source).pictures[0].statements;
  const nodes: NonNullable<CoordEvalContext['nodes']> = {};
  const ctx: CoordEvalContext = { env: { vars: {} }, nodes };
  for (const name of ['A', 'B', 'C', 'G']) {
    const stmt = statements.find((item) => item.nodeName === name);
    assert.ok(stmt?.nodeAtRaw, name);
    const point = resolveTikzCoord('(' + stmt.nodeAtRaw + ')', ctx);
    assert.ok(point.ok, stmt.nodeAtRaw);
    nodes[name] = { x: point.x, y: point.y };
  }
  assertPoint(nodes.G, 2, 2);
  const projection = statements.find((stmt) => statementText(source, stmt).includes('!(G)!'));
  assert.ok(projection);
  const coord = pathGraph(source, projection).segments[1].coordRaw;
  assert.ok(coord);
  const foot = resolveTikzCoord(coord, ctx);
  assert.ok(foot.ok);
  assertPoint(foot, 2.4, 1.2);
  const { G, ...withoutG } = nodes;
  assert.equal(resolveTikzCoord(coord, { ...ctx, nodes: withoutG }).ok, false);
});

test('a rotated clip belongs to the inner scope and the sibling draw keeps its own coordinates', () => {
  const source = readFixture('rotated-scope-clip');
  const [outer, sibling] = parseTikzCst(source).pictures[0].statements;
  const [inner, outline] = outer.children;
  const [clip, , label] = inner.children;
  const transforms = computeScopeCtmStack(source);
  const { clipStatements } = extractPgfLayersAndClips(source);
  assert.equal(clipStatements.length, 1);
  assert.equal(clipStatements[0].scopeId, inner.id);
  assert.equal(clipStatements[0].rawCommand, statementText(source, clip));
  assertPoint(applyAffinePoint(transforms[clip.id].ctm, 2, 1), 3, 3);
  assertPoint(applyAffinePoint(transforms[sibling.id].ctm, 1, 0), 1, 0);
  assert.equal(transforms[label.id].transformShape, true);
  assert.equal(transforms[outline.id].transformShape, false);
});

test('foreach preview remembers the previous evaluated value and retains one read-only template', () => {
  const source = readFixture('foreach-remember-evaluated');
  const loop = parseTikzCst(source).pictures[0].statements.find((stmt) => stmt.kind === 'foreach');
  assert.ok(loop);
  const preview = inspectForeachStatement(statementText(source, loop), { vars: {} }, loop.span.start);
  assert.ok(preview.ok, preview.error);
  assert.equal(preview.truncated, false);
  assert.deepEqual(preview.entries.map((entry) => [
    entry.count, entry.vars['\\height'], entry.vars['\\lastheight'], entry.readOnly,
  ]), [[1, '1', '0', true], [2, '4', '1', true], [3, '9', '4', true]]);
  assert.ok(preview.entries[2].bodyPreview.includes('(3,4/4) -- (3,9/4)'));
  assert.ok(preview.templateSpan);
  assert.equal(preview.templateSpan.start, loop.span.start);
  assert.equal(preview.templateSpan.end, loop.span.end);
});

test('an inline named pic retains its span while its generated coordinate requires TeX expansion', () => {
  const source = readFixture('pic-local-coordinate');
  const [placement, lead] = parseTikzCst(source).pictures[0].statements
    .filter((stmt) => stmt.kind === 'path');
  const pic = pathGraph(source, placement).segments[1].inlineNodes?.[0];
  assert.ok(pic);
  assert.equal(pic.kind, 'pic');
  assert.equal(pic.name, 'sensor');
  assert.equal(pic.optionsRaw, '[rotate=90]');
  assert.equal(pic.contentRaw, 'port');
  assert.equal(source.slice(pic.startOffset, pic.endOffset), 'pic[rotate=90] (sensor) {port}');
  const pin = pathGraph(source, lead).segments[0].coordRaw;
  assert.equal(pin, '(sensor-pin)');
  assert.equal(resolveTikzCoord(pin, { env: { vars: {} } }).ok, false);
});

test('PGFPlots axis-label patch preserves the symbolic axis and asymmetric inline data exactly', () => {
  const source = readFixture('pgfplots-asymmetric-errors');
  const axes = scanPgfplotsAxes(source);
  assert.equal(axes.length, 1);
  assert.equal(axes[0].closed, true);
  assert.equal(axes[0].options['symbolic x coords'], 'Cold,Warm');
  assert.deepEqual(axes[0].dataFileRefs, []);
  const patch = planPatchPgfplotsAxis(source, 0, 'xlabel', '{Test condition}');
  assert.equal(patch.nextSource, source.replace('xlabel={Condition}', 'xlabel={Test condition}'));
  assertExactUndo(source, patch);
});
