/**
 * Wave TS-3: Sub-2ms reactive `SceneDependencyDag` with Kahn topological ordering,
 * cycle detection, incremental recomputation during interactive drag, and
 * 4-mode `EditabilityMode` classification.
 */

import { resolveTikzCoord } from './coordAndCalcSolver';
import {
  computeLineStarts,
  findMatchingBrace,
  isAsciiDigit,
  isAsciiLetter,
  makeCharSpan,
  skipLineComment,
  skipWsAndComments,
  trySkipVerb,
  trySkipVerbatimEnv,
} from './lexer';
import type { CharSpan, EditabilityMode, TikzStatement } from './model';
import { parseTikzCst } from './parser';
import {
  evalPgfMath,
  extractPgfMathEnvFromSource,
  normalizePgfVarName,
} from './pgfMathEvaluator';
import type { PgfMathEnv } from './pgfMathEvaluator';
import { inspectAndEvalTikzMath } from './tikzMathInterpreter';

export type DagNodeKind =
  | 'param'
  | 'derived-var'
  | 'coordinate'
  | 'statement'
  | 'foreach-template';

export interface DagNode {
  id: string;
  label: string;
  kind: DagNodeKind;
  exprRaw?: string;
  value?: number;
  point?: { x: number; y: number };
  statementId?: string;
  span?: CharSpan;
  dependsOn: string[];
  dependents: string[];
  editability: EditabilityMode;
  isCycleMember?: boolean;
}

export interface SceneDependencyDag {
  nodes: Record<string, DagNode>;
  /** Topological order (dependencies before dependents) for acyclic nodes. */
  nodeOrder: string[];
  /** Detected cycle node-ID groups (empty when DAG is strictly acyclic). */
  cycles: string[][];
  hasCycle: boolean;
  env: PgfMathEnv;
  /** Precomputed topological rank for O(k log k) incremental drag recompute. */
  topoRanks: Record<string, number>;
  /** Node IDs declared as integer / truncated (`\pgfmathtruncatemacro` or `\tikzmath` `int`). */
  truncateIds?: Record<string, boolean>;
}

export interface DagRecomputeResult {
  values: Record<string, number>;
  points: Record<string, { x: number; y: number }>;
  /** Changed node + reachable dependents in strict topological order. */
  affectedIds: string[];
  elapsedMs: number;
  cycleSkippedIds: string[];
}

export interface EditabilityClassifierInput {
  hasFormula?: boolean;
  hasParamRef?: boolean;
  isRelative?: boolean;
  isDerivedZeroDof?: boolean;
}

/**
 * Classifies a scene parameter/coordinate into one of the 4 canonical `EditabilityMode`s.
 */
export function classifyEditabilityMode(input: EditabilityClassifierInput): EditabilityMode {
  if (input.isDerivedZeroDof) return 'derived-zero-dof';
  if (input.isRelative) return 'relational-offset';
  if (input.hasParamRef || input.hasFormula) return 'parametric-var';
  return 'free-literal';
}

function isIdentPart(code: number): boolean {
  return (
    isAsciiLetter(code) ||
    isAsciiDigit(code) ||
    code === 95 /* '_' */ ||
    code === 64 /* '@' */
  );
}

function extractMacroRefs(expr: string): string[] {
  const refs: string[] = [];
  const seen = new Set<string>();
  const len = expr.length;
  let i = 0;
  while (i < len) {
    if (expr.charCodeAt(i) === 92 /* '\\' */) {
      let j = i + 1;
      while (j < len && isIdentPart(expr.charCodeAt(j))) j++;
      if (j > i + 1) {
        const name = expr.slice(i + 1, j);
        if (!seen.has(name)) {
          seen.add(name);
          refs.push(name);
        }
      }
      i = j;
    } else {
      i++;
    }
  }
  return refs;
}

function extractParenNodeRefs(expr: string, knownCoordIds: Set<string>): string[] {
  const refs: string[] = [];
  const seen = new Set<string>();
  const addIfKnown = (name: string): void => {
    const id = `coord:${name}`;
    if (knownCoordIds.has(id) && !seen.has(id)) {
      seen.add(id);
      refs.push(id);
    }
  };
  const re = /\(\s*([A-Za-z][A-Za-z0-9_-]*)(?:\.[^)]+)?\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(expr)) !== null) {
    addIfKnown(m[1]);
  }
  const perpRe = /\(\s*([A-Za-z][A-Za-z0-9_-]*)(?:\.[^|\-)]+)?\s*(?:\|-|-\|)\s*([A-Za-z][A-Za-z0-9_-]*)(?:\.[^)]+)?\s*\)/g;
  while ((m = perpRe.exec(expr)) !== null) {
    addIfKnown(m[1]);
    addIfKnown(m[2]);
  }
  return refs;
}

