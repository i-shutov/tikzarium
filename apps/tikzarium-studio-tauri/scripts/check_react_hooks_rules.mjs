#!/usr/bin/env node
/**
 * Zero-extra-dependency React Rules-of-Hooks AST checker powered by
 * `rolldown/parseAst` (deliberate zero-dep tradeoff: resolved transitively via
 * Vite 8 so `package-lock.json` stays untouched).
 *
 * Catches:
 *   1. Any hook call (`use[A-Z0-9]...`) after a top-level `return` statement
 *      inside a React component or custom hook (prevents React Error #300 crashes
 *      like `BpmnWorkbenchModal`'s `useMemo` after `if (!open) return null;`).
 *   2. Any hook call nested inside control-flow branches (`if`/`else`, loops,
 *      `switch`, `try`/`catch`, ternary `?:`, logical `&&`/`||`/`??`).
 *
 * Usage:
 *   node scripts/check_react_hooks_rules.mjs
 *   node scripts/check_react_hooks_rules.mjs --self-test
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseAst } from 'rolldown/parseAst';

const HOOK_NAME_RE = /^use[A-Z0-9]/;
const COMPONENT_NAME_RE = /^[A-Z][A-Za-z0-9_]*$/;

const FUNCTION_TYPES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
]);

function walkSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.test\.(ts|tsx)$/.test(entry.name) &&
      !/\.d\.ts$/.test(entry.name)
    ) {
      out.push(full);
    }
  }
  return out;
}

function offsetToLineCol(source, offset) {
  let line = 1;
  let lastNl = -1;
  const limit = Math.min(Math.max(0, offset ?? 0), source.length);
  for (let i = 0; i < limit; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      lastNl = i;
    }
  }
  return { line, col: limit - lastNl };
}

function getCalleeHookName(callNode) {
  const callee = callNode.callee;
  if (!callee) return null;
  if (callee.type === 'Identifier' && HOOK_NAME_RE.test(callee.name)) {
    return callee.name;
  }
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object?.type === 'Identifier' &&
    callee.object.name === 'React' &&
    callee.property?.type === 'Identifier' &&
    HOOK_NAME_RE.test(callee.property.name)
  ) {
    return `React.${callee.property.name}`;
  }
  return null;
}

function getFunctionName(node, parent) {
  if (node.id?.type === 'Identifier') return node.id.name;
  if (parent?.type === 'ExportDefaultDeclaration') return '<default>';
  if (parent?.type === 'VariableDeclarator' && parent.id?.type === 'Identifier') {
    return parent.id.name;
  }
  if (parent?.type === 'Property' && parent.key?.type === 'Identifier') {
    return parent.key.name;
  }
  return null;
}

function isWrappedComponentCall(parent) {
  if (!parent || parent.type !== 'CallExpression') return false;
  const c = parent.callee;
  if (c?.type === 'Identifier') {
    return c.name === 'memo' || c.name === 'forwardRef';
  }
  if (
    c?.type === 'MemberExpression' &&
    !c.computed &&
    c.object?.type === 'Identifier' &&
    c.object.name === 'React' &&
    c.property?.type === 'Identifier'
  ) {
    return c.property.name === 'memo' || c.property.name === 'forwardRef';
  }
  return false;
}

function unwrapParentExpression(node, parentMap) {
  let cur = node;
  let parent = parentMap.get(cur);
  while (
    parent &&
    (parent.type === 'TSAsExpression' ||
      parent.type === 'TSSatisfiesExpression' ||
      parent.type === 'ParenthesizedExpression')
  ) {
    cur = parent;
    parent = parentMap.get(cur);
  }
  if (parent && isWrappedComponentCall(parent)) {
    cur = parent;
    parent = parentMap.get(cur);
  }
  return parent ?? null;
}

function forEachChildNode(node, fn) {
  if (!node || typeof node !== 'object') return;
  for (const key of Object.keys(node)) {
    if (key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
    const val = node[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item === 'object' && typeof item.type === 'string') {
          fn(item);
        }
      }
    } else if (val && typeof val === 'object' && typeof val.type === 'string') {
      fn(val);
    }
  }
}

function containsDirectReturn(node) {
  let found = false;
  const walk = (n) => {
    if (!n || found || FUNCTION_TYPES.has(n.type)) return;
    if (n.type === 'ReturnStatement') {
      found = true;
      return;
    }
    forEachChildNode(n, walk);
  };
  walk(node);
  return found;
}

function checkFunctionBody(source, fnNode, fnName, filePath, violations) {
  const body = fnNode.body;
  if (!body) return;

  const addViolation = (node, hookName, reason) => {
    const { line, col } = offsetToLineCol(source, node.start);
    violations.push({ file: filePath, line, col, fnName, hookName, reason });
  };

  let seenReturn = false;

  const scanNode = (node, condReason) => {
    if (!node || FUNCTION_TYPES.has(node.type)) return;

    if (node.type === 'CallExpression') {
      const hookName = getCalleeHookName(node);
      if (hookName) {
        if (condReason) {
          addViolation(node, hookName, condReason);
        } else if (seenReturn) {
          addViolation(node, hookName, 'hook called after an earlier return statement');
        }
      }
      if (node.callee && !hookName) scanNode(node.callee, condReason);
      for (const arg of node.arguments ?? []) {
        scanNode(arg, condReason);
      }
      return;
    }

    if (node.type === 'IfStatement') {
      scanNode(node.test, condReason);
      scanNode(node.consequent, condReason ?? 'hook called conditionally inside if');
      if (node.alternate) {
        scanNode(node.alternate, condReason ?? 'hook called conditionally inside else');
      }
      return;
    }

    if (
      node.type === 'ForStatement' ||
      node.type === 'ForInStatement' ||
      node.type === 'ForOfStatement' ||
      node.type === 'WhileStatement' ||
      node.type === 'DoWhileStatement'
    ) {
      forEachChildNode(node, (child) =>
        scanNode(child, condReason ?? 'hook called inside a loop')
      );
      return;
    }

    if (node.type === 'SwitchStatement') {
      scanNode(node.discriminant, condReason);
      for (const c of node.cases ?? []) {
        scanNode(c, condReason ?? 'hook called inside a switch');
      }
      return;
    }

    if (node.type === 'TryStatement') {
      scanNode(node.block, condReason ?? 'hook called inside try/catch');
      if (node.handler) scanNode(node.handler, condReason ?? 'hook called inside try/catch');
      if (node.finalizer) scanNode(node.finalizer, condReason ?? 'hook called inside try/catch');
      return;
    }

    if (node.type === 'ConditionalExpression') {
      scanNode(node.test, condReason);
      scanNode(node.consequent, condReason ?? 'hook called inside ternary expression');
      scanNode(node.alternate, condReason ?? 'hook called inside ternary expression');
      return;
    }

    if (node.type === 'LogicalExpression') {
      scanNode(node.left, condReason);
      scanNode(node.right, condReason ?? 'hook called inside short-circuit expression');
      return;
    }

    forEachChildNode(node, (child) => scanNode(child, condReason));
  };

  if (body.type !== 'BlockStatement') {
    scanNode(body, null);
    return;
  }

  for (const stmt of body.body) {
    if (stmt.type === 'ReturnStatement') {
      if (stmt.argument) scanNode(stmt.argument, null);
      seenReturn = true;
      continue;
    }
    const stmtHasNestedReturn = containsDirectReturn(stmt);
    scanNode(stmt, null);
    if (stmtHasNestedReturn) {
      seenReturn = true;
    }
  }
}

function checkSourceText(code, filePath) {
  const lang = filePath.endsWith('.tsx') ? 'tsx' : 'ts';
  const ast = parseAst(code, { lang });
  const violations = [];
  const parentMap = new WeakMap();

  const visit = (node, parent) => {
    if (!node) return;
    if (parent) parentMap.set(node, parent);
    if (FUNCTION_TYPES.has(node.type)) {
      const effectiveParent = unwrapParentExpression(node, parentMap);
      const name = getFunctionName(node, effectiveParent);
      if (
        name &&
        (name === '<default>' ||
          COMPONENT_NAME_RE.test(name) ||
          HOOK_NAME_RE.test(name))
      ) {
        checkFunctionBody(code, node, name, filePath, violations);
      }
    }
    forEachChildNode(node, (child) => visit(child, node));
  };

  visit(ast, null);
  return violations;
}

function runSelfTest() {
  const badEarlyReturn = `
    export const BadModal = ({ open }: { open: boolean }) => {
      if (!open) return null;
      const x = useMemo(() => 1, []);
      return <div>{x}</div>;
    };
  `;
  const badConditional = `
    export function BadComp({ flag }: { flag: boolean }) {
      if (flag) {
        useEffect(() => {}, []);
      }
      return <div />;
    }
  `;
  const badConciseArrow = `
    export const BadArrow = ({ a }: { a: boolean }) => a ? useMemo(() => 1, []) : null;
  `;
  const badSwitchReturn = `
    export const BadSwitch = ({ k }: { k: string }) => {
      switch (k) { case 'a': return null; default: break; }
      const x = useMemo(() => 1, []);
      return <div>{x}</div>;
    };
  `;
  const badMemo = `
    export const BadMemo = React.memo(({ open }: { open: boolean }) => {
      if (!open) return null;
      const x = useMemo(() => 1, []);
      return <div>{x}</div>;
    });
  `;
  const goodComp = `
    export const GoodModal = ({ open }: { open: boolean }) => {
      const x = useMemo(() => 1, []);
      useEffect(() => {
        if (!open) return;
      }, [open]);
      if (!open) return null;
      return <div>{x}</div>;
    };
  `;
  const v1 = checkSourceText(badEarlyReturn, 'badEarly.tsx');
  const v2 = checkSourceText(badConditional, 'badCond.tsx');
  const v3 = checkSourceText(badConciseArrow, 'badArrow.tsx');
  const v4 = checkSourceText(badSwitchReturn, 'badSwitch.tsx');
  const v5 = checkSourceText(badMemo, 'badMemo.tsx');
  const vg = checkSourceText(goodComp, 'good.tsx');
  if (
    v1.length !== 1 ||
    v2.length !== 1 ||
    v3.length !== 1 ||
    v4.length !== 1 ||
    v5.length !== 1 ||
    vg.length !== 0
  ) {
    console.error('SELF_TEST_FAIL', { v1, v2, v3, v4, v5, vg });
    process.exit(1);
  }
  console.log('HOOKS_LINTER_SELFTEST=PASS');
}

if (process.argv.includes('--self-test')) {
  runSelfTest();
  process.exit(0);
}

const srcDir = path.resolve(process.cwd(), 'src');
if (!fs.existsSync(srcDir)) {
  console.error(`ERROR: src directory not found at ${srcDir}`);
  process.exit(2);
}

const files = walkSourceFiles(srcDir);
const allViolations = [];
for (const file of files) {
  const code = fs.readFileSync(file, 'utf8');
  allViolations.push(...checkSourceText(code, path.relative(process.cwd(), file)));
}

if (allViolations.length > 0) {
  for (const v of allViolations) {
    console.error(`${v.file}:${v.line}:${v.col}: [${v.fnName}] ${v.hookName} — ${v.reason}`);
  }
  console.error(`HOOKS_LINT_FAIL: ${allViolations.length} violation(s) in ${files.length} files`);
  process.exit(1);
}

console.log(`HOOKS_LINT_OK: 0 violations across ${files.length} source files`);
