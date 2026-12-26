import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OwnedPrimitive } from '../../domain/tikzEngine';
import type { CleanParsedPrimitive } from '../../domain/tikz-cst';
import type { RecognizedPackageObject } from '../../domain/packageCanvasSemantics';
import { CanvasSelectionQuickBar } from './CanvasSelectionQuickBar';
import type { CanvasSelectionQuickBarProps } from './CanvasSelectionQuickBar';

function makeBaseProps(
  overrides: Partial<CanvasSelectionQuickBarProps> = {}
): CanvasSelectionQuickBarProps {
  return {
    selectedPrimitive: null,
    selectedCount: 0,
    selectedCleanPrimitive: null,
    selectedPackageObject: null,
    onApplyPrimitivePatch: () => {},
    onDuplicatePrimitive: () => {},
    onDeletePrimitive: () => {},
    onDeleteSelectedPrimitives: () => {},
    ...overrides,
  };
}

function makeLegacyPrimitive(overrides: Partial<OwnedPrimitive> = {}): OwnedPrimitive {
  return {
    id: 7,
    tool: 'arrow',
    values: {
      start_x: '0cm',
      start_y: '0cm',
      end_x: '2cm',
      end_y: '1cm',
      stroke_color: 'blue!75!black',
      stroke_width: 'thick',
    },
    lineNumber: 12,
    lineStartOffset: 100,
    lineEndOffset: 160,
    commandPart: '\\draw (0cm,0cm) -- (2cm,1cm);',
    metadataPart: '',
    ...overrides,
  };
}

function makeCleanPrimitive(overrides: Partial<CleanParsedPrimitive> = {}): CleanParsedPrimitive {
  return {
    statementId: 'stmt-4',
    tool: 'line',
    values: {
      start_x: '0cm',
      start_y: '0cm',
      end_x: '3cm',
      end_y: '2cm',
      stroke_color: 'teal!80!black',
      stroke_width: 'semithick',
    },
    startOffset: 40,
    endOffset: 90,
    lineNumber: 8,
    isLegacyN1: false,
    rawOptions: '[teal!80!black, semithick]',
    hasInlineNode: false,
    ...overrides,
  };
}

function makePackageObject(
  overrides: Partial<RecognizedPackageObject> = {}
): RecognizedPackageObject {
  return {
    objectId: 'pkg-1',
    kind: 'circuit-bipole',
    packageOwner: 'circuitikz',
    roadmapStage: 'ST-ENG',
    startLine: 19,
    endLine: 19,
    rawSnippet: '\\draw (0,0) to[R, l=$R_1$] (2,0);',
    x1Cm: 0,
    y1Cm: 0,
    x2Cm: 2,
    y2Cm: 0,
    circuitKind: 'R',
    labelLatex: '$R_1$',
    ...overrides,
  };
}

function findElementByTestId(node: React.ReactNode, testId: string): React.ReactElement<any> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElementByTestId(child, testId);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as React.ReactElement<any>;
  if (el.props?.['data-testid'] === testId) return el;
  return findElementByTestId(el.props?.children, testId);
}

function renderElement(props: CanvasSelectionQuickBarProps): React.ReactElement<any> | null {
  const fn = CanvasSelectionQuickBar as (p: CanvasSelectionQuickBarProps) => React.ReactElement<any> | null;
  return fn(props);
}

test('CanvasSelectionQuickBar returns empty markup when nothing is selected', () => {
  const html = renderToStaticMarkup(
    React.createElement(CanvasSelectionQuickBar, makeBaseProps())
  );
  assert.equal(html, '');
});

test('CanvasSelectionQuickBar renders multi-selection bar with priority over single selections', () => {
  let deleteMultiCalled = 0;
  const props = makeBaseProps({
    selectedCount: 3,
    selectedPrimitive: makeLegacyPrimitive(),
    selectedCleanPrimitive: makeCleanPrimitive(),
    selectedPackageObject: makePackageObject(),
    onDeleteSelectedPrimitives: () => {
      deleteMultiCalled += 1;
    },
  });

  const html = renderToStaticMarkup(React.createElement(CanvasSelectionQuickBar, props));
  assert.match(html, /data-testid="canvas-selection-quickbar"/);
  assert.match(html, /Выбрано: 3/);
  assert.match(html, /tabular-nums/);
  assert.match(html, /data-testid="quickbar-delete-multi-btn"/);
  assert.match(html, /min-h-\[28px\]/);
  assert.match(html, /min-w-\[28px\]/);
  assert.doesNotMatch(html, /justify-between/);
  assert.doesNotMatch(html, /--tz-danger/);
  assert.doesNotMatch(html, /data-testid="quickbar-duplicate-btn"/);

  const tree = renderElement(props);
  const btn = findElementByTestId(tree, 'quickbar-delete-multi-btn');
  assert.ok(btn);
  btn.props.onClick();
  assert.equal(deleteMultiCalled, 1);
});