interface RawMacroDecl {
  name: string;
  exprRaw: string;
  span: CharSpan;
  truncate: boolean;
}

function scanMacroDeclarations(source: string): RawMacroDecl[] {
  const decls: RawMacroDecl[] = [];
  const lineStarts = computeLineStarts(source);
  const len = source.length;
  let pos = 0;

  while (pos < len) {
    const verbSkip = trySkipVerbatimEnv(source, pos, len);
    if (verbSkip !== null) {
      pos = Math.max(pos + 1, verbSkip.end);
      continue;
    }
    const ch = source.charCodeAt(pos);
    if (ch === 37 /* '%' */) {
      pos = skipLineComment(source, pos, len);
      continue;
    }
    if (ch !== 92 /* '\\' */) {
      pos++;
      continue;
    }
    const inlineVerb = trySkipVerb(source, pos, len);
    if (inlineVerb !== -1) {
      pos = inlineVerb;
      continue;
    }
    const cwStart = pos;
    pos++;
    while (pos < len && isAsciiLetter(source.charCodeAt(pos))) pos++;
    if (pos === cwStart + 1) {
      if (pos < len && !isAsciiLetter(source.charCodeAt(pos))) pos++;
      continue;
    }
    const cmd = source.slice(cwStart, pos);

    if (cmd === '\\pgfmathsetmacro' || cmd === '\\pgfmathtruncatemacro' || cmd === '\\def') {
      let p = skipWsAndComments(source, pos, len);
      let name = '';
      if (p < len && source.charCodeAt(p) === 123 /* '{' */) {
        const close = findMatchingBrace(source, p, len);
        if (close === -1) continue;
        name = normalizePgfVarName(source.slice(p + 1, close - 1));
        p = close;
      } else if (p < len && source.charCodeAt(p) === 92 /* '\\' */) {
        const start = p + 1;
        p++;
        while (p < len && isIdentPart(source.charCodeAt(p))) p++;
        name = source.slice(start, p);
      } else {
        continue;
      }
      if (!name) continue;
      p = skipWsAndComments(source, p, len);
      if (p >= len || source.charCodeAt(p) !== 123 /* '{' */) {
        // Skip parameterized `\def\foo#1{...}`
        continue;
      }
      const bodyClose = findMatchingBrace(source, p, len);
      if (bodyClose === -1) continue;
      const exprRaw = source.slice(p + 1, bodyClose - 1).trim();
      decls.push({
        name,
        exprRaw,
        span: makeCharSpan(lineStarts, cwStart, bodyClose),
        truncate: cmd === '\\pgfmathtruncatemacro',
      });
      pos = bodyClose;
      continue;
    }
  }
  return decls;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function detectCycleGroups(nodes: Record<string, DagNode>, cyclicIds: string[]): string[][] {
  if (cyclicIds.length === 0) return [];
  const cyclicSet = new Set(cyclicIds);
  const visited = new Set<string>();
  const groups: string[][] = [];

  for (let i = 0; i < cyclicIds.length; i++) {
    const start = cyclicIds[i];
    if (visited.has(start)) continue;
    const comp: string[] = [];
    const stack = [start];
    visited.add(start);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      comp.push(cur);
      const node = nodes[cur];
      if (!node) continue;
      for (const nxt of node.dependsOn) {
        if (cyclicSet.has(nxt) && !visited.has(nxt)) {
          visited.add(nxt);
          stack.push(nxt);
        }
      }
      for (const nxt of node.dependents) {
        if (cyclicSet.has(nxt) && !visited.has(nxt)) {
          visited.add(nxt);
          stack.push(nxt);
        }
      }
    }
    groups.push(comp);
  }
  return groups;
}

