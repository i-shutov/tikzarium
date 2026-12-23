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

export function isMultiDomainOperation(op: string): op is MultiDomainOperationName {
  return (MULTI_DOMAIN_OPERATIONS as readonly string[]).includes(op);
}

export function executeMultiDomainOperation(
  state: MultiDomainState,
  op: MultiDomainOperationName,
  params: Record<string, unknown> = {}
): { ok: true; result: unknown } | { ok: false; error: string } {
  switch (op) {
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
      const memberKind = params.kind === 'operation' ? 'operation' : 'attribute';
      const rawVis = String(params.visibility ?? '+');
      const visibility: '+' | '-' | '#' = rawVis === '-' || rawVis === '#' ? rawVis : '+';
      const res = insertUmlMemberInClass(
        state.umlSource,
        state.umlFormat,
        String(params.elementId ?? ''),
        memberKind,
        visibility,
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
  }
}