test('CanvasSelectionQuickBar renders legacy OwnedPrimitive actions and invokes callbacks', () => {
  const patched: Array<{ id: number; values: Record<string, string>; label?: string }> = [];
  const duplicated: number[] = [];
  const deleted: number[] = [];
  const jumped: number[] = [];

  const props = makeBaseProps({
    selectedCount: 1,
    selectedPrimitive: makeLegacyPrimitive(),
    onApplyPrimitivePatch: (id, values, label) => patched.push({ id, values, label }),
    onDuplicatePrimitive: (id) => duplicated.push(id),
    onDeletePrimitive: (id) => deleted.push(id),
    onJumpToLine: (line) => jumped.push(line),
  });

  const html = renderToStaticMarkup(React.createElement(CanvasSelectionQuickBar, props));
  assert.match(html, /data-testid="canvas-selection-quickbar"/);
  assert.match(html, /Стрелка/);
  assert.match(html, /#7/);
  assert.match(html, /стр\. 12/);
  assert.match(html, /data-testid="quickbar-stroke-color-select"/);
  assert.match(html, /data-testid="quickbar-stroke-width-select"/);
  assert.match(html, /value="blue!75!black"/);
  assert.match(html, /value="red!75!black"/);
  assert.match(html, /value="teal!80!black"/);
  assert.match(html, /value="orange!85!black"/);
  assert.match(html, /value="very thick"/);
  assert.match(html, /data-testid="quickbar-duplicate-btn"/);
  assert.match(html, /data-testid="quickbar-jump-line-btn"/);
  assert.match(html, /data-testid="quickbar-delete-btn"/);

  const tree = renderElement(props);
  findElementByTestId(tree, 'quickbar-stroke-color-select')?.props.onChange({
    target: { value: 'red!75!black' },
  });
  findElementByTestId(tree, 'quickbar-stroke-width-select')?.props.onChange({
    target: { value: 'very thick' },
  });
  findElementByTestId(tree, 'quickbar-duplicate-btn')?.props.onClick();
  findElementByTestId(tree, 'quickbar-jump-line-btn')?.props.onClick();
  findElementByTestId(tree, 'quickbar-delete-btn')?.props.onClick();

  assert.deepEqual(patched, [
    { id: 7, values: { stroke_color: 'red!75!black' }, label: 'Цвет линии: red!75!black' },
    { id: 7, values: { stroke_width: 'very thick' }, label: 'Толщина линии: very thick' },
  ]);
  assert.deepEqual(duplicated, [7]);
  assert.deepEqual(jumped, [12]);
  assert.deepEqual(deleted, [7]);
});

test('CanvasSelectionQuickBar hides width select for legacy node and omits jump button when handler missing', () => {
  const props = makeBaseProps({
    selectedCount: 1,
    selectedPrimitive: makeLegacyPrimitive({ tool: 'node', values: { stroke_color: 'black' } }),
  });

  const html = renderToStaticMarkup(React.createElement(CanvasSelectionQuickBar, props));
  assert.match(html, /Узел/);
  assert.match(html, /data-testid="quickbar-stroke-color-select"/);
  assert.doesNotMatch(html, /data-testid="quickbar-stroke-width-select"/);
  assert.doesNotMatch(html, /data-testid="quickbar-jump-line-btn"/);
});

test('CanvasSelectionQuickBar renders Clean-TikZ controls, preserves custom color/width, and invokes callbacks', () => {
  const patched: Array<{ id: string; values: Record<string, string> }> = [];
  const duplicated: string[] = [];
  const copied: string[] = [];
  const deleted: string[] = [];
  const jumped: number[] = [];

  const props = makeBaseProps({
    floating: true,
    floatingStyle: { top: 24, left: 40 },
    selectedCleanPrimitive: makeCleanPrimitive({
      values: {
        start_x: '0cm',
        start_y: '0cm',
        end_x: '2cm',
        end_y: '2cm',
        stroke_color: 'violet!80!black',
        stroke_width: 'ultra thick',
      },
    }),
    onPatchCleanPrimitive: (statementId, values) => patched.push({ id: statementId, values }),
    onDuplicateCleanPrimitive: (statementId) => duplicated.push(statementId),
    onCopyCleanTikz: (statementId) => copied.push(statementId),
    onDeleteCleanStatement: (statementId) => deleted.push(statementId),
    onJumpToLine: (line) => jumped.push(line),
  });

  const html = renderToStaticMarkup(React.createElement(CanvasSelectionQuickBar, props));
  assert.match(html, /data-testid="canvas-selection-quickbar"/);
  assert.match(html, /backdrop-blur-sm/);
  assert.match(html, /Отрезок/);
  assert.match(html, /стр\. 8/);
  assert.match(html, /<option value="violet!80!black" selected="">violet!80!black<\/option>/);
  assert.match(html, /<option value="ultra thick" selected="">ultra thick<\/option>/);
  assert.match(html, /data-testid="quickbar-duplicate-btn"/);
  assert.match(html, /data-testid="quickbar-copy-tikz-btn"/);
  assert.match(html, /К строке 8/);

  const tree = renderElement(props);
  findElementByTestId(tree, 'quickbar-stroke-color-select')?.props.onChange({
    target: { value: 'orange!85!black' },
  });
  findElementByTestId(tree, 'quickbar-stroke-width-select')?.props.onChange({
    target: { value: 'thin' },
  });
  findElementByTestId(tree, 'quickbar-duplicate-btn')?.props.onClick();
  findElementByTestId(tree, 'quickbar-copy-tikz-btn')?.props.onClick();
  findElementByTestId(tree, 'quickbar-jump-line-btn')?.props.onClick();
  findElementByTestId(tree, 'quickbar-delete-btn')?.props.onClick();

  assert.deepEqual(patched, [
    { id: 'stmt-4', values: { stroke_color: 'orange!85!black' } },
    { id: 'stmt-4', values: { stroke_width: 'thin' } },
  ]);
  assert.deepEqual(duplicated, ['stmt-4']);
  assert.deepEqual(copied, ['stmt-4']);
  assert.deepEqual(jumped, [8]);
  assert.deepEqual(deleted, ['stmt-4']);
});

test('CanvasSelectionQuickBar hides width select for Clean-TikZ node', () => {
  const props = makeBaseProps({
    selectedCleanPrimitive: makeCleanPrimitive({
      tool: 'node',
      values: { x: '1cm', y: '2cm', content: 'A' },
    }),
    onPatchCleanPrimitive: () => {},
  });

  const html = renderToStaticMarkup(React.createElement(CanvasSelectionQuickBar, props));
  assert.match(html, /Узел/);
  assert.match(html, /data-testid="quickbar-stroke-color-select"/);
  assert.doesNotMatch(html, /data-testid="quickbar-stroke-width-select"/);
});

test('CanvasSelectionQuickBar renders package object badge, jump, and delete actions', () => {
  const deleted: string[] = [];
  const jumped: number[] = [];

  const props = makeBaseProps({
    selectedPackageObject: makePackageObject(),
    onDeletePackageObject: (objectId) => deleted.push(objectId),
    onJumpToLine: (line) => jumped.push(line),
  });

  const html = renderToStaticMarkup(React.createElement(CanvasSelectionQuickBar, props));
  assert.match(html, /data-testid="canvas-selection-quickbar"/);
  assert.match(html, /circuitikz/);
  assert.match(html, /Цепь R/);
  assert.match(html, /стр\. 19/);
  assert.doesNotMatch(html, /data-testid="quickbar-stroke-color-select"/);
  assert.doesNotMatch(html, /data-testid="quickbar-duplicate-btn"/);

  const tree = renderElement(props);
  findElementByTestId(tree, 'quickbar-jump-line-btn')?.props.onClick();
  findElementByTestId(tree, 'quickbar-delete-btn')?.props.onClick();

  assert.deepEqual(jumped, [19]);
  assert.deepEqual(deleted, ['pkg-1']);
});