function computeTopologicalOrder(nodes: Record<string, DagNode>): {
  order: string[];
  cyclicIds: string[];
  ranks: Record<string, number>;
} {
  const allIds = Object.keys(nodes);
  const inDegree: Record<string, number> = {};
  const queue: string[] = [];

  for (let i = 0; i < allIds.length; i++) {
    const id = allIds[i];
    const deg = nodes[id].dependsOn.length;
    inDegree[id] = deg;
    if (deg === 0) queue.push(id);
  }

  const order: string[] = [];
  const ranks: Record<string, number> = {};
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++];
    ranks[cur] = order.length;
    order.push(cur);
    const deps = nodes[cur].dependents;
    for (let i = 0; i < deps.length; i++) {
      const nxt = deps[i];
      const nextDeg = inDegree[nxt] - 1;
      inDegree[nxt] = nextDeg;
      if (nextDeg === 0) queue.push(nxt);
    }
  }

  const cyclicIds: string[] = [];
  if (order.length < allIds.length) {
    const placed = new Set(order);
    for (let i = 0; i < allIds.length; i++) {
      const id = allIds[i];
      if (!placed.has(id)) {
        cyclicIds.push(id);
        nodes[id].isCycleMember = true;
      }
    }
  }

  return { order, cyclicIds, ranks };
}

function isSimpleLiteralExpr(expr: string): boolean {
  return /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:cm|mm|pt|bp|in)?$/.test(expr.trim());
}

/**
 * Builds the `SceneDependencyDag` from raw TikZ/TeX source:
 * - `\pgfmathsetmacro`, `\pgfmathtruncatemacro`, `\def\var{num}`
 * - `\tikzmath{...}` assignments
 * - named `\coordinate` / `\node` statements
 * - `\foreach` templates (`derived-zero-dof`)
 */
