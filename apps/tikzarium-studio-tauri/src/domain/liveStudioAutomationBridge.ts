import type { UiThemeId } from './catalog';
import type { WorkspacePresetId } from './workspacePreferences';
import type { StudioDomainId } from './studioMultiDomainOps';
import {
  MULTI_DOMAIN_OPERATIONS,
  createDefaultMultiDomainState,
  executeMultiDomainOperation,
  isMultiDomainOperation,
} from './studioMultiDomainOps';
import type { MultiDomainState } from './studioMultiDomainOps';

export interface LiveStudioSnapshot {
  activeTab: string;
  domainMode: StudioDomainId;
  specimenId: string;
  filename: string;
  revision: number;
  source: string;
  isDirty: boolean;
  texEngine: 'xelatex' | 'lualatex';
  buildStatus: string;
  pdfStatus: string;
  diagnosticsCount: number;
  theme: UiThemeId;
  fontSizePt: number;
  softWrap: boolean;
  toolsetPresetId: WorkspacePresetId;
  enabledDomains: string[];
}

export interface LiveStudioBindings {
  getSnapshot: () => LiveStudioSnapshot;
  switchDomain: (domain: StudioDomainId) => void;
  applyToolsetPreset: (preset: Exclude<WorkspacePresetId, 'custom'>) => void;
  setTheme: (theme: UiThemeId) => void;
  setSource: (nextSource: string, labelRu?: string) => void;
  undo: () => void;
  redo: () => void;
  gotoLine: (line: number) => void;
  openDoctor: () => void;
  togglePalette: () => void;
}

export interface LiveStudioAutomationApi {
  readonly schemaVersion: 1;
  describe: () => {
    name: string;
    schemaVersion: 1;
    liveOperations: readonly string[];
    multiDomainOperations: readonly string[];
  };
  getSnapshot: () => LiveStudioSnapshot;
  execute: (
    op: string,
    params?: Record<string, unknown>
  ) => { ok: boolean; result?: unknown; error?: string };
  executeJsonl: (line: string) => string;
}

export const LIVE_AUTOMATION_OPERATIONS = [
  'api.describe',
  'state.snapshot',
  'domain.switch',
  'toolset.apply_preset',
  'theme.set',
  'source.get',
  'source.set',
  'source.patch',
  'authoring.undo',
  'authoring.redo',
  'editor.goto_line',
  'doctor.open',
  'palette.toggle',
] as const;

/**
 * Strictly opt-in gate: exposes `window.__TIKZARIUM_STUDIO_API__` ONLY when explicitly
 * enabled via `--devtools` / `TIKZARIUM_DEVTOOLS=1`, `?automation=1` query param, or
 * pre-injected `window.__TIKZARIUM_ENABLE_AUTOMATION__ === true`.
 */
export function isLiveAutomationEnabled(
  devtoolsEnabled: boolean,
  win?: Partial<Window> & Record<string, unknown>
): boolean {
  if (devtoolsEnabled) return true;
  const target =
    win ?? (typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : null);
  if (!target) return false;
  if (target.__TIKZARIUM_ENABLE_AUTOMATION__ === true) return true;
  const loc = target.location as { search?: string } | undefined;
  const search = typeof loc?.search === 'string' ? loc.search : '';
  return new URLSearchParams(search).get('automation') === '1';
}

