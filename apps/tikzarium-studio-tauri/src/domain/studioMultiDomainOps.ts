import { ASYMPTOTE_PRESETS, scanAsymptoteDependencies } from './asymptoteStudio';
import {
  BPMN_PRESETS,
  buildBpmnPreviewSvg,
  deleteBpmnElementFromXml,
  insertBpmnNodeInXml,
  moveBpmnShapeBoundsInXml,
  parseBpmnDocument,
  renameBpmnElementInXml,
  validateBpmnSemantics,
} from './bpmnStudio';
import { TYPST_CETZ_VERSION, TYPST_PRESETS, scanTypstDependencies } from './typstStudio';
import {
  UML_PRESETS,
  insertUmlMemberInClass,
  insertUmlRelationInSource,
  parseUmlModel,
  renameUmlElementInSource,
  validateUmlSemantics,
} from './umlStudio';
import type { UmlDiagramKind, UmlRelationKind, UmlSourceFormat } from './umlStudio';
import {
  ALLOWED_CANVAS_FAMILIES,
  ALLOWED_HEADER_SHORTCUTS,
  ALLOWED_OPTIONAL_DOMAINS,
  WORKSPACE_TOOLSET_PRESETS,
  applyWorkspaceToolsetPreset,
} from './workspacePreferences';
import type {
  CanvasPackageFamilyId,
  HeaderShortcutId,
  OptionalDomainId,
  WorkspacePresetId,
  WorkspaceToolsetConfig,
} from './workspacePreferences';
import { canExportCurrentPdf } from './nativeBuildGate';
import type { PdfStatusKind } from './nativeBuildGate';
import { TAURI_V2_IPC_CATALOG } from './tauriNativeBridge';
import { parseOwnedPrimitives } from './tikzEngine';
import {
  applyMultiSpanCheckedPatch,
  buildStyleCascadeFromSource,
  convertCoordSystem,
  evalPgfMath,
  extractPgfLayersAndClips,
  extractPgfMathEnvFromSource,
  formatArrowMetaSpec,
  formatDecorationOption,
  formatPatternMetaSpec,
  formatSpyStatement,
  insertCleanPrimitiveIntoSource,
  inspectAndEvalTikzMath,
  inspectForeachStatement,
  parseCleanNodeSpec,
  parseGraphSpec,
  parseMatrixSpec,
  parsePathActionGraph,
  parseScenePrimitives,
  parseTikzCst,
  patchCleanPrimitiveInSource,
  patchPgfKeyInBracket,
  planAppendChainNode,
  planAppendPathSegment,
  planAppendTreeChild,
  planCleanLegacyN1,
  planConstructPathIntersections,
  planDeclarePgfLayer,
  planInsertAnglePic,
  planInsertCircleThrough,
  planInsertFitNode,
  planInsertMatrixCol,
  planInsertMatrixRow,
  planInsertOpticsElement,
  planInsertOrPatchDimline,
  planInsertPerpendicularFoot,
  planInsertPositionedNode,
  planInsertStanliElement,
  planAddChemfigChemmove,
  planConnectCircuitikzPins,
  planConstructTkzEuclide,
  planMoveStatementToLayer,
  planPatchForestNode,
  planPatchMatrixCell,
  planPatchMultipartNode,
  planPatchPathSegmentCoord,
  planPatchPgfplotsAxis,
  planPatchQuantikzCell,
  planPatchTikzCdArrow,
  planPatchTikzMathVar,
  planSetTdplotCamera,
  planUpsertTikzStyle,
  planWrapStatementsInScope,
  resolveTikzCoord,
  scanAllScientificPackages,
} from './tikz-cst';
import type {
  CircuitikzRouting,
  OpticsElementKind,
  StanliElementKind,
  StanliInsertArgs,
  TkzEuclideConstructArgs,
  TkzEuclideConstructKind,
  InsertAnglePicSpec,
  InsertFitNodeSpec,
  InsertPerpendicularFootSpec,
  InsertPositionedNodeSpec,
  ArrowMetaSpec,
  CleanPrimitiveTool,
  DecorationSpec,
  MultiSpanPatchItem,
  PatternMetaSpec,
  SpySpec,
} from './tikz-cst';
import {
  applyTikzOrthogonalAlignment,
  applyTikzRelativePositioning,
  autoConnectMissingTikzDependencies,
  bindPrimitiveParamToVariable,
  constructTikzAnglePic,
  constructTikzRelationalIntersection,
  constructTikzRelationalMidpoint,
  constructTikzRelationalPerpendicular,
  detectMissingTikzLibrariesAndPackages,
  extractNamedTikzAnchors,
  extractTikzVariables,
  insertTikzParametricArc,
  upsertTikzVariable,
} from './tikzSemanticEngine';
import type { RelativeDirection } from './tikzSemanticEngine';

export type StudioDomainId = 'tex' | 'asy' | 'typ' | 'uml' | 'bpmn';

export const MULTI_DOMAIN_OPERATIONS = [
  'domain.list',
  'domain.switch',
  'domain.snapshot',
  'toolset.get',
  'toolset.apply_preset',
  'toolset.set_custom',
  'toolset.reset',
  'asymptote.presets',
  'asymptote.load_preset',
  'asymptote.set_source',
  'asymptote.inspect_deps',
  'typst.presets',
  'typst.load_preset',
  'typst.set_source',
  'typst.inspect_deps',
  'uml.presets',
  'uml.load_preset',
  'uml.set_source',
  'uml.inspect',
  'uml.rename_element',
  'uml.add_member',
  'uml.add_relation',
  'bpmn.presets',
  'bpmn.load_preset',
  'bpmn.set_source',
  'bpmn.validate',
  'bpmn.add_node',
  'bpmn.move_node',
  'bpmn.rename_element',
  'bpmn.delete_element',
  'bpmn.export_svg',
  'courses.summary',
  'doctor.contract',
  'export.check_freshness',
  'tikz.variables.list',
  'tikz.variables.upsert',
  'tikz.variables.bind_param',
  'tikz.anchors.list',
  'tikz.position.relative',
  'tikz.position.orthogonal',
  'tikz.geometry.intersect',
  'tikz.geometry.perpendicular',
  'tikz.geometry.midpoint',
  'tikz.geometry.angle_pic',
  'tikz.geometry.arc',
  'tikz.preamble.detect_missing',
  'tikz.preamble.connect_missing',
  'tikz.cst.parse',
  'tikz.cst.patch',
  'tikz.clean_legacy_n1',
  'tikz.clean.list',
  'tikz.clean.insert',
  'tikz.clean.patch',
  'tikz.style.list',
  'tikz.style.upsert',
  'tikz.style.patch_key',
  'tikz.scope.wrap',
  'tikz.layer.declare',
  'tikz.layer.move_statement',
  'tikz.math.eval',
  'tikz.tikzmath.inspect',
  'tikz.tikzmath.patch_var',
  'tikz.calc.construct',
  'tikz.coord.convert_system',
  'tikz.foreach.inspect',
  'tikz.path.inspect',
  'tikz.path.append_segment',
  'tikz.path.patch_segment',
  'tikz.arrow_meta.format',
  'tikz.decoration.apply',
  'tikz.pattern_meta.apply',
  'tikz.spy.insert',
  'tikz.node.inspect',
  'tikz.node.insert_positioned',
  'tikz.node.insert_fit',
  'tikz.node.patch_multipart',
  'tikz.geom.intersect_paths',
  'tikz.geom.circle_through',
  'tikz.geom.pic_angle',
  'tikz.geom.perpendicular_foot',
  'tikz.matrix.inspect',
  'tikz.matrix.patch_cell',
  'tikz.matrix.insert_row_col',
  'tikz.chain.append',
  'tikz.tree.add_child',
  'tikz.graph.inspect',
  'tikz.pkg.scan',
  'tikz.pkg.pgfplots.patch_axis',
  'tikz.pkg.tkzeuclide.construct',
  'tikz.pkg.circuitikz.connect_pins',
  'tikz.pkg.tikzcd.patch_arrow',
  'tikz.pkg.forest.patch_node',
  'tikz.pkg.chemfig.add_chemmove',
  'tikz.pkg.tdplot.set_camera',
  'tikz.pkg.optics.insert',
  'tikz.pkg.stanli.insert',
  'tikz.pkg.dimline.insert',
  'tikz.pkg.quantikz.patch_cell',
] as const;