export function buildSceneDependencyDag(source: string): SceneDependencyDag {
  const nodes: Record<string, DagNode> = {};
  const varNameToId: Record<string, string> = {};
  const truncateFlags: Record<string, boolean> = {};
  const baseEnv = extractPgfMathEnvFromSource(source);

  const registerNode = (node: DagNode): void => {
    nodes[node.id] = node;
  };

  // 1. Macros from preamble/body preserving raw expressions for true DAG edges.
  const macroDecls = scanMacroDeclarations(source);
  for (let i = 0; i < macroDecls.length; i++) {
    const d = macroDecls[i];
    const id = `var:${d.name}`;
    const isLit = isSimpleLiteralExpr(d.exprRaw);
    const hasRef = extractMacroRefs(d.exprRaw).length > 0;
    varNameToId[d.name] = id;
    truncateFlags[id] = d.truncate;
    registerNode({
      id,
      label: `\\${d.name}`,
      kind: isLit ? 'param' : 'derived-var',
      exprRaw: d.exprRaw,
      dependsOn: [],
      dependents: [],
      span: d.span,
      editability: classifyEditabilityMode({
        hasFormula: !isLit,
        hasParamRef: hasRef,
      }),
    });
  }

  // 2. CST walk for `\tikzmath`, named `\coordinate`/`\node`, and `\foreach` templates.
  const doc = parseTikzCst(source);
  const coordIds = new Set<string>();

  const walkStmts = (stmts: readonly TikzStatement[]): void => {
    for (let i = 0; i < stmts.length; i++) {
      const st = stmts[i];
      if (st.kind === 'tikzmath') {
        const block = source.slice(st.span.start, st.span.end);
        const evalRes = inspectAndEvalTikzMath(block, st.span.start, baseEnv);
        // Merge declared functions into baseEnv
        if (evalRes.env.functions) {
          baseEnv.functions = { ...(baseEnv.functions ?? {}), ...evalRes.env.functions };
        }
        for (let j = 0; j < evalRes.assignments.length; j++) {
          const a = evalRes.assignments[j];
          if (a.inControlFlow) continue;
          const id = a.kind === 'coordinate' ? `coord:${a.name}` : `var:${a.name}`;
          if (a.kind === 'coordinate') {
            coordIds.add(id);
          } else {
            varNameToId[a.name] = id;
            truncateFlags[id] = a.kind === 'int';
          }
          const isLit = isSimpleLiteralExpr(a.exprRaw);
          const hasRef = extractMacroRefs(a.exprRaw).length > 0;
          registerNode({
            id,
            label: `\\${a.name}`,
            kind: a.kind === 'coordinate' ? 'coordinate' : isLit ? 'param' : 'derived-var',
            exprRaw: a.exprRaw,
            value: a.value,
            point: a.coordValue,
            statementId: st.id,
            span: a.exprSpan,
            dependsOn: [],
            dependents: [],
            editability: classifyEditabilityMode({
              hasFormula: !isLit,
              hasParamRef: hasRef,
              isDerivedZeroDof: a.exprRaw.includes('!'),
            }),
          });
        }
      } else if (st.kind === 'foreach') {
        registerNode({
          id: `foreach:${st.id}`,
          label: '\\foreach',
          kind: 'foreach-template',
          exprRaw: source.slice(st.span.start, st.span.end),
          statementId: st.id,
          span: st.span,
          dependsOn: [],
          dependents: [],
          editability: classifyEditabilityMode({ isDerivedZeroDof: true }),
        });
      } else if (st.kind === 'node' && st.nodeName) {
        const id = `coord:${st.nodeName}`;
        coordIds.add(id);
        const atRaw = st.nodeAtRaw ? `(${st.nodeAtRaw})` : undefined;
        const isRel = Boolean(atRaw && (atRaw.startsWith('+') || atRaw.includes('[turn]')));
        const isZeroDof = Boolean(
          atRaw &&
            (atRaw.includes('|-') ||
              atRaw.includes('-|') ||
              atRaw.includes('barycentric cs:') ||
              atRaw.includes('tangent cs:') ||
              atRaw.includes('intersection cs:') ||
              atRaw.includes('perpendicular cs:') ||
              atRaw.includes('!'))
        );
        const hasRef = Boolean(atRaw && extractMacroRefs(atRaw).length > 0);
        registerNode({
          id,
          label: st.nodeName,
          kind: 'coordinate',
          exprRaw: atRaw,
          statementId: st.id,
          span: st.span,
          dependsOn: [],
          dependents: [],
          editability: classifyEditabilityMode({
            isDerivedZeroDof: isZeroDof,
            isRelative: isRel,
            hasParamRef: hasRef,
          }),
        });
      }

      if (st.children.length > 0) {
        walkStmts(st.children);
      }
    }
  };

  for (let i = 0; i < doc.pictures.length; i++) {
    walkStmts(doc.pictures[i].statements);
  }

  // 3. Wire dependency edges (`dependsOn` and `dependents`).
  const allNodes = Object.values(nodes);
  for (let i = 0; i < allNodes.length; i++) {
    const node = allNodes[i];
    if (!node.exprRaw) continue;
    const edgeSet = new Set<string>();

    const macroRefs = extractMacroRefs(node.exprRaw);
    for (let j = 0; j < macroRefs.length; j++) {
      const targetId = varNameToId[macroRefs[j]];
      if (targetId && nodes[targetId]) {
        edgeSet.add(targetId);
      }
    }

    if (node.kind === 'coordinate' || node.kind === 'foreach-template') {
      const coordRefs = extractParenNodeRefs(node.exprRaw, coordIds);
      for (let j = 0; j < coordRefs.length; j++) {
        if (coordRefs[j] !== node.id) {
          edgeSet.add(coordRefs[j]);
        }
      }
    }

    for (const depId of edgeSet) {
      node.dependsOn.push(depId);
      nodes[depId].dependents.push(node.id);
    }
  }

  // 4. Topological order + cycle detection.
  const { order, cyclicIds, ranks } = computeTopologicalOrder(nodes);
  const cycles = detectCycleGroups(nodes, cyclicIds);

  // 5. Initial evaluation in topological order.
  const evalVars: Record<string, string | number> = { ...baseEnv.vars };
  const evalEnv: PgfMathEnv = {
    vars: evalVars,
    arrays: baseEnv.arrays,
    functions: baseEnv.functions,
  };
  const nodeMap: Record<string, { x: number; y: number }> = {};

  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    const node = nodes[id];
    if (node.kind === 'param' || node.kind === 'derived-var') {
      if (node.exprRaw !== undefined) {
        const res = evalPgfMath(node.exprRaw, evalEnv);
        if (res.ok) {
          const v = truncateFlags[id] ? Math.trunc(res.value) : res.value;
          node.value = v;
          evalVars[id.slice(4)] = v;
        }
      }
    } else if (node.kind === 'coordinate' && node.exprRaw) {
      const resolved = resolveTikzCoord(node.exprRaw, {
        env: evalEnv,
        nodes: nodeMap,
      });
      if (resolved.ok) {
        node.point = { x: resolved.x, y: resolved.y };
        nodeMap[node.label] = node.point;
      }
    }
  }

  return {
    nodes,
    nodeOrder: order,
    cycles,
    hasCycle: cycles.length > 0,
    env: evalEnv,
    topoRanks: ranks,
    truncateIds: truncateFlags,
  };
}