export function createLiveStudioAutomationApi(
  getBindings: () => LiveStudioBindings
): LiveStudioAutomationApi {
  const domainState: MultiDomainState = createDefaultMultiDomainState();

  const execute = (
    op: string,
    params: Record<string, unknown> = {}
  ): { ok: boolean; result?: unknown; error?: string } => {
    const bindings = getBindings();
    switch (op) {
      case 'api.describe':
        return {
          ok: true,
          result: {
            name: 'TikZarium Studio Live Automation API',
            schemaVersion: 1,
            liveOperations: LIVE_AUTOMATION_OPERATIONS,
            multiDomainOperations: MULTI_DOMAIN_OPERATIONS,
          },
        };
      case 'state.snapshot':
        return { ok: true, result: bindings.getSnapshot() };
      case 'domain.switch': {
        const domain = String(params.domain ?? '');
        if (!['tex', 'asy', 'typ', 'uml', 'bpmn'].includes(domain)) {
          return { ok: false, error: `Недопустимый домен '${domain}'.` };
        }
        domainState.activeDomain = domain as StudioDomainId;
        bindings.switchDomain(domain as StudioDomainId);
        return { ok: true, result: { domain } };
      }
      case 'toolset.apply_preset': {
        const preset = String(params.preset ?? '') as Exclude<WorkspacePresetId, 'custom'>;
        if (!['sci-tikz', 'sci-multi', 'chem-elec', 'uml-bpmn', 'minimal', 'all'].includes(preset)) {
          return { ok: false, error: `Неизвестный пресет '${preset}'.` };
        }
        const multiRes = executeMultiDomainOperation(domainState, 'toolset.apply_preset', { preset });
        if (!multiRes.ok) return multiRes;
        bindings.applyToolsetPreset(preset);
        return { ok: true, result: { preset } };
      }
      case 'theme.set': {
        const theme = String(params.theme ?? '');
        if (!['light', 'paper', 'dark', 'midnight'].includes(theme)) {
          return { ok: false, error: `Неизвестная тема '${theme}'.` };
        }
        bindings.setTheme(theme as UiThemeId);
        return { ok: true, result: { theme } };
      }
      case 'source.get': {
        const snap = bindings.getSnapshot();
        return { ok: true, result: { source: snap.source, revision: snap.revision, filename: snap.filename } };
      }
      case 'source.set': {
        if (typeof params.source !== 'string') {
          return { ok: false, error: 'Требуется строка source.' };
        }
        bindings.setSource(params.source, typeof params.labelRu === 'string' ? params.labelRu : 'Automation API');
        return { ok: true, result: { bytes: params.source.length } };
      }
      case 'source.patch': {
        const snap = bindings.getSnapshot();
        const find = typeof params.find === 'string' ? params.find : '';
        const replace = typeof params.replace === 'string' ? params.replace : '';
        if (!find) return { ok: false, error: 'Требуется непустая строка find.' };
        if (typeof params.expectedRevision === 'number' && params.expectedRevision !== snap.revision) {
          return {
            ok: false,
            error: `Конфликт ревизии: ожидалась ${params.expectedRevision}, активна ${snap.revision}.`,
          };
        }
        const findIdx = snap.source.indexOf(find);
        if (findIdx === -1) {
          return { ok: false, error: 'Фрагмент find не найден в активном буфере.' };
        }
        const next =
          snap.source.slice(0, findIdx) + replace + snap.source.slice(findIdx + find.length);
        bindings.setSource(next, 'API-патч исходника');
        return { ok: true, result: { beforeRevision: snap.revision, bytes: next.length } };
      }
      case 'authoring.undo':
        bindings.undo();
        return { ok: true, result: { action: 'undo' } };
      case 'authoring.redo':
        bindings.redo();
        return { ok: true, result: { action: 'redo' } };
      case 'editor.goto_line': {
        const line = Number(params.line ?? 1);
        if (!Number.isFinite(line) || line < 1) {
          return { ok: false, error: 'Номер строки должен быть >= 1.' };
        }
        bindings.gotoLine(Math.floor(line));
        return { ok: true, result: { line: Math.floor(line) } };
      }
      case 'doctor.open':
        bindings.openDoctor();
        return { ok: true, result: { activeTab: 'connections' } };
      case 'palette.toggle':
        bindings.togglePalette();
        return { ok: true, result: { toggled: true } };
      default:
        if (isMultiDomainOperation(op)) {
          const isTikzOp = op.startsWith('tikz.');
          const snap = isTikzOp ? bindings.getSnapshot() : null;
          const effectiveParams =
            isTikzOp && snap && typeof params.source !== 'string'
              ? { ...params, source: snap.source }
              : params;
          const out = executeMultiDomainOperation(domainState, op, effectiveParams);
          if (
            out.ok &&
            isTikzOp &&
            snap &&
            params.dryRun !== true &&
            out.result &&
            typeof out.result === 'object' &&
            typeof (out.result as { nextSource?: unknown }).nextSource === 'string'
          ) {
            const nextSource = (out.result as { nextSource: string }).nextSource;
            if (nextSource !== snap.source && typeof params.source !== 'string') {
              bindings.setSource(nextSource, `Live API: ${op}`);
            }
          }
          return out;
        }
        return { ok: false, error: `Неизвестная операция Live API: '${op}'.` };
    }
  };

  return {
    schemaVersion: 1,
    describe: () => ({
      name: 'TikZarium Studio Live Automation API',
      schemaVersion: 1,
      liveOperations: LIVE_AUTOMATION_OPERATIONS,
      multiDomainOperations: MULTI_DOMAIN_OPERATIONS,
    }),
    getSnapshot: () => getBindings().getSnapshot(),
    execute,
    executeJsonl: (line: string) => {
      if (new TextEncoder().encode(line).length > 1024 * 1024) {
        return JSON.stringify({ ok: false, error: 'Запрос превышает лимит 1 МиБ.' });
      }
      try {
        const parsed = JSON.parse(line) as { op?: unknown; params?: unknown };
        if (typeof parsed.op !== 'string') {
          return JSON.stringify({ ok: false, error: 'Ожидается строковое поле op.' });
        }
        if (
          parsed.params !== undefined &&
          (parsed.params === null ||
            typeof parsed.params !== 'object' ||
            Array.isArray(parsed.params))
        ) {
          return JSON.stringify({ ok: false, error: 'Поле params должно быть JSON-объектом.' });
        }
        return JSON.stringify(
          execute(parsed.op, (parsed.params as Record<string, unknown> | undefined) ?? {})
        );
      } catch (err) {
        return JSON.stringify({
          ok: false,
          error: `Некорректный JSON: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    },
  };
}