export type MultiDomainOperationName = (typeof MULTI_DOMAIN_OPERATIONS)[number];

export interface MultiDomainState {
  activeDomain: StudioDomainId;
  toolset: WorkspaceToolsetConfig;
  asymptoteSource: string;
  typstSource: string;
  umlSource: string;
  umlFormat: UmlSourceFormat;
  umlKind: UmlDiagramKind;
  bpmnXml: string;
}

export function createDefaultMultiDomainState(): MultiDomainState {
  return {
    activeDomain: 'tex',
    toolset: applyWorkspaceToolsetPreset('sci-tikz'),
    asymptoteSource: ASYMPTOTE_PRESETS[0]?.source ?? '',
    typstSource: TYPST_PRESETS[0]?.source ?? '',
    umlSource: UML_PRESETS[0]?.source ?? '',
    umlFormat: UML_PRESETS[0]?.format ?? 'tikz-uml',
    umlKind: UML_PRESETS[0]?.kind ?? 'class',
    bpmnXml: BPMN_PRESETS[0]?.xml ?? '',
  };
}

export const MULTI_DOMAIN_OP_ALIASES: Record<string, MultiDomainOperationName> = {
  'tikz.path.inspect_segments': 'tikz.path.inspect',
  'tikz.arrow_meta.patch': 'tikz.arrow_meta.format',
  'tikz.decoration.patch': 'tikz.decoration.apply',
  'tikz.pattern_meta.patch': 'tikz.pattern_meta.apply',
  'tikz.spy.upsert': 'tikz.spy.insert',
  'tikz.geom.intersect': 'tikz.geom.intersect_paths',
  'tikz.geom.perpendicular': 'tikz.geom.perpendicular_foot',
  'tikz.geom.angle_pic': 'tikz.geom.pic_angle',
  'tikz.chain.append_node': 'tikz.chain.append',
  'tikz.pkg.pgfplots_annotate': 'tikz.pkg.pgfplots.patch_axis',
  'tikz.pkg.tkz_euclide_op': 'tikz.pkg.tkzeuclide.construct',
  'tikz.pkg.circuitikz_wire_pin': 'tikz.pkg.circuitikz.connect_pins',
  'tikz.pkg.tikzcd_arrow': 'tikz.pkg.tikzcd.patch_arrow',
  'tikz.pkg.forest_node': 'tikz.pkg.forest.patch_node',
  'tikz.pkg.chemfig_chemmove': 'tikz.pkg.chemfig.add_chemmove',
  'tikz.pkg.tdplot_camera': 'tikz.pkg.tdplot.set_camera',
  'tikz.pkg.stanli_op': 'tikz.pkg.stanli.insert',
  'tikz.pkg.quantikz_gate': 'tikz.pkg.quantikz.patch_cell',
};

export function resolveMultiDomainOperation(op: string): MultiDomainOperationName | null {
  if ((MULTI_DOMAIN_OPERATIONS as readonly string[]).includes(op)) {
    return op as MultiDomainOperationName;
  }
  return MULTI_DOMAIN_OP_ALIASES[op] ?? null;
}

export function isMultiDomainOperation(op: string): op is MultiDomainOperationName {
  return resolveMultiDomainOperation(op) !== null;
}