/**
 * Incrementally recomputes `changedNodeId` and its reachable acyclic dependents
 * in strict topological order without mutating `dag`.
 */
export function recomputeFromNode(
  dag: SceneDependencyDag,
  changedNodeId: string,
  overrideValue: number
): DagRecomputeResult {
  const t0 = nowMs();

  const values: Record<string, number> = {};
  const points: Record<string, { x: number; y: number }> = {};
  const liveVars: Record<string, string | number> = { ...dag.env.vars };

  for (let i = 0; i < dag.nodeOrder.length; i++) {
    const id = dag.nodeOrder[i];
    const n = dag.nodes[id];
    if (n.value !== undefined) {
      values[id] = n.value;
      if (id.startsWith('var:')) {
        liveVars[id.slice(4)] = n.value;
      }
    }
    if (n.point) {
      points[id] = { x: n.point.x, y: n.point.y };
    }
  }

  const startNode = dag.nodes[changedNodeId];
  if (!startNode) {
    return {
      values,
      points,
      affectedIds: [],
      elapsedMs: nowMs() - t0,
      cycleSkippedIds: [],
    };
  }

  // BFS over dependents to collect only the reachable subgraph.
  const reachable = new Set<string>();
  const cycleSkippedIds: string[] = [];
  const bfs: string[] = [changedNodeId];
  let head = 0;

  while (head < bfs.length) {
    const cur = bfs[head++];
    if (reachable.has(cur)) continue;
    const node = dag.nodes[cur];
    if (!node) continue;
    if (node.isCycleMember) {
      cycleSkippedIds.push(cur);
      continue;
    }
    reachable.add(cur);
    const deps = node.dependents;
    for (let i = 0; i < deps.length; i++) {
      const nxt = deps[i];
      if (!reachable.has(nxt)) bfs.push(nxt);
    }
  }

  // Order reachable nodes by precomputed topological rank.
  const affectedIds = Array.from(reachable);
  affectedIds.sort((a, b) => (dag.topoRanks[a] ?? 0) - (dag.topoRanks[b] ?? 0));

  const liveEnv: PgfMathEnv = {
    vars: liveVars,
    arrays: dag.env.arrays,
    functions: dag.env.functions,
  };

  // Lazy coordinate map built only when a coordinate node actually needs recomputation.
  let coordLookup: Record<string, { x: number; y: number }> | null = null;

  for (let i = 0; i < affectedIds.length; i++) {
    const id = affectedIds[i];
    const node = dag.nodes[id];

    if (id === changedNodeId) {
      values[id] = overrideValue;
      if (id.startsWith('var:')) {
        liveVars[id.slice(4)] = overrideValue;
      }
      continue;
    }

    if (node.kind === 'param' || node.kind === 'derived-var') {
      if (node.exprRaw !== undefined) {
        const res = evalPgfMath(node.exprRaw, liveEnv);
        if (res.ok) {
          const val = dag.truncateIds?.[id] ? Math.trunc(res.value) : res.value;
          values[id] = val;
          if (id.startsWith('var:')) {
            liveVars[id.slice(4)] = val;
          }
        }
      }
    } else if (node.kind === 'coordinate' && node.exprRaw) {
      if (!coordLookup) {
        coordLookup = {};
        for (const [cid, pt] of Object.entries(points)) {
          const cn = dag.nodes[cid];
          if (cn) coordLookup[cn.label] = pt;
        }
      }
      const resolved = resolveTikzCoord(node.exprRaw, {
        env: liveEnv,
        nodes: coordLookup,
      });
      if (resolved.ok) {
        const pt = { x: resolved.x, y: resolved.y };
        points[id] = pt;
        coordLookup[node.label] = pt;
      }
    }
  }

  return {
    values,
    points,
    affectedIds,
    elapsedMs: nowMs() - t0,
    cycleSkippedIds,
  };
}