export function executeMultiDomainOperation(
  state: MultiDomainState,
  op: MultiDomainOperationName,
  params: Record<string, unknown> = {}
): { ok: true; result: unknown } | { ok: false; error: string } {
  const canonicalOp = resolveMultiDomainOperation(op) ?? op;
  switch (canonicalOp) {
    case 'domain.list':
      return {
        ok: true,
        result: {
          active: state.activeDomain,
          domains: [
            { id: 'tex', ext: '.tex', status: 'qualified' },
            { id: 'asy', ext: '.asy', status: 'qualified' },
            { id: 'typ', ext: '.typ', status: 'qualified', cetz_version: TYPST_CETZ_VERSION },
            { id: 'uml', ext: '.uml', status: 'preview / HOSTED_GUI' },
            { id: 'bpmn', ext: '.bpmn', status: 'preview / HOSTED_GUI' },
          ],
        },
      };

    case 'domain.switch': {
      const target = String(params.domain ?? '');
      if (!['tex', 'asy', 'typ', 'uml', 'bpmn'].includes(target)) {
        return { ok: false, error: `Недопустимый домен '${target}'.` };
      }
      state.activeDomain = target as StudioDomainId;
      return { ok: true, result: { activeDomain: state.activeDomain } };
    }

    case 'domain.snapshot':
      return {
        ok: true,
        result: {
          activeDomain: state.activeDomain,
          toolset: state.toolset,
          asymptoteBytes: state.asymptoteSource.length,
          typstBytes: state.typstSource.length,
          umlFormat: state.umlFormat,
          umlBytes: state.umlSource.length,
          bpmnBytes: state.bpmnXml.length,
        },
      };

    case 'toolset.get':
      return {
        ok: true,
        result: {
          toolset: state.toolset,
          presets: WORKSPACE_TOOLSET_PRESETS.map((p) => ({ id: p.id, titleRu: p.titleRu })),
        },
      };

    case 'toolset.apply_preset': {
      const presetId = String(params.preset ?? '') as Exclude<WorkspacePresetId, 'custom'>;
      const hit = WORKSPACE_TOOLSET_PRESETS.find((p) => p.id === presetId);
      if (!hit) {
        return { ok: false, error: `Неизвестный пресет набора '${presetId}'.` };
      }
      state.toolset = applyWorkspaceToolsetPreset(presetId);
      return { ok: true, result: { toolset: state.toolset } };
    }

    case 'toolset.set_custom': {
      let enabledDomains = state.toolset.enabledDomains;
      if (params.enabledDomains !== undefined) {
        if (
          !Array.isArray(params.enabledDomains) ||
          !params.enabledDomains.every(
            (item) =>
              typeof item === 'string' &&
              (ALLOWED_OPTIONAL_DOMAINS as readonly string[]).includes(item)
          )
        ) {
          return { ok: false, error: 'Недопустимые значения enabledDomains.' };
        }
        enabledDomains = [...new Set(params.enabledDomains as OptionalDomainId[])];
      }
      let enabledCanvasFamilies = state.toolset.enabledCanvasFamilies;
      if (params.enabledCanvasFamilies !== undefined) {
        if (
          !Array.isArray(params.enabledCanvasFamilies) ||
          !params.enabledCanvasFamilies.every(
            (item) =>
              typeof item === 'string' &&
              (ALLOWED_CANVAS_FAMILIES as readonly string[]).includes(item)
          )
        ) {
          return { ok: false, error: 'Недопустимые значения enabledCanvasFamilies.' };
        }
        enabledCanvasFamilies = [
          ...new Set(params.enabledCanvasFamilies as CanvasPackageFamilyId[]),
        ];
      }
      let enabledHeaderShortcuts = state.toolset.enabledHeaderShortcuts;
      if (params.enabledHeaderShortcuts !== undefined) {
        if (
          !Array.isArray(params.enabledHeaderShortcuts) ||
          !params.enabledHeaderShortcuts.every(
            (item) =>
              typeof item === 'string' &&
              (ALLOWED_HEADER_SHORTCUTS as readonly string[]).includes(item)
          )
        ) {
          return { ok: false, error: 'Недопустимые значения enabledHeaderShortcuts.' };
        }
        enabledHeaderShortcuts = [
          ...new Set(params.enabledHeaderShortcuts as HeaderShortcutId[]),
        ];
      }
      state.toolset = {
        presetId: 'custom',
        enabledDomains,
        showCanvasPackageBar:
          typeof params.showCanvasPackageBar === 'boolean'
            ? params.showCanvasPackageBar
            : state.toolset.showCanvasPackageBar,
        enabledCanvasFamilies,
        enabledHeaderShortcuts,
      };
      return { ok: true, result: { toolset: state.toolset } };
    }

    case 'toolset.reset':
      state.toolset = applyWorkspaceToolsetPreset('sci-tikz');
      return { ok: true, result: { toolset: state.toolset } };

    case 'asymptote.presets':
      return {
        ok: true,
        result: ASYMPTOTE_PRESETS.map((p) => ({
          id: p.id,
          labelRu: p.labelRu,
          category: p.category,
          filename: p.suggestedFilename,
        })),
      };

    case 'asymptote.load_preset': {
      const hit = ASYMPTOTE_PRESETS.find((p) => p.id === params.id);
      if (!hit) return { ok: false, error: `Не найден пресет Asymptote '${String(params.id ?? '')}'.` };
      state.asymptoteSource = hit.source;
      return { ok: true, result: { id: hit.id, bytes: hit.source.length } };
    }

    case 'asymptote.set_source': {
      if (typeof params.source !== 'string') return { ok: false, error: 'Требуется строка source.' };
      state.asymptoteSource = params.source;
      return { ok: true, result: { bytes: state.asymptoteSource.length } };
    }

    case 'asymptote.inspect_deps':
      return { ok: true, result: scanAsymptoteDependencies(state.asymptoteSource) };

    case 'typst.presets':
      return {
        ok: true,
        result: TYPST_PRESETS.map((p) => ({
          id: p.id,
          labelRu: p.labelRu,
          usesCetz: p.usesCetz,
          filename: p.suggestedFilename,
        })),
      };

    case 'typst.load_preset': {
      const hit = TYPST_PRESETS.find((p) => p.id === params.id);
      if (!hit) return { ok: false, error: `Не найден пресет Typst '${String(params.id ?? '')}'.` };
      state.typstSource = hit.source;
      return { ok: true, result: { id: hit.id, bytes: hit.source.length } };
    }

    case 'typst.set_source': {
      if (typeof params.source !== 'string') return { ok: false, error: 'Требуется строка source.' };
      state.typstSource = params.source;
      return { ok: true, result: { bytes: state.typstSource.length } };
    }

    case 'typst.inspect_deps':
      return { ok: true, result: scanTypstDependencies(state.typstSource) };

    case 'uml.presets':
      return {
        ok: true,
        result: UML_PRESETS.map((p) => ({
          id: p.id,
          titleRu: p.titleRu,
          kind: p.kind,
          format: p.format,
          isNegativeDemo: Boolean(p.isNegativeDemo),
        })),
      };

    case 'uml.load_preset': {
      const hit = UML_PRESETS.find((p) => p.id === params.id);
      if (!hit) return { ok: false, error: `Не найден пресет UML '${String(params.id ?? '')}'.` };
      state.umlSource = hit.source;
      state.umlFormat = hit.format;
      state.umlKind = hit.kind;
      return { ok: true, result: { id: hit.id, format: hit.format, kind: hit.kind } };
    }

    case 'uml.set_source': {
      if (typeof params.source !== 'string') return { ok: false, error: 'Требуется строка source.' };
      state.umlSource = params.source;
      if (params.format === 'tikz-uml' || params.format === 'plantuml') {
        state.umlFormat = params.format;
      }
      if (
        params.kind === 'class' ||
        params.kind === 'sequence' ||
        params.kind === 'component' ||
        params.kind === 'usecase' ||
        params.kind === 'state' ||
        params.kind === 'activity'
      ) {
        state.umlKind = params.kind;
      }
      return { ok: true, result: { bytes: state.umlSource.length, format: state.umlFormat, kind: state.umlKind } };
    }

    case 'uml.inspect': {
      const model = parseUmlModel(state.umlSource, state.umlFormat, state.umlKind);
      const diagnostics = validateUmlSemantics(state.umlSource, state.umlFormat, state.umlKind);
      return { ok: true, result: { model, diagnostics } };
    }

    case 'uml.rename_element': {
      const res = renameUmlElementInSource(
        state.umlSource,
        state.umlFormat,
        String(params.elementId ?? ''),
        String(params.newName ?? '')
      );
      if (!res.ok) return { ok: false, error: res.errorRu ?? 'Не удалось переименовать элемент UML.' };
      state.umlSource = res.nextSource;
      return { ok: true, result: { summaryRu: res.summaryRu, source: state.umlSource } };
    }

    case 'uml.add_member': {
      const rawKind = params.kind === undefined ? 'attribute' : String(params.kind);
      if (rawKind !== 'attribute' && rawKind !== 'operation') {
        return { ok: false, error: `Недопустимый тип члена класса UML '${rawKind}'.` };
      }
      const rawVis = params.visibility === undefined ? '+' : String(params.visibility);
      if (rawVis !== '+' && rawVis !== '-' && rawVis !== '#') {
        return { ok: false, error: `Недопустимая видимость UML '${rawVis}'.` };
      }
      const res = insertUmlMemberInClass(
        state.umlSource,
        state.umlFormat,
        String(params.elementId ?? ''),
        rawKind,
        rawVis,
        String(params.signature ?? '')
      );
      if (!res.ok) return { ok: false, error: res.errorRu ?? 'Не удалось добавить член класса UML.' };
      state.umlSource = res.nextSource;
      return { ok: true, result: { summaryRu: res.summaryRu } };
    }

    case 'uml.add_relation': {
      const allowedKinds: readonly UmlRelationKind[] = [
        'inherit',
        'implement',
        'composition',
        'aggregation',
        'association',
        'call',
        'include',
        'extend',
        'transition',
      ];
      const relKind = String(params.kind ?? 'association');
      if (!(allowedKinds as readonly string[]).includes(relKind)) {
        return { ok: false, error: `Недопустимый тип связи UML '${relKind}'.` };
      }
      const res = insertUmlRelationInSource(
        state.umlSource,
        state.umlFormat,
        relKind as UmlRelationKind,
        String(params.from ?? ''),
        String(params.to ?? ''),
        String(params.label ?? '')
      );
      if (!res.ok) return { ok: false, error: res.errorRu ?? 'Не удалось добавить связь UML.' };
      state.umlSource = res.nextSource;
      return { ok: true, result: { summaryRu: res.summaryRu } };
    }

    case 'bpmn.presets':
      return {
        ok: true,
        result: BPMN_PRESETS.map((p) => ({
          id: p.id,
          labelRu: p.labelRu,
          filename: p.suggestedFilename,
        })),
      };

    case 'bpmn.load_preset': {
      const hit = BPMN_PRESETS.find((p) => p.id === params.id);
      if (!hit) return { ok: false, error: `Не найден пресет BPMN '${String(params.id ?? '')}'.` };
      state.bpmnXml = hit.xml;
      return { ok: true, result: { id: hit.id, filename: hit.suggestedFilename } };
    }

    case 'bpmn.set_source': {
      if (typeof params.xml !== 'string') return { ok: false, error: 'Требуется строка xml.' };
      state.bpmnXml = params.xml;
      return { ok: true, result: { bytes: state.bpmnXml.length } };
    }

    case 'bpmn.validate':
      return { ok: true, result: validateBpmnSemantics(state.bpmnXml) };

    case 'bpmn.add_node': {
      const parsed = parseBpmnDocument(state.bpmnXml);
      const processId = String(params.processId ?? parsed.processes[0]?.id ?? 'Process_1');
      const id = String(params.id ?? `Node_${Date.now()}`);
      const allowedTags = [
        'startEvent',
        'endEvent',
        'userTask',
        'serviceTask',
        'exclusiveGateway',
        'parallelGateway',
      ] as const;
      const tag = String(params.tag ?? 'userTask');
      if (!(allowedTags as readonly string[]).includes(tag)) {
        return { ok: false, error: `Недопустимый тег узла BPMN '${tag}'.` };
      }
      const x = Number(params.x ?? 260);
      const y = Number(params.y ?? 120);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return { ok: false, error: 'Координаты x и y узла BPMN должны быть конечными числами.' };
      }
      const res = insertBpmnNodeInXml(state.bpmnXml, {
        processId,
        tag: tag as (typeof allowedTags)[number],
        id,
        name: String(params.name ?? 'Новая задача'),
        x,
        y,
      });
      if (!res.ok) return { ok: false, error: res.errorRu ?? 'Не удалось добавить узел BPMN.' };
      state.bpmnXml = res.nextXml;
      return { ok: true, result: { summaryRu: res.summaryRu, createdId: id } };
    }

    case 'bpmn.move_node': {
      const x = Number(params.x ?? 0);
      const y = Number(params.y ?? 0);
      const width = Number(params.width ?? 120);
      const height = Number(params.height ?? 60);
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(width) ||
        !Number.isFinite(height) ||
        width <= 0 ||
        height <= 0
      ) {
        return {
          ok: false,
          error: 'Координаты x/y должны быть конечными числами, а width/height > 0.',
        };
      }
      const res = moveBpmnShapeBoundsInXml(
        state.bpmnXml,
        String(params.elementId ?? ''),
        x,
        y,
        width,
        height
      );
      if (!res.ok) return { ok: false, error: res.errorRu ?? 'Не удалось переместить узел BPMN.' };
      state.bpmnXml = res.nextXml;
      return { ok: true, result: { summaryRu: res.summaryRu } };
    }

    case 'bpmn.rename_element': {
      const res = renameBpmnElementInXml(
        state.bpmnXml,
        String(params.elementId ?? ''),
        String(params.newName ?? '')
      );
      if (!res.ok) return { ok: false, error: res.errorRu ?? 'Не удалось переименовать элемент BPMN.' };
      state.bpmnXml = res.nextXml;
      return { ok: true, result: { summaryRu: res.summaryRu } };
    }

    case 'bpmn.delete_element': {
      const res = deleteBpmnElementFromXml(state.bpmnXml, String(params.elementId ?? ''));
      if (!res.ok) return { ok: false, error: res.errorRu ?? 'Не удалось удалить элемент BPMN.' };
      state.bpmnXml = res.nextXml;
      return { ok: true, result: { summaryRu: res.summaryRu } };
    }

    case 'bpmn.export_svg': {
      const model = parseBpmnDocument(state.bpmnXml);
      if (model.hasXxe || model.diagnostics.some((d) => d.severity === 'error')) {
        const firstErr = model.diagnostics.find((d) => d.severity === 'error')?.messageRu;
        return {
          ok: false,
          error: model.hasXxe
            ? 'Экспорт SVG отклонен: обнаружены запрещенные конструкции DTD/ENTITY (XXE).'
            : `Экспорт SVG отклонен из-за ошибок валидации BPMN: ${firstErr ?? 'неизвестная ошибка'}.`,
        };
      }
      return { ok: true, result: { svg: buildBpmnPreviewSvg(model) } };
    }

    case 'courses.summary':
      return {
        ok: true,
        result: {
          corpusDir: 'fixtures/courses-tikz',
          coursesCount: 5,
          minimalSamples: 20,
          constructsCovered: '73/73',
        },
      };

    case 'doctor.contract':
      return {
        ok: true,
        result: {
          ipcCommandsCount: TAURI_V2_IPC_CATALOG.length,
          ghostscriptFallback: false,
          pdfRasterizer: 'poppler (pdftoppm / pdftocairo)',
          offlineOnly: true,
        },
      };

    case 'export.check_freshness': {
      const pdfStatus = String(params.pdfStatus ?? 'missing') as PdfStatusKind;
      const status = canExportCurrentPdf(
        pdfStatus,
        typeof params.pdfBase64 === 'string' ? params.pdfBase64 : null,
        typeof params.builtSourceSha256 === 'string' ? params.builtSourceSha256 : null,
        String(params.currentSource ?? '')
      );
      return { ok: true, result: status };
    }

    case 'tikz.variables.list': {
      const src = typeof params.source === 'string' ? params.source : '';
      return { ok: true, result: extractTikzVariables(src) };
    }

    case 'tikz.variables.upsert': {
      const src = typeof params.source === 'string' ? params.source : '';
      const res = upsertTikzVariable(
        src,
        String(params.name ?? ''),
        String(params.expr ?? ''),
        typeof params.commentRu === 'string' ? params.commentRu : 'Параметр TikZ'
      );
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка upsert переменной.' };
    }

    case 'tikz.variables.bind_param': {
      const src = typeof params.source === 'string' ? params.source : '';
      const res = bindPrimitiveParamToVariable(
        src,
        Number(params.primitiveId),
        String(params.paramId ?? ''),
        String(params.varName ?? ''),
        typeof params.initialExpr === 'string' ? params.initialExpr : undefined
      );
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка привязки переменной.' };
    }

    case 'tikz.anchors.list': {
      const src = typeof params.source === 'string' ? params.source : '';
      const { values } = extractTikzVariables(src);
      return {
        ok: true,
        result: { anchors: extractNamedTikzAnchors(src, parseOwnedPrimitives(src), values) },
      };
    }

    case 'tikz.position.relative': {
      const src = typeof params.source === 'string' ? params.source : '';
      const targetIds = Array.isArray(params.targetIds)
        ? params.targetIds.map(Number).filter(Number.isFinite)
        : [];
      const dir = String(params.direction ?? 'right') as RelativeDirection;
      const allowedDirs: readonly RelativeDirection[] = [
        'right',
        'left',
        'above',
        'below',
        'above right',
        'below right',
      ];
      if (!allowedDirs.includes(dir)) {
        return { ok: false, error: `Недопустимое направление positioning '${dir}'.` };
      }
      const res = applyTikzRelativePositioning(
        src,
        targetIds,
        Number(params.anchorPrimitiveId),
        dir,
        typeof params.distanceExpr === 'string' ? params.distanceExpr : '0.8cm'
      );
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка positioning.' };
    }

    case 'tikz.position.orthogonal': {
      const src = typeof params.source === 'string' ? params.source : '';
      const rawMode = params.mode === undefined ? '|-' : String(params.mode);
      if (rawMode !== '|-' && rawMode !== '-|') {
        return { ok: false, error: `Недопустимый режим ортогонального выравнивания '${rawMode}'.` };
      }
      const res = applyTikzOrthogonalAlignment(
        src,
        Number(params.targetId),
        String(params.refA ?? ''),
        String(params.refB ?? ''),
        rawMode
      );
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка ортогонального выравнивания.' };
    }

    case 'tikz.geometry.intersect': {
      const src = typeof params.source === 'string' ? params.source : '';
      const res = constructTikzRelationalIntersection(
        src,
        Number(params.primIdA),
        Number(params.primIdB),
        typeof params.labelPrefix === 'string' ? params.labelPrefix : 'I'
      );
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка пересечения.' };
    }

    case 'tikz.geometry.perpendicular': {
      const src = typeof params.source === 'string' ? params.source : '';
      const pointRef =
        typeof params.point === 'number' || typeof params.point === 'string'
          ? params.point
          : Number(params.pointId);
      const res = constructTikzRelationalPerpendicular(
        src,
        pointRef,
        Number(params.segPrimId),
        typeof params.footName === 'string' ? params.footName : 'H1'
      );
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка перпендикуляра.' };
    }

    case 'tikz.geometry.midpoint': {
      const src = typeof params.source === 'string' ? params.source : '';
      const res = constructTikzRelationalMidpoint(
        src,
        String(params.refA ?? ''),
        String(params.refB ?? ''),
        typeof params.ratioExpr === 'string' ? params.ratioExpr : '0.5',
        typeof params.coordName === 'string' ? params.coordName : 'M1'
      );
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка середины.' };
    }

    case 'tikz.geometry.angle_pic': {
      const src = typeof params.source === 'string' ? params.source : '';
      const res = constructTikzAnglePic(
        src,
        String(params.rayA ?? ''),
        String(params.vertexO ?? ''),
        String(params.rayB ?? ''),
        typeof params.labelTex === 'string' ? params.labelTex : '\\alpha',
        typeof params.radiusExpr === 'string' ? params.radiusExpr : '0.65cm'
      );
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка дуги угла.' };
    }

    case 'tikz.geometry.arc': {
      const src = typeof params.source === 'string' ? params.source : '';
      const res = insertTikzParametricArc(
        src,
        String(params.centerRef ?? '0,0'),
        typeof params.startDegExpr === 'string' ? params.startDegExpr : '0',
        typeof params.endDegExpr === 'string' ? params.endDegExpr : '60',
        typeof params.radiusExpr === 'string' ? params.radiusExpr : '1.0cm'
      );
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка дуги arc.' };
    }

    case 'tikz.preamble.detect_missing': {
      const src = typeof params.source === 'string' ? params.source : '';
      return { ok: true, result: { missing: detectMissingTikzLibrariesAndPackages(src) } };
    }

    case 'tikz.preamble.connect_missing': {
      const src = typeof params.source === 'string' ? params.source : '';
      return { ok: true, result: autoConnectMissingTikzDependencies(src) };
    }

    case 'tikz.cst.parse': {
      const src = typeof params.source === 'string' ? params.source : '';
      const rev = typeof params.revision === 'number' && Number.isFinite(params.revision) ? Math.max(0, Math.floor(params.revision)) : 0;
      const doc = parseTikzCst(src, rev);
      return { ok: true, result: doc };
    }

    case 'tikz.cst.patch': {
      const src = typeof params.source === 'string' ? params.source : '';
      const rawItems = Array.isArray(params.items) ? (params.items as MultiSpanPatchItem[]) : [];
      const expectedDigest = typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = applyMultiSpanCheckedPatch(src, rawItems, expectedDigest);
      return res.ok
        ? { ok: true, result: res }
        : { ok: false, error: res.errorRu ?? 'Ошибка мульти-патча CST.' };
    }

    case 'tikz.clean_legacy_n1': {
      const src = typeof params.source === 'string' ? params.source : '';
      const items = planCleanLegacyN1(src);
      if (items.length === 0) {
        return { ok: true, result: { ok: true, nextSource: src, removedCount: 0, items: [] } };
      }
      const res = applyMultiSpanCheckedPatch(src, items);
      return res.ok
        ? { ok: true, result: { ...res, removedCount: items.length, items } }
        : { ok: false, error: res.errorRu ?? 'Ошибка очистки устаревших маркеров n1.' };
    }

    case 'tikz.clean.list': {
      const src = typeof params.source === 'string' ? params.source : '';
      return { ok: true, result: { primitives: parseScenePrimitives(src) } };
    }

    case 'tikz.clean.insert': {
      const src = typeof params.source === 'string' ? params.source : '';
      const tool = String(params.tool ?? '') as CleanPrimitiveTool;
      if (!['line', 'arrow', 'rectangle', 'circle', 'node', 'cubic'].includes(tool)) {
        return { ok: false, error: `Недопустимый чистый примитив '${tool}'.` };
      }
      const values =
        params.values && typeof params.values === 'object'
          ? (params.values as Record<string, string>)
          : {};
      return { ok: true, result: insertCleanPrimitiveIntoSource(src, tool, values) };
    }

    case 'tikz.clean.patch': {
      const src = typeof params.source === 'string' ? params.source : '';
      const statementId = typeof params.statementId === 'string' ? params.statementId : '';
      const values =
        params.values && typeof params.values === 'object'
          ? (params.values as Record<string, string>)
          : {};
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = patchCleanPrimitiveInSource(src, statementId, values, expectedDigest);
      return res.ok
        ? { ok: true, result: res }
        : { ok: false, error: res.errorRu ?? 'Ошибка чистой CST-правки.' };
    }

    case 'tikz.style.list': {
      const src = typeof params.source === 'string' ? params.source : '';
      const cascade = buildStyleCascadeFromSource(src);
      const layers = extractPgfLayersAndClips(src);
      return {
        ok: true,
        result: {
          styles: cascade.styles,
          everyHooks: {
            everyPicture: cascade.everyPicture,
            everyScope: cascade.everyScope,
            everyPath: cascade.everyPath,
            everyNode: cascade.everyNode,
            everyLabel: cascade.everyLabel,
            everyPin: cascade.everyPin,
          },
          declaredLayers: layers.declaredLayers,
          layerOrder: layers.layerOrder,
          clipCount: layers.clipStatements.length,
        },
      };
    }

    case 'tikz.style.upsert': {
      const src = typeof params.source === 'string' ? params.source : '';
      const styleName = typeof params.styleName === 'string' ? params.styleName : '';
      const bodyRaw = typeof params.bodyRaw === 'string' ? params.bodyRaw : '';
      const argDefault = typeof params.argDefault === 'string' ? params.argDefault : undefined;
      const res = planUpsertTikzStyle(src, styleName, bodyRaw, argDefault);
      return res.ok
        ? { ok: true, result: res }
        : { ok: false, error: res.errorRu ?? 'Ошибка обновления стиля \\tikzset.' };
    }

    case 'tikz.style.patch_key': {
      const bracketSrc = typeof params.bracketSrc === 'string' ? params.bracketSrc : '';
      const key = typeof params.key === 'string' ? params.key : '';
      const newValue =
        params.newValue === null ? null : typeof params.newValue === 'string' ? params.newValue : '';
      if (!key) {
        return { ok: false, error: "Обязательный параметр 'key'." };
      }
      return {
        ok: true,
        result: { bracketSrc: patchPgfKeyInBracket(bracketSrc, key, newValue) },
      };
    }

    case 'tikz.scope.wrap': {
      const src = typeof params.source === 'string' ? params.source : '';
      const startOffset = Number(params.startOffset);
      const endOffset = Number(params.endOffset);
      const optionsRaw = typeof params.optionsRaw === 'string' ? params.optionsRaw : '';
      if (!Number.isFinite(startOffset) || !Number.isFinite(endOffset)) {
        return { ok: false, error: 'Требуются числовые startOffset и endOffset.' };
      }
      const res = planWrapStatementsInScope(src, startOffset, endOffset, optionsRaw);
      return res.ok
        ? { ok: true, result: res }
        : { ok: false, error: res.errorRu ?? 'Ошибка обёртки в \\begin{scope}.' };
    }

    case 'tikz.layer.declare': {
      const src = typeof params.source === 'string' ? params.source : '';
      const layerName = typeof params.layerName === 'string' ? params.layerName : '';
      const res = planDeclarePgfLayer(src, layerName);
      return res.ok
        ? { ok: true, result: res }
        : { ok: false, error: res.errorRu ?? 'Ошибка объявления слоя pgfonlayer.' };
    }

    case 'tikz.layer.move_statement': {
      const src = typeof params.source === 'string' ? params.source : '';
      const statementId = typeof params.statementId === 'string' ? params.statementId : '';
      const layerName = typeof params.layerName === 'string' ? params.layerName : '';
      const res = planMoveStatementToLayer(src, statementId, layerName);
      return res.ok
        ? { ok: true, result: res }
        : { ok: false, error: res.errorRu ?? 'Ошибка переноса оператора в pgfonlayer.' };
    }

    case 'tikz.math.eval': {
      const expr = typeof params.expr === 'string' ? params.expr : '';
      const src = typeof params.source === 'string' ? params.source : '';
      const env = extractPgfMathEnvFromSource(src);
      const res = evalPgfMath(expr, env);
      return res.ok
        ? { ok: true, result: { value: res.value, expr } }
        : { ok: false, error: res.error };
    }

    case 'tikz.tikzmath.inspect': {
      const block = typeof params.block === 'string' ? params.block : '';
      const src = typeof params.source === 'string' ? params.source : '';
      const env = extractPgfMathEnvFromSource(src);
      return { ok: true, result: inspectAndEvalTikzMath(block, 0, env) };
    }

    case 'tikz.tikzmath.patch_var': {
      const src = typeof params.source === 'string' ? params.source : '';
      const varName = typeof params.varName === 'string' ? params.varName : '';
      const nextExpr = typeof params.nextExpr === 'string' ? params.nextExpr : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planPatchTikzMathVar(src, varName, nextExpr, expectedDigest);
      return res.ok
        ? { ok: true, result: res }
        : { ok: false, error: res.errorRu ?? 'Ошибка патча переменной \\tikzmath.' };
    }

    case 'tikz.calc.construct': {
      const raw = typeof params.expr === 'string' ? params.expr : '';
      const src = typeof params.source === 'string' ? params.source : '';
      const env = extractPgfMathEnvFromSource(src);
      const nodes =
        params.nodes && typeof params.nodes === 'object'
          ? (params.nodes as Record<string, { x: number; y: number; width?: number; height?: number; radius?: number }>)
          : undefined;
      const res = resolveTikzCoord(raw, { env, nodes });
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.error };
    }

    case 'tikz.coord.convert_system': {
      const raw = typeof params.coord === 'string' ? params.coord : '';
      const targetStr = String(params.targetSystem ?? 'implicit');
      if (!['implicit', 'canvas', 'polar', 'xyz'].includes(targetStr)) {
        return { ok: false, error: `Неподдерживаемая целевая система '${targetStr}'.` };
      }
      const target = targetStr as 'implicit' | 'canvas' | 'polar' | 'xyz';
      const src = typeof params.source === 'string' ? params.source : '';
      const env = extractPgfMathEnvFromSource(src);
      const res = convertCoordSystem(raw, target, { env });
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.error };
    }

    case 'tikz.foreach.inspect': {
      const raw = typeof params.raw === 'string' ? params.raw : '';
      const src = typeof params.source === 'string' ? params.source : '';
      const env = extractPgfMathEnvFromSource(src);
      const res = inspectForeachStatement(raw, env);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.error ?? 'Ошибка \\foreach.' };
    }

    case 'tikz.path.inspect': {
      const stmtTex = typeof params.statement === 'string' ? params.statement : '';
      const graph = parsePathActionGraph(stmtTex, 0);
      return graph
        ? { ok: true, result: graph }
        : { ok: false, error: 'Оператор не является поддерживаемой командой пути TikZ.' };
    }

    case 'tikz.path.append_segment': {
      const src = typeof params.source === 'string' ? params.source : '';
      const statementId = typeof params.statementId === 'string' ? params.statementId : '';
      const segmentTex = typeof params.segmentTex === 'string' ? params.segmentTex : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planAppendPathSegment(src, statementId, segmentTex, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка добавления сегмента.' };
    }

    case 'tikz.path.patch_segment': {
      const src = typeof params.source === 'string' ? params.source : '';
      const statementId = typeof params.statementId === 'string' ? params.statementId : '';
      const segmentIndex = Number(params.segmentIndex);
      const newCoord = typeof params.newCoord === 'string' ? params.newCoord : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      if (!Number.isInteger(segmentIndex) || segmentIndex < 0) {
        return { ok: false, error: 'Требуется неотрицательный целый segmentIndex.' };
      }
      const res = planPatchPathSegmentCoord(src, statementId, segmentIndex, newCoord, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка патча сегмента.' };
    }

    case 'tikz.arrow_meta.format': {
      try {
        const spec = params as unknown as ArrowMetaSpec;
        return { ok: true, result: { spec: formatArrowMetaSpec(spec), requiredLibrary: 'arrows.meta' } };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Ошибка arrows.meta.' };
      }
    }

    case 'tikz.decoration.apply': {
      try {
        const spec = params as unknown as DecorationSpec;
        return { ok: true, result: formatDecorationOption(spec) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Ошибка decorations.' };
      }
    }

    case 'tikz.pattern_meta.apply': {
      try {
        const spec = params as unknown as PatternMetaSpec;
        return { ok: true, result: { option: formatPatternMetaSpec(spec), requiredLibrary: 'patterns.meta' } };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Ошибка patterns.meta.' };
      }
    }

    case 'tikz.spy.insert': {
      try {
        const src = typeof params.source === 'string' ? params.source : '';
        const spyLine = formatSpyStatement(params as unknown as SpySpec);
        if (!src) {
          return { ok: true, result: { statement: spyLine, requiredLibrary: 'spy' } };
        }
        const doc = parseTikzCst(src);
        const lastPic = doc.pictures.length > 0 ? doc.pictures[doc.pictures.length - 1] : null;
        if (!lastPic || !lastPic.closed) {
          return { ok: false, error: 'Не найдена закрытая среда \\begin{tikzpicture}...\\end{tikzpicture}.' };
        }
        const eol = src.includes('\r\n') ? '\r\n' : '\n';
        let lineStart = lastPic.bodySpan.end;
        while (lineStart > 0 && src.charCodeAt(lineStart - 1) !== 10) lineStart--;
        const prefixBeforeEnd = src.slice(lineStart, lastPic.bodySpan.end);
        const onlyWsBeforeEnd = /^[ \t]*$/.test(prefixBeforeEnd);
        const nextSource = onlyWsBeforeEnd
          ? src.slice(0, lineStart) + `  ${spyLine}` + eol + src.slice(lineStart)
          : src.slice(0, lastPic.bodySpan.end) + eol + `  ${spyLine}` + eol + src.slice(lastPic.bodySpan.end);
        return { ok: true, result: { statement: spyLine, nextSource, requiredLibrary: 'spy' } };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Ошибка вставки \\spy.' };
      }
    }

    case 'tikz.node.inspect': {
      const stmt = typeof params.statement === 'string' ? params.statement : '';
      const spec = parseCleanNodeSpec(stmt, 0);
      return spec
        ? { ok: true, result: spec }
        : { ok: false, error: 'Оператор не является поддерживаемым \\node/\\coordinate/\\pic.' };
    }

    case 'tikz.node.insert_positioned': {
      const src = typeof params.source === 'string' ? params.source : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const spec = params as unknown as InsertPositionedNodeSpec;
      const res = planInsertPositionedNode(src, spec, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка positioning.' };
    }

    case 'tikz.node.insert_fit': {
      const src = typeof params.source === 'string' ? params.source : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const spec = params as unknown as InsertFitNodeSpec;
      const res = planInsertFitNode(src, spec, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка fit.' };
    }

    case 'tikz.node.patch_multipart': {
      const src = typeof params.source === 'string' ? params.source : '';
      const statementId = typeof params.statementId === 'string' ? params.statementId : '';
      const partName = typeof params.partName === 'string' ? params.partName : '';
      const nextContent = typeof params.nextContent === 'string' ? params.nextContent : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planPatchMultipartNode(src, statementId, partName, nextContent, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка multipart.' };
    }

    case 'tikz.geom.intersect_paths': {
      const src = typeof params.source === 'string' ? params.source : '';
      const pathA = typeof params.pathA === 'string' ? params.pathA : '';
      const pathB = typeof params.pathB === 'string' ? params.pathB : '';
      const byNames = Array.isArray(params.byNames)
        ? params.byNames.filter((x): x is string => typeof x === 'string')
        : [];
      const sortBy = typeof params.sortBy === 'string' ? params.sortBy : undefined;
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planConstructPathIntersections(src, pathA, pathB, byNames, sortBy, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка intersections.' };
    }

    case 'tikz.geom.circle_through': {
      const src = typeof params.source === 'string' ? params.source : '';
      const centerCoord = typeof params.centerCoord === 'string' ? params.centerCoord : '';
      const throughCoord = typeof params.throughCoord === 'string' ? params.throughCoord : '';
      const name = typeof params.name === 'string' ? params.name : undefined;
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planInsertCircleThrough(src, centerCoord, throughCoord, name, undefined, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка through.' };
    }

    case 'tikz.geom.pic_angle': {
      const src = typeof params.source === 'string' ? params.source : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const spec = params as unknown as InsertAnglePicSpec;
      const res = planInsertAnglePic(src, spec, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка \\pic angle.' };
    }

    case 'tikz.geom.perpendicular_foot': {
      const src = typeof params.source === 'string' ? params.source : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const spec = params as unknown as InsertPerpendicularFootSpec;
      const res = planInsertPerpendicularFoot(src, spec, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка перпендикуляра.' };
    }

    case 'tikz.matrix.inspect': {
      const stmt = typeof params.statement === 'string' ? params.statement : '';
      const spec = parseMatrixSpec(stmt, 0);
      return spec
        ? { ok: true, result: spec }
        : { ok: false, error: 'Оператор не является поддерживаемой \\matrix.' };
    }

    case 'tikz.matrix.patch_cell': {
      const src = typeof params.source === 'string' ? params.source : '';
      const statementId = typeof params.statementId === 'string' ? params.statementId : '';
      const row = Number(params.row);
      const col = Number(params.col);
      const newContent = typeof params.newContent === 'string' ? params.newContent : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) {
        return { ok: false, error: 'Требуются неотрицательные целые row и col.' };
      }
      const res = planPatchMatrixCell(src, statementId, row, col, newContent, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка патча ячейки.' };
    }

    case 'tikz.matrix.insert_row_col': {
      const src = typeof params.source === 'string' ? params.source : '';
      const statementId = typeof params.statementId === 'string' ? params.statementId : '';
      const axis = params.axis === 'col' ? 'col' : 'row';
      const cells = Array.isArray(params.cells)
        ? params.cells.filter((x): x is string => typeof x === 'string')
        : [];
      const afterIndex =
        typeof params.afterIndex === 'number' && Number.isInteger(params.afterIndex)
          ? params.afterIndex
          : undefined;
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res =
        axis === 'col'
          ? planInsertMatrixCol(src, statementId, cells, afterIndex, expectedDigest)
          : planInsertMatrixRow(src, statementId, cells, afterIndex, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка вставки строки/столбца.' };
    }

    case 'tikz.chain.append': {
      const src = typeof params.source === 'string' ? params.source : '';
      const chainName = typeof params.chainName === 'string' ? params.chainName : '';
      const labelTex = typeof params.labelTex === 'string' ? params.labelTex : '';
      const nodeName = typeof params.nodeName === 'string' ? params.nodeName : undefined;
      const join = typeof params.join === 'boolean' ? params.join : true;
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planAppendChainNode(src, chainName, labelTex, { nodeName, join }, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка добавления в цепочку.' };
    }

    case 'tikz.tree.add_child': {
      const src = typeof params.source === 'string' ? params.source : '';
      const statementId = typeof params.statementId === 'string' ? params.statementId : '';
      const labelTex = typeof params.labelTex === 'string' ? params.labelTex : '';
      const childOpts = typeof params.childOpts === 'string' ? params.childOpts : undefined;
      const nodeOpts = typeof params.nodeOpts === 'string' ? params.nodeOpts : undefined;
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planAppendTreeChild(src, statementId, labelTex, { childOpts, nodeOpts }, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка добавления ветви.' };
    }

    case 'tikz.graph.inspect': {
      const stmt = typeof params.statement === 'string' ? params.statement : '';
      const spec = parseGraphSpec(stmt, 0);
      return spec
        ? { ok: true, result: spec }
        : { ok: false, error: 'Оператор не является поддерживаемым \\graph.' };
    }

    case 'tikz.pkg.scan': {
      const src = typeof params.source === 'string' ? params.source : '';
      return { ok: true, result: scanAllScientificPackages(src) };
    }

    case 'tikz.pkg.pgfplots.patch_axis': {
      const src = typeof params.source === 'string' ? params.source : '';
      const axisIndex = Number(params.axisIndex ?? 0);
      const key = typeof params.key === 'string' ? params.key : '';
      const value = typeof params.value === 'string' ? params.value : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planPatchPgfplotsAxis(src, axisIndex, key, value, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка pgfplots.' };
    }

    case 'tikz.pkg.tkzeuclide.construct': {
      const src = typeof params.source === 'string' ? params.source : '';
      const kind = String(params.kind ?? '') as TkzEuclideConstructKind;
      const args = (params.args ?? {}) as TkzEuclideConstructArgs;
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planConstructTkzEuclide(src, kind, args, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка tkz-euclide.' };
    }

    case 'tikz.pkg.circuitikz.connect_pins': {
      const src = typeof params.source === 'string' ? params.source : '';
      const fromPin = typeof params.fromPin === 'string' ? params.fromPin : '';
      const toPin = typeof params.toPin === 'string' ? params.toPin : '';
      const routing = (typeof params.routing === 'string' ? params.routing : '|-') as CircuitikzRouting;
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planConnectCircuitikzPins(src, fromPin, toPin, routing, undefined, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка circuitikz.' };
    }

    case 'tikz.pkg.tikzcd.patch_arrow': {
      const src = typeof params.source === 'string' ? params.source : '';
      const blockIndex = Number(params.blockIndex ?? 0);
      const arrowIndex = Number(params.arrowIndex ?? 0);
      const nextSpec = typeof params.nextSpec === 'string' ? params.nextSpec : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planPatchTikzCdArrow(src, blockIndex, arrowIndex, nextSpec, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка tikz-cd.' };
    }

    case 'tikz.pkg.forest.patch_node': {
      const src = typeof params.source === 'string' ? params.source : '';
      const nodeIndex = Number(params.nodeIndex ?? 0);
      const nextLabel = typeof params.nextLabel === 'string' ? params.nextLabel : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planPatchForestNode(src, nodeIndex, nextLabel, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка forest.' };
    }

    case 'tikz.pkg.chemfig.add_chemmove': {
      const src = typeof params.source === 'string' ? params.source : '';
      const fromTag = typeof params.fromTag === 'string' ? params.fromTag : '';
      const toTag = typeof params.toTag === 'string' ? params.toTag : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planAddChemfigChemmove(src, fromTag, toTag, undefined, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка chemfig.' };
    }

    case 'tikz.pkg.tdplot.set_camera': {
      const src = typeof params.source === 'string' ? params.source : '';
      const thetaDeg = Number(params.thetaDeg);
      const phiDeg = Number(params.phiDeg);
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planSetTdplotCamera(src, thetaDeg, phiDeg, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка tikz-3dplot.' };
    }

    case 'tikz.pkg.optics.insert': {
      const src = typeof params.source === 'string' ? params.source : '';
      const kind = String(params.kind ?? '') as OpticsElementKind;
      const atCoord = typeof params.atCoord === 'string' ? params.atCoord : '(0,0)';
      const name = typeof params.name === 'string' ? params.name : undefined;
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planInsertOpticsElement(src, kind, atCoord, name, undefined, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка tikz-optics.' };
    }

    case 'tikz.pkg.stanli.insert': {
      const src = typeof params.source === 'string' ? params.source : '';
      const kind = String(params.kind ?? '') as StanliElementKind;
      const args = (params.args ?? {}) as StanliInsertArgs;
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planInsertStanliElement(src, kind, args, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка stanli.' };
    }

    case 'tikz.pkg.dimline.insert': {
      const src = typeof params.source === 'string' ? params.source : '';
      const pointA = typeof params.pointA === 'string' ? params.pointA : '';
      const pointB = typeof params.pointB === 'string' ? params.pointB : '';
      const labelTex = typeof params.labelTex === 'string' ? params.labelTex : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planInsertOrPatchDimline(src, pointA, pointB, labelTex, undefined, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка tikz-dimline.' };
    }

    case 'tikz.pkg.quantikz.patch_cell': {
      const src = typeof params.source === 'string' ? params.source : '';
      const blockIndex = Number(params.blockIndex ?? 0);
      const row = Number(params.row ?? 0);
      const col = Number(params.col ?? 0);
      const nextTex = typeof params.nextTex === 'string' ? params.nextTex : '';
      const expectedDigest =
        typeof params.expectedDigest === 'string' ? params.expectedDigest : undefined;
      const res = planPatchQuantikzCell(src, blockIndex, row, col, nextTex, expectedDigest);
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.errorRu ?? 'Ошибка quantikz.' };
    }
  }
}
