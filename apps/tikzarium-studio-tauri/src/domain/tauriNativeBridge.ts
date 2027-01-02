/**
 * Двухрежимный IPC-мост Tauri v2 + Rust <-> Web Preview (`MOD-18` / `ARCH-STACK`).
 *
 * - Внутри нативного десктопного окна Tauri v2 (`window.__TAURI_INTERNALS__`) все вызовы
 *   (`tz_render_pdf_underlay`, `tz_doctor_environment`, `tz_open_document`, `tz_save_document`,
 *   `tz_cancel_active_build`, `tz_render_manual_page`, `tz_resolve_manual_token`) идут напрямую
 *   в Rust (`crates/tikzarium-core` + `crates/tikzarium-extensions`) по IPC без HTTP-портов и без Node.js.
 * - В браузерном стенде используется web-preview адаптер без нативных вызовов Rust/TeX/Asymptote.
 */

import {
  applyCheckedSourcePatch,
  createBrowserEngineAdapter,
} from './sourcePatchEngine';
import type {
  EngineAdapter,
  PdfUnderlayRenderRequest,
  PdfUnderlayRenderResponse,
  SourcePatchSpan,
  CheckedSourcePatchResult,
} from './sourcePatchEngine';
import { computeSourceDigest as computeHexDigest } from './sourceDigest';

export interface TauriInternalsBridge {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  transformCallback?: (callback: (payload: unknown) => void, once?: boolean) => number;
}

export interface TauriRuntimeInfo {
  runtime: string;
  tauriVersion: string;
  os: string;
  arch: string;
  xelatexPresent: boolean;
  xelatexVersion: string | null;
  lualatexPresent?: boolean;
  lualatexVersion?: string | null;
  pdftoppmPresent: boolean;
  pdftocairoPresent?: boolean;
  kpsewhichPresent: boolean;
  asymptotePresent?: boolean;
  asymptoteVersion?: string | null;
  typstPresent?: boolean;
  typstVersion?: string | null;
  typstCetzPresent?: boolean;
  typstCetzVersion?: string | null;
  plantumlPresent?: boolean;
  plantumlVersion?: string | null;
  devtoolsEnabled?: boolean;
  privilegeNoticeRu?: string | null;
}

export interface TauriTypstRenderRequest {
  source: string;
  revision: number;
  dpi?: number;
  sourcePath?: string | null;
}

export interface TauriAsymptoteRenderRequest {
  source: string;
  revision: number;
  dpi?: number;
  texBackend?: 'none' | 'xelatex' | 'lualatex';
  sourcePath?: string | null;
}

export interface TauriExportPdfResult {
  ok: boolean;
  path: string;
  bytes: number;
  pdfSha256: string;
}

export interface TauriExportGraphicResult {
  ok: boolean;
  path: string;
  bytes: number;
  artifactSha256: string;
  format: 'svg' | 'png';
  dpi: number | null;
}

export interface TauriOpenedDocument {
  docId?: string;
  path: string;
  filename: string;
  source: string;
  sourceSha256?: string;
  classDeclared: boolean;
  lineEnding: 'CRLF' | 'LF';
}

export interface TauriSavedDocument {
  ok: boolean;
  docId?: string;
  path: string;
  dirty: boolean;
  sha256Short: string;
  sha256?: string;
  copiedResources?: string[];
}

export interface TauriManualPageRaster {
  ok: boolean;
  filename: string;
  page: number;
  resolvedPdfPath: string | null;
  pngDataUrl: string | null;
  errorRu?: string | null;
}

export interface TauriScientificPropertyHelp {
  key: string;
  valueType: string;
  effect: string;
  editorLimit: string;
  example: string;
  package: string;
  verifiedTexDefault: string;
  manualSection: string;
}

export interface TauriScientificPropertyItem {
  key: string;
  currentValue: string;
  help: TauriScientificPropertyHelp | null;
}

export interface TauriScientificInstance {
  index: number;
  kind: string;
  kindLabelRu: string;
  confidence: 'lexical' | 'opaque';
  parentAxis: number | null;
  byteStart: number;
  byteEnd: number;
  utf16Start: number;
  utf16End: number;
  lineStart: number;
  lineEnd: number;
  optionUtf16Start: number | null;
  optionUtf16End: number | null;
  properties: TauriScientificPropertyItem[];
}

export interface TauriScientificResource {
  kind: 'tikz_plot_file' | 'tex_input' | 'tex_include';
  path: string;
  line: number;
  status: 'unresolved_literal' | 'macro_containing';
  utf16Start: number;
  utf16End: number;
}

export interface TauriScientificScanResponse {
  ok: boolean;
  revision: number;
  sourceSha256: string;
  refusalCode: string | null;
  refusalRu: string | null;
  instances: TauriScientificInstance[];
  resources: TauriScientificResource[];
  resourcesRefusalRu: string | null;
}

export interface TauriScientificLiteralPatchResponse {
  ok: boolean;
  refusalCode: string | null;
  refusalRu: string | null;
  sourceRevision: number;
  beforeSha256: string;
  byteStart: number;
  byteEnd: number;
  utf16Start: number;
  utf16End: number;
  expectedOld: string;
  replacement: string;
  descriptionRu: string;
}

export interface TauriScientificLiteralEditRequest {
  source: string;
  revision: number;
  instanceIndex: number;
  key: string;
  expectedOld: string;
  replacement: string;
}

export interface TauriIpcCommandSpec {
  command: string;
  rustHandler: string;
  upstreamCrateBinding: string;
  purposeRu: string;
  securityInvariantRu: string;
}

export const TAURI_V2_IPC_CATALOG: readonly TauriIpcCommandSpec[] = [
  {
    command: 'tz_runtime_info',
    rustHandler: 'commands::tz_runtime_info',
    upstreamCrateBinding: 'tikzarium_core::TexEnvironment::discover()',
    purposeRu: 'Паспорт десктопной платформы ОС (Windows 10 WebView2 / Linux WebKitGTK) и сводка TeX.',
    securityInvariantRu: 'Только чтение переменных окружения и PATH без запуска пакетных менеджеров.',
  },
  {
    command: 'tz_render_pdf_underlay',
    rustHandler: 'commands::tz_render_pdf_underlay',
    upstreamCrateBinding: 'tikzarium_core::BuildService::run + pdftoppm',
    purposeRu: 'Явная компиляция .tex во внешний PDF и PNG; source SHA-256 связывает ответ с запросом, кэш отключён до dependency closure.',
    securityInvariantRu: 'Строгий -no-shell-escape, запрет автоустановки MiKTeX и проверка привилегий дочернего процесса.',
  },
  {
    command: 'tz_cancel_active_build',
    rustHandler: 'commands::tz_cancel_active_build',
    upstreamCrateBinding: 'tikzarium_core::BuildService::cancel()',
    purposeRu: 'Мгновенная атомарная остановка зависшего процесса XeLaTeX без повреждения исходника.',
    securityInvariantRu: 'Атомарный флаг AtomicBool::store(true, SeqCst) + принудительное завершение временного процесса.',
  },
  {
    command: 'tz_doctor_environment',
    rustHandler: 'commands::tz_doctor_environment',
    upstreamCrateBinding: 'TexEnvironment::discover() + probe_package()',
    purposeRu: 'Read-only диагностика xelatex, kpsewhich/findtexmf, pdftoppm и 7 базовых пакетов TeX.',
    securityInvariantRu: 'Никогда не передаёт --must-exist в MiKTeX findtexmf и не вызывает скрытую докачку из сети.',
  },
  {
    command: 'tz_open_document',
    rustHandler: 'commands::tz_open_document',
    upstreamCrateBinding: 'tikzarium_core::Document::load + notify::RecommendedWatcher',
    purposeRu: 'Открытие локального .tex с диска с сохранением CRLF/LF и подпиской на внешние изменения.',
    securityInvariantRu: 'Побайтовое чтение UTF-8 и push-событие tz://external-file-change при записи из VS Code / Neovim.',
  },
  {
    command: 'tz_save_document',
    rustHandler: 'commands::tz_save_document',
    upstreamCrateBinding: 'tikzarium_core::Document::save_to',
    purposeRu: 'Безопасное сохранение .tex на диск без разрушения симлинков и с проверкой внешних правок.',
    securityInvariantRu: 'Отклоняет перезапись файла, если другой редактор изменил его на диске после открытия.',
  },
  {
    command: 'tz_close_document',
    rustHandler: 'commands::tz_close_document',
    upstreamCrateBinding: 'AppState::watchers.remove(&doc_id)',
    purposeRu: 'Закрытие вкладки документа с остановкой и удалением watcher-наблюдателя по docId.',
    securityInvariantRu: 'Освобождает ресурсы notify::RecommendedWatcher без изменения файла на диске.',
  },
  {
    command: 'tz_apply_checked_patch',
    rustHandler: 'commands::tz_apply_checked_patch',
    upstreamCrateBinding: 'patch_engine::apply_checked_source_patch',
    purposeRu: 'Детерминированный SourcePatch по диапазону UTF-16 с генерацией inversePatch для Undo.',
    securityInvariantRu: 'Сохраняет CRLF/LF, кириллицу и отклоняет патчи с устаревшим SHA-256 дайджестом.',
  },
  {
    command: 'tz_render_manual_page',
    rustHandler: 'commands::tz_render_manual_page',
    upstreamCrateBinding: 'kpsewhich + pdftoppm -f page -l page',
    purposeRu: 'Точечная растеризация ровно одной страницы локального PDF-мануала (pgfmanual, circuitikz, pgfplots).',
    securityInvariantRu: 'Соблюдает AGENTS.md п.5 (без коммита 50 МБ PDF в Git) и блокирует path traversal в имени файла.',
  },
  {
    command: 'tz_resolve_manual_token',
    rustHandler: 'commands::tz_resolve_manual_token',
    upstreamCrateBinding: 'tikzarium_extensions::manual_anchors::ManualAnchorCatalog',
    purposeRu: 'Мгновенное разрешение команды LaTeX/TikZ в секцию, NamedDest и нормализованный bbox [0..1].',
    securityInvariantRu: 'Статический встроенный TOML-реестр с ограничением длины поискового запроса 256 байт.',
  },
  {
    command: 'tz_export_pdf',
    rustHandler: 'commands::tz_export_pdf',
    upstreamCrateBinding: 'std::fs::write + sha2::Sha256',
    purposeRu: 'Экспорт подтверждённого актуального PDF на диск с проверкой SHA-256 исходника и сигнатуры %PDF-.',
    securityInvariantRu: 'Запрещает экспорт устаревшего или неподтверждённого PDF-буфера при расхождении SHA-256.',
  },
  {
    command: 'tz_scan_scientific_source',
    rustHandler: 'commands::tz_scan_scientific_source',
    upstreamCrateBinding: 'tikzarium_extensions::{scientific_scan,scientific_resources}',
    purposeRu: 'Лексическое распознавание научных конструкций CP09 (PGFPlots/TableTypeset/NativePlot) и ресурсов .dat/.csv с UTF-16 диапазонами.',
    securityInvariantRu: 'Только чтение исходника без макрораскрытия, записи и запуска внешних процессов TeX.',
  },
  {
    command: 'tz_set_window_title',
    rustHandler: 'commands::tz_set_window_title',
    upstreamCrateBinding: 'tauri::Window::set_title',
    purposeRu: 'Обновление заголовка нативного окна [*] <имя_файла> — TikZarium Studio.',
    securityInvariantRu: 'Меняет только отображаемый заголовок собственного окна приложения.',
  },
  {
    command: 'tz_render_asymptote',
    rustHandler: 'commands::tz_render_asymptote',
    upstreamCrateBinding: 'tikzarium_core::AsymptoteBuildService::run + pdftoppm',
    purposeRu: 'Внешняя компиляция .asy -> PDF/PNG (v1.1.0 / ST-SCI) с явным -tex none|xelatex|lualatex.',
    securityInvariantRu: 'Внешний GPL-3+ процесс с -safe -noglobalread -noglobalwrite (не песочница ОС), без тихого отката движка.',
  },
  {
    command: 'tz_plan_scientific_literal_edit',
    rustHandler: 'commands::tz_plan_scientific_literal_edit',
    upstreamCrateBinding: 'tikzarium_extensions::scientific_scan::plan_literal_key_edit',
    purposeRu: 'Планирование минимального ревизионно-проверенного SourcePatch для безопасного литерального свойства научной конструкции.',
    securityInvariantRu: 'Отклоняет OPAQUE-макросы, неоднозначные ключи и конфликты ревизии без модификации байтов исходника.',
  },
  {
    command: 'tz_export_publication_graphic',
    rustHandler: 'commands::tz_export_publication_graphic',
    upstreamCrateBinding: 'tikzarium_core::publication_export (pdftocairo / pdftoppm)',
    purposeRu: 'Эталонный публикационный экспорт актуального PDF → векторный SVG или PNG 300/600 DPI.',
    securityInvariantRu: 'Проверяет совпадение SHA-256 исходника, запрещает симлинки, ограничивает размер (32 МиБ) и блокирует скрипты/сетевые URL в SVG.',
  },
  {
    command: 'tz_list_course_samples',
    rustHandler: 'commands::tz_list_course_samples',
    upstreamCrateBinding: 'fixtures/courses-tikz/registry.json (read-only)',
    purposeRu: 'Read-only реестр минимального множества уникальных TikZ-образцов курсов с фильтрацией по пакетам, библиотекам и выразительным средствам.',
    securityInvariantRu: 'Канонизация пути и блокировка выхода за пределы каталога fixtures/courses-tikz.',
  },
  {
    command: 'tz_inspect_data_dependencies',
    rustHandler: 'commands::tz_inspect_data_dependencies',
    upstreamCrateBinding: 'commands::inspect_data_dependencies_sync (SHA-256 read-only)',
    purposeRu: 'Read-only аудит .csv/.dat зависимостей рисунка: расчёт SHA-256, размер и проверка свежести (FRESH / STALE / UNBUILT / MISSING).',
    securityInvariantRu: 'Канонизация base_dir и каждого файла, блокировка .., абсолютных путей, управляющих символов, выхода symlink и лимит 16 МиБ.',
  },
  {
    command: 'tz_render_typst',
    rustHandler: 'commands::tz_render_typst',
    upstreamCrateBinding: 'tikzarium_core::TypstBuildService::run + pdftoppm',
    purposeRu: 'Внешняя оффлайн-компиляция .typ / CeTZ -> PDF и PNG с проверкой локального кэша @preview/cetz.',
    securityInvariantRu: 'Только локальные пакеты без сети и автоустановки; прямой argv-вызов и отмена дерева процесса.',
  },
  {
    command: 'tz_open_relative_project_file',
    rustHandler: 'commands::tz_open_relative_project_file',
    upstreamCrateBinding: 'std::fs::canonicalize + containment check',
    purposeRu: 'Безопасное открытие относительного дочернего файла проекта (например, из \\input/\\include) для перехода по диагностике.',
    securityInvariantRu: 'Строгая канонизация пути внутри каталога активного проекта, запрет .., абсолютных путей и symlink-выхода.',
  },
  {
    command: 'tz_render_plantuml',
    rustHandler: 'commands::tz_render_plantuml',
    upstreamCrateBinding: 'tikzarium_core::PlantUmlBuildService::run',
    purposeRu: 'Внешняя компиляция диаграмм UML (PlantUML) -> SVG (preview / HOSTED_GUI).',
    securityInvariantRu: 'Отключение сетевых/опасных директив (!includeurl/!pragma), без автоустановки и скрытых откатов.',
  },
  {
    command: 'tz_validate_and_export_bpmn',
    rustHandler: 'commands::tz_validate_and_export_bpmn',
    upstreamCrateBinding: 'tikzarium_core::{parse_and_validate_bpmn_xml, render_bpmn_to_svg, export_bpmn_to_standalone_tikz}',
    purposeRu: 'Нативная zero-dep валидация OMG BPMN 2.0 XML + BPMNDI и экспорт в SVG / standalone TikZ (preview / HOSTED_GUI).',
    securityInvariantRu: 'Строгий XXE/DOCTYPE-отказ, сохранность extensionElements/комментариев/CRLF и аудит безопасности SVG.',
  },
  {
    command: 'tz_parse_tikz_cst',
    rustHandler: 'commands::tz_parse_tikz_cst',
    upstreamCrateBinding: 'tikzarium_extensions::tikz_cst::parse_tikz_cst',
    purposeRu: 'Многострочный span-preserving разбор чистого TikZ в CST с изоляцией OpaqueSpanNode (Класс B) и отказом RefusedControlNode (Класс C).',
    securityInvariantRu: 'Только чтение без макрораскрытия и запуска TeX; ограничение 12 МиБ и глубина скобок 96.',
  },
  {
    command: 'tz_plan_tikz_constraint_patch',
    rustHandler: 'commands::tz_plan_tikz_constraint_patch',
    upstreamCrateBinding: 'tikzarium_extensions::tikz_cst::{plan_span_replace, plan_clean_legacy_n1}',
    purposeRu: 'Планирование минимального ревизионно-проверенного патча чистого TikZ или безопасная очистка устаревших % tikzarium:n1:.',
    securityInvariantRu: 'Проверка SHA-256 ревизии, границ UTF-8 и CRLF; никогда не повреждает соседний код или комментарии автора.',
  },
] as const;

function resolveGlobalTauriInternals(
  explicitGlobal?: Record<string, unknown>
): TauriInternalsBridge | null {
  const root =
    explicitGlobal ??
    (typeof globalThis !== 'undefined' ? (globalThis as Record<string, unknown>) : undefined);
  if (!root) return null;
  const internals = root.__TAURI_INTERNALS__ as Partial<TauriInternalsBridge> | undefined;
  if (internals && typeof internals.invoke === 'function') {
    return internals as TauriInternalsBridge;
  }
  return null;
}

export function isTauriRuntime(explicitGlobal?: Record<string, unknown>): boolean {
  return resolveGlobalTauriInternals(explicitGlobal) !== null;
}

export async function invokeTauriCommand<T>(
  cmd: string,
  args?: Record<string, unknown>,
  explicitGlobal?: Record<string, unknown>
): Promise<T> {
  const bridge = resolveGlobalTauriInternals(explicitGlobal);
  if (!bridge) {
    throw new Error(`Команда Tauri IPC '${cmd}' вызвана вне нативного окна Tauri v2.`);
  }
  return bridge.invoke<T>(cmd, args);
}

export function createAdaptiveEngineAdapter(
  apiBaseUrl = '',
  explicitGlobal?: Record<string, unknown>
): EngineAdapter {
  if (!isTauriRuntime(explicitGlobal)) {
    return createBrowserEngineAdapter(apiBaseUrl);
  }

  return {
    adapterId: 'rust-tauri-v2-ipc',
    applyPatch(source, patch, expectedDigest) {
      return applyCheckedSourcePatch(source, patch, expectedDigest);
    },
    async renderPdfUnderlay(req: PdfUnderlayRenderRequest): Promise<PdfUnderlayRenderResponse> {
      try {
        return await invokeTauriCommand<PdfUnderlayRenderResponse>(
          'tz_render_pdf_underlay',
          { req },
          explicitGlobal
        );
      } catch (err) {
        return {
          ok: false,
          revision: req.revision,
          sourceDigest: computeHexDigest(req.source),
          engine: 'svg-vector-fallback',
          engineLabelRu: 'Ошибка IPC-вызова tz_render_pdf_underlay (Tauri v2)',
          pngDataUrl: null,
          pdfBase64: null,
          pageWidthPt: 0,
          pageHeightPt: 0,
          renderMs: 0,
          objectsRendered: 0,
          hitboxes: [],
          errorRu: err instanceof Error ? err.message : String(err),
        };
      }
    },
  };
}

export async function tauriGetRuntimeInfo(
  explicitGlobal?: Record<string, unknown>
): Promise<TauriRuntimeInfo | null> {
  if (!isTauriRuntime(explicitGlobal)) return null;
  return invokeTauriCommand<TauriRuntimeInfo>('tz_runtime_info', {}, explicitGlobal);
}

export async function tauriSetWindowTitle(
  title: string,
  explicitGlobal?: Record<string, unknown>
): Promise<void> {
  if (!isTauriRuntime(explicitGlobal)) return;
  try {
    await invokeTauriCommand<void>('tz_set_window_title', { title }, explicitGlobal);
  } catch {
    // Non-fatal fallback: document.title stays updated in WebView.
  }
}

export async function tauriCancelActiveBuild(
  explicitGlobal?: Record<string, unknown>,
  target?: 'all' | 'tex' | 'asymptote' | 'typst' | 'plantuml' | 'bpmn'
): Promise<boolean> {
  if (!isTauriRuntime(explicitGlobal)) return false;
  return invokeTauriCommand<boolean>(
    'tz_cancel_active_build',
    target ? { target } : {},
    explicitGlobal
  );
}

export async function tauriDoctorEnvironment<T = unknown>(
  explicitGlobal?: Record<string, unknown>
): Promise<T> {
  return invokeTauriCommand<T>('tz_doctor_environment', {}, explicitGlobal);
}

export async function tauriPickAndOpenTexFile(
  explicitGlobal?: Record<string, unknown>,
  docId?: string
): Promise<TauriOpenedDocument | null> {
  const selected = await invokeTauriCommand<string | string[] | null>(
    'plugin:dialog|open',
    {
      options: {
        multiple: false,
        directory: false,
        title: 'Открыть рисунок LaTeX / TikZ (.tex)',
        filters: [{ name: 'Документы LaTeX / TikZ', extensions: ['tex', 'tikz'] }],
      },
    },
    explicitGlobal
  );
  const pickedPath = Array.isArray(selected) ? selected[0] : selected;
  if (!pickedPath || typeof pickedPath !== 'string') return null;
  return invokeTauriCommand<TauriOpenedDocument>(
    'tz_open_document',
    { path: pickedPath, ...(docId ? { docId } : {}) },
    explicitGlobal
  );
}

export async function tauriSaveTexDocument(
  source: string,
  existingPath: string | null,
  defaultFilename: string,
  explicitGlobal?: Record<string, unknown>,
  options?: {
    docId?: string;
    expectedBaselineSha256?: string | null;
    copyResourcesFromDir?: string | null;
    relativeResources?: string[];
  }
): Promise<TauriSavedDocument | null> {
  let targetPath = existingPath;
  if (!targetPath) {
    const picked = await invokeTauriCommand<string | null>(
      'plugin:dialog|save',
      {
        options: {
          defaultPath: defaultFilename,
          title: 'Сохранить рисунок LaTeX / TikZ (.tex)',
          filters: [{ name: 'Документы LaTeX / TikZ', extensions: ['tex', 'tikz'] }],
        },
      },
      explicitGlobal
    );
    if (!picked) return null;
    targetPath = picked;
  }
  return invokeTauriCommand<TauriSavedDocument>(
    'tz_save_document',
    {
      req: {
        path: targetPath,
        source,
        ...(options?.docId ? { docId: options.docId } : {}),
        ...(options?.expectedBaselineSha256
          ? { expectedBaselineSha256: options.expectedBaselineSha256 }
          : {}),
        ...(options?.copyResourcesFromDir
          ? { copyResourcesFromDir: options.copyResourcesFromDir }
          : {}),
        ...(options?.relativeResources && options.relativeResources.length > 0
          ? { relativeResources: options.relativeResources }
          : {}),
      },
    },
    explicitGlobal
  );
}

export async function tauriPickAndOpenAsymptoteFile(
  explicitGlobal?: Record<string, unknown>,
  docId?: string
): Promise<TauriOpenedDocument | null> {
  const selected = await invokeTauriCommand<string | string[] | null>(
    'plugin:dialog|open',
    {
      options: {
        multiple: false,
        directory: false,
        title: 'Открыть рисунок Asymptote (.asy)',
        filters: [{ name: 'Документы Asymptote (.asy)', extensions: ['asy'] }],
      },
    },
    explicitGlobal
  );
  const pickedPath = Array.isArray(selected) ? selected[0] : selected;
  if (!pickedPath || typeof pickedPath !== 'string') return null;
  return invokeTauriCommand<TauriOpenedDocument>(
    'tz_open_document',
    { path: pickedPath, ...(docId ? { docId } : {}) },
    explicitGlobal
  );
}

export async function tauriSaveAsymptoteDocument(
  source: string,
  existingPath: string | null,
  defaultFilename: string,
  explicitGlobal?: Record<string, unknown>,
  options?: { docId?: string; expectedBaselineSha256?: string | null }
): Promise<TauriSavedDocument | null> {
  let targetPath = existingPath;
  if (!targetPath) {
    const picked = await invokeTauriCommand<string | null>(
      'plugin:dialog|save',
      {
        options: {
          defaultPath: defaultFilename,
          title: 'Сохранить рисунок Asymptote (.asy)',
          filters: [{ name: 'Документы Asymptote (.asy)', extensions: ['asy'] }],
        },
      },
      explicitGlobal
    );
    if (!picked) return null;
    targetPath = picked;
  }
  return invokeTauriCommand<TauriSavedDocument>(
    'tz_save_document',
    {
      req: {
        path: targetPath,
        source,
        ...(options?.docId ? { docId: options.docId } : {}),
        ...(options?.expectedBaselineSha256
          ? { expectedBaselineSha256: options.expectedBaselineSha256 }
          : {}),
      },
    },
    explicitGlobal
  );
}

export async function tauriReloadTexDocument(
  path: string,
  docId?: string,
  explicitGlobal?: Record<string, unknown>
): Promise<TauriOpenedDocument> {
  return invokeTauriCommand<TauriOpenedDocument>(
    'tz_open_document',
    { path, ...(docId ? { docId } : {}) },
    explicitGlobal
  );
}

export async function tauriCloseTexDocument(
  docId: string,
  explicitGlobal?: Record<string, unknown>
): Promise<boolean> {
  if (!isTauriRuntime(explicitGlobal)) return false;
  return invokeTauriCommand<boolean>('tz_close_document', { docId }, explicitGlobal);
}

export async function tauriRenderLocalManualPage(
  filename: string,
  page: number,
  explicitGlobal?: Record<string, unknown>
): Promise<TauriManualPageRaster | null> {
  if (!isTauriRuntime(explicitGlobal)) return null;
  return invokeTauriCommand<TauriManualPageRaster>(
    'tz_render_manual_page',
    { filename, page },
    explicitGlobal
  );
}

export async function subscribeTauriExternalFileChanges(
  onExternalChange: (payload: {
    docId?: string;
    filename: string;
    path: string;
    diskSource: string;
    externalEditor: string;
  }) => void,
  explicitGlobal?: Record<string, unknown>
): Promise<() => void> {
  const bridge = resolveGlobalTauriInternals(explicitGlobal);
  if (!bridge || typeof bridge.transformCallback !== 'function') {
    return () => {};
  }

  const handlerId = bridge.transformCallback((rawEvent: unknown) => {
    const wrapper = rawEvent as { payload?: Record<string, unknown> } | null;
    const p = wrapper?.payload;
    if (p && typeof p.filename === 'string' && typeof p.diskSource === 'string') {
      onExternalChange({
        ...(typeof p.docId === 'string' ? { docId: p.docId } : {}),
        filename: p.filename,
        path: typeof p.path === 'string' ? p.path : p.filename,
        diskSource: p.diskSource,
        externalEditor:
          typeof p.externalEditor === 'string'
            ? p.externalEditor
            : 'Внешний редактор ОС (Tauri v2 notify)',
      });
    }
  });

  const eventId = await bridge.invoke<number>('plugin:event|listen', {
    event: 'tz://external-file-change',
    target: { kind: 'Any' },
    handler: handlerId,
  });

  return () => {
    void bridge.invoke('plugin:event|unlisten', {
      event: 'tz://external-file-change',
      eventId,
    });
  };
}

/** Actual async Rust command. The synchronous adapter method is preview-only. */
export async function tauriApplyCheckedSourcePatch(
  source: string, patch: SourcePatchSpan, expectedDigest: string,
  explicitGlobal?: Record<string, unknown>
): Promise<CheckedSourcePatchResult> {
  return invokeTauriCommand<CheckedSourcePatchResult>('tz_apply_checked_patch',
    { source, patch, expectedDigest }, explicitGlobal);
}

/** Exports an authoritative current PDF after verifying source SHA-256 match and user Save dialog selection. */
export async function tauriExportAuthoritativePdf(
  pdfBase64: string,
  defaultPdfFilename: string,
  expectedSourceSha256: string,
  builtSourceSha256: string,
  explicitGlobal?: Record<string, unknown>,
  recheck?: {
    isCurrent: () => boolean;
    dataEvidence?: { baseDir: string | null; builtHashes: Record<string, string> };
    buildReceiptId?: string;
  }
): Promise<TauriExportPdfResult | null> {
  if (!pdfBase64.trim() || !expectedSourceSha256 || expectedSourceSha256 !== builtSourceSha256) {
    throw new Error('Экспорт PDF заблокирован: артефакт отсутствует или устарел для текущей ревизии исходника.');
  }
  const picked = await invokeTauriCommand<string | null>(
    'plugin:dialog|save',
    {
      options: {
        defaultPath: defaultPdfFilename,
        title: 'Экспортировать актуальный PDF',
        filters: [{ name: 'Документ PDF', extensions: ['pdf'] }],
      },
    },
    explicitGlobal
  );
  if (!picked) return null;
  if (recheck && !recheck.isCurrent()) {
    throw new Error('Экспорт PDF отклонён: документ или его ревизия изменились.');
  }
  return invokeTauriCommand<TauriExportPdfResult>(
    'tz_export_pdf',
    {
      destinationPath: picked,
      pdfBase64,
      expectedSourceSha256,
      builtSourceSha256,
      ...(recheck?.dataEvidence ? { dataEvidence: recheck.dataEvidence } : {}),
      ...(recheck?.buildReceiptId ? { buildReceiptId: recheck.buildReceiptId } : {}),
    },
    explicitGlobal
  );
}

type TexGraphicExportCheck = { isCurrent: () => boolean; buildReceiptId: string };

/** Exports an authoritative current PDF's first page as safe vector SVG via Poppler `pdftocairo`. */
export async function tauriExportAuthoritativeSvg(
  pdfBase64: string,
  defaultSvgFilename: string,
  expectedSourceSha256: string,
  builtSourceSha256: string,
  explicitGlobal?: Record<string, unknown>,
  recheck?: TexGraphicExportCheck,
): Promise<TauriExportGraphicResult | null> {
  if (!pdfBase64.trim() || !expectedSourceSha256 || expectedSourceSha256 !== builtSourceSha256) {
    throw new Error('Экспорт SVG заблокирован: PDF отсутствует или устарел для текущей ревизии исходника.');
  }
  const picked = await invokeTauriCommand<string | null>(
    'plugin:dialog|save',
    {
      options: {
        defaultPath: defaultSvgFilename,
        title: 'Экспортировать эталонный векторный SVG',
        filters: [{ name: 'Векторная графика SVG', extensions: ['svg'] }],
      },
    },
    explicitGlobal
  );
  if (!picked) return null;
  if (recheck && !recheck.isCurrent()) {
    throw new Error('Экспорт SVG отклонён: документ или его ревизия изменились.');
  }
  return invokeTauriCommand<TauriExportGraphicResult>(
    'tz_export_publication_graphic',
    {
      req: {
        destinationPath: picked,
        pdfBase64,
        format: 'svg',
        dpi: null,
        expectedSourceSha256,
        builtSourceSha256,
        ...(recheck ? { buildReceiptId: recheck.buildReceiptId } : {}),
      },
    },
    explicitGlobal
  );
}

/** Exports an authoritative current PDF's first page as high-DPI PNG via Poppler `pdftoppm`. */
export async function tauriExportAuthoritativePng(
  pdfBase64: string,
  defaultPngFilename: string,
  dpi: 300 | 600,
  expectedSourceSha256: string,
  builtSourceSha256: string,
  explicitGlobal?: Record<string, unknown>,
  recheck?: TexGraphicExportCheck,
): Promise<TauriExportGraphicResult | null> {
  if (!pdfBase64.trim() || !expectedSourceSha256 || expectedSourceSha256 !== builtSourceSha256) {
    throw new Error('Экспорт PNG заблокирован: PDF отсутствует или устарел для текущей ревизии исходника.');
  }
  const picked = await invokeTauriCommand<string | null>(
    'plugin:dialog|save',
    {
      options: {
        defaultPath: defaultPngFilename,
        title: `Экспортировать эталонный PNG (${dpi} DPI)`,
        filters: [{ name: 'Изображение PNG', extensions: ['png'] }],
      },
    },
    explicitGlobal
  );
  if (!picked) return null;
  if (recheck && !recheck.isCurrent()) {
    throw new Error('Экспорт PNG отклонён: документ или его ревизия изменились.');
  }
  return invokeTauriCommand<TauriExportGraphicResult>(
    'tz_export_publication_graphic',
    {
      req: {
        destinationPath: picked,
        pdfBase64,
        format: 'png',
        dpi,
        expectedSourceSha256,
        builtSourceSha256,
        ...(recheck ? { buildReceiptId: recheck.buildReceiptId } : {}),
      },
    },
    explicitGlobal
  );
}

export async function tauriScanScientificSource(
  source: string,
  revision: number,
  explicitGlobal?: Record<string, unknown>
): Promise<TauriScientificScanResponse> {
  return invokeTauriCommand<TauriScientificScanResponse>(
    'tz_scan_scientific_source',
    { source, revision },
    explicitGlobal
  );
}

export async function tauriPickAndOpenTypstFile(
  explicitGlobal?: Record<string, unknown>,
  docId?: string
): Promise<TauriOpenedDocument | null> {
  const selected = await invokeTauriCommand<string | string[] | null>(
    'plugin:dialog|open',
    {
      options: {
        multiple: false,
        directory: false,
        title: 'Открыть документ Typst / CeTZ (.typ)',
        filters: [{ name: 'Документы Typst', extensions: ['typ'] }],
      },
    },
    explicitGlobal
  );
  const pickedPath = Array.isArray(selected) ? selected[0] : selected;
  if (!pickedPath || typeof pickedPath !== 'string') return null;
  return invokeTauriCommand<TauriOpenedDocument>(
    'tz_open_document',
    { path: pickedPath, ...(docId ? { docId } : {}) },
    explicitGlobal
  );
}

export async function tauriSaveTypstDocument(
  source: string,
  existingPath: string | null,
  defaultFilename: string,
  explicitGlobal?: Record<string, unknown>,
  options?: { docId?: string; expectedBaselineSha256?: string | null }
): Promise<TauriSavedDocument | null> {
  let targetPath = existingPath;
  if (!targetPath) {
    const picked = await invokeTauriCommand<string | null>(
      'plugin:dialog|save',
      {
        options: {
          defaultPath: defaultFilename,
          title: 'Сохранить документ Typst / CeTZ (.typ)',
          filters: [{ name: 'Документы Typst', extensions: ['typ'] }],
        },
      },
      explicitGlobal
    );
    if (!picked) return null;
    targetPath = picked;
  }
  return invokeTauriCommand<TauriSavedDocument>(
    'tz_save_document',
    {
      req: {
        path: targetPath,
        source,
        ...(options?.docId ? { docId: options.docId } : {}),
        ...(options?.expectedBaselineSha256
          ? { expectedBaselineSha256: options.expectedBaselineSha256 }
          : {}),
      },
    },
    explicitGlobal
  );
}

export async function tauriRenderTypst(
  req: TauriTypstRenderRequest,
  explicitGlobal?: Record<string, unknown>
): Promise<PdfUnderlayRenderResponse> {
  if (!isTauriRuntime(explicitGlobal)) {
    return {
      ok: false,
      revision: req.revision,
      sourceDigest: computeHexDigest(req.source),
      engine: 'typst',
      engineLabelRu: 'Typst недоступен в браузерном режиме',
      pngDataUrl: null,
      pdfBase64: null,
      pageWidthPt: 0,
      pageHeightPt: 0,
      renderMs: 0,
      objectsRendered: 0,
      hitboxes: [],
      errorRu: 'Компиляция Typst / CeTZ (.typ) поддерживается только в нативном окне Tauri v2.',
    };
  }
  try {
    return await invokeTauriCommand<PdfUnderlayRenderResponse>(
      'tz_render_typst',
      { req },
      explicitGlobal
    );
  } catch (err) {
    return {
      ok: false,
      revision: req.revision,
      sourceDigest: computeHexDigest(req.source),
      engine: 'typst',
      engineLabelRu: 'Ошибка IPC-вызова tz_render_typst (Tauri v2)',
      pngDataUrl: null,
      pdfBase64: null,
      pageWidthPt: 0,
      pageHeightPt: 0,
      renderMs: 0,
      objectsRendered: 0,
      hitboxes: [],
      errorRu: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function tauriRenderAsymptote(
  req: TauriAsymptoteRenderRequest,
  explicitGlobal?: Record<string, unknown>
): Promise<PdfUnderlayRenderResponse> {
  if (!isTauriRuntime(explicitGlobal)) {
    return {
      ok: false,
      revision: req.revision,
      sourceDigest: computeHexDigest(req.source),
      engine: 'asymptote',
      engineLabelRu: 'Asymptote недоступен в браузерном режиме',
      pngDataUrl: null,
      pdfBase64: null,
      pageWidthPt: 0,
      pageHeightPt: 0,
      renderMs: 0,
      objectsRendered: 0,
      hitboxes: [],
      errorRu: 'Компиляция Asymptote (.asy) поддерживается только в нативном окне Tauri v2.',
    };
  }
  try {
    return await invokeTauriCommand<PdfUnderlayRenderResponse>(
      'tz_render_asymptote',
      { req },
      explicitGlobal
    );
  } catch (err) {
    return {
      ok: false,
      revision: req.revision,
      sourceDigest: computeHexDigest(req.source),
      engine: 'asymptote',
      engineLabelRu: 'Ошибка IPC-вызова tz_render_asymptote (Tauri v2)',
      pngDataUrl: null,
      pdfBase64: null,
      pageWidthPt: 0,
      pageHeightPt: 0,
      renderMs: 0,
      objectsRendered: 0,
      hitboxes: [],
      errorRu: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface CourseSampleInfo {
  id: string;
  course: string;
  tier: string;
  sourceFile: string;
  samplePath: string;
  absPath: string;
  category: string;
  packages: string[];
  tikzLibraries: string[];
  pgfplotsLibraries: string[];
  dataDependencies: string[];
  lineCount: number;
  bytes: number;
  compileStatus: string;
}

export interface CourseSamplesCatalog {
  available: boolean;
  rootDir: string | null;
  totalCount: number;
  samples: CourseSampleInfo[];
  errorRu: string | null;
}

export async function tauriListCourseSamples(
  explicitGlobal?: Record<string, unknown>
): Promise<CourseSamplesCatalog> {
  if (!isTauriRuntime(explicitGlobal)) {
    return {
      available: false,
      rootDir: null,
      totalCount: 0,
      samples: [],
      errorRu: 'Каталог образцов курсов доступен только в нативном приложении Tauri v2.',
    };
  }
  return invokeTauriCommand<CourseSamplesCatalog>('tz_list_course_samples', {}, explicitGlobal);
}

export async function tauriOpenCourseSampleFile(
  absPath: string,
  docId?: string,
  explicitGlobal?: Record<string, unknown>
): Promise<TauriOpenedDocument> {
  return invokeTauriCommand<TauriOpenedDocument>(
    'tz_open_document',
    { path: absPath, ...(docId ? { docId } : {}) },
    explicitGlobal
  );
}

export type TauriDataDependencyStatus =
  | 'FRESH'
  | 'STALE'
  | 'UNBUILT'
  | 'MISSING'
  | 'UNSAFE_PATH'
  | 'NO_BASE_DIR'
  | 'TOO_LARGE';

export interface TauriDataDependencyStatusDto {
  path: string;
  status: TauriDataDependencyStatus;
  bytes: number | null;
  sha256: string | null;
  builtSha256: string | null;
  modifiedUnixMs: number | null;
  detailRu: string;
}

export interface TauriInspectDataDependenciesRequest {
  baseDir: string | null;
  paths: string[];
  builtHashes?: Record<string, string>;
}

export interface TauriInspectDataDependenciesResponse {
  baseDir: string | null;
  checkedAt: string;
  hasStale: boolean;
  items: TauriDataDependencyStatusDto[];
}

export async function tauriInspectDataDependencies(
  request: TauriInspectDataDependenciesRequest,
  explicitGlobal?: Record<string, unknown>
): Promise<TauriInspectDataDependenciesResponse> {
  if (!isTauriRuntime(explicitGlobal)) {
    return {
      baseDir: request.baseDir,
      checkedAt: new Date().toISOString(),
      hasStale: false,
      items: request.paths.map((p) => ({
        path: p,
        status: 'NO_BASE_DIR',
        bytes: null,
        sha256: null,
        builtSha256: request.builtHashes?.[p] ?? null,
        modifiedUnixMs: null,
        detailRu: 'Проверка SHA-256 на диске доступна только в нативном приложении Tauri v2.',
      })),
    };
  }
  return invokeTauriCommand<TauriInspectDataDependenciesResponse>(
    'tz_inspect_data_dependencies',
    {
      request: {
        baseDir: request.baseDir,
        paths: request.paths,
        builtHashes: request.builtHashes ?? {},
      },
    },
    explicitGlobal
  );
}

export async function tauriPlanScientificLiteralEdit(
  request: TauriScientificLiteralEditRequest,
  explicitGlobal?: Record<string, unknown>
): Promise<TauriScientificLiteralPatchResponse> {
  return invokeTauriCommand<TauriScientificLiteralPatchResponse>(
    'tz_plan_scientific_literal_edit',
    {
      req: {
        source: request.source,
        revision: request.revision,
        instanceIndex: request.instanceIndex,
        key: request.key,
        expectedOld: request.expectedOld,
        replacement: request.replacement,
      },
    },
    explicitGlobal
  );
}

// ============================================================================
// Phase Ф1C/Ф2/Ф3: Child File Open (SC-DATA-005), PlantUML (ST-UML), BPMN 2.0 (ST-BPMN)
// ============================================================================

export async function tauriOpenRelativeProjectFile(
  baseDocPath: string,
  relativePath: string,
  docId?: string,
  explicitGlobal?: Record<string, unknown>
): Promise<TauriOpenedDocument> {
  return invokeTauriCommand<TauriOpenedDocument>(
    'tz_open_relative_project_file',
    { baseDocPath, relativePath, docId: docId ?? null },
    explicitGlobal
  );
}

export interface TauriPlantUmlRenderRequest {
  source: string;
  revision: number;
}

export interface TauriPlantUmlRenderResponse {
  ok: boolean;
  revision: number;
  sourceDigest: string;
  svgDataUrl: string | null;
  svgMarkup: string | null;
  engineLabelRu: string;
  renderMs: number;
  diagnostics: Array<{
    file: string | null;
    line: number | null;
    severity: 'error' | 'warning';
    message: string;
  }>;
  errorRu: string | null;
}

export async function tauriRenderPlantUml(
  request: TauriPlantUmlRenderRequest,
  explicitGlobal?: Record<string, unknown>
): Promise<TauriPlantUmlRenderResponse> {
  if (!isTauriRuntime(explicitGlobal)) {
    return {
      ok: false,
      revision: request.revision,
      sourceDigest: computeHexDigest(request.source),
      svgDataUrl: null,
      svgMarkup: null,
      engineLabelRu: 'PlantUML недоступен в браузере',
      renderMs: 0,
      diagnostics: [],
      errorRu: 'Рендеринг PlantUML (.puml) доступен только в нативном окне Tauri v2.',
    };
  }
  return invokeTauriCommand<TauriPlantUmlRenderResponse>(
    'tz_render_plantuml',
    { req: request },
    explicitGlobal
  );
}

export interface TauriBpmnValidateExportRequest {
  xml: string;
  revision: number;
  compilePdf?: boolean;
  dpi?: number;
}

export interface TauriBpmnDiagnosticDto {
  code: string;
  severity: 'error' | 'warning';
  elementId: string | null;
  line: number;
  messageRu: string;
}

export interface TauriBpmnValidateExportResponse {
  ok: boolean;
  revision: number;
  sourceDigest: string;
  nodeCount: number;
  flowCount: number;
  participantCount: number;
  extensionElementsCount: number;
  diagnostics: TauriBpmnDiagnosticDto[];
  svgMarkup: string | null;
  tikzSource: string | null;
  pdfBase64: string | null;
  pngDataUrl: string | null;
  renderMs: number;
  errorRu: string | null;
}

export async function tauriValidateAndExportBpmn(
  request: TauriBpmnValidateExportRequest,
  explicitGlobal?: Record<string, unknown>
): Promise<TauriBpmnValidateExportResponse> {
  if (!isTauriRuntime(explicitGlobal)) {
    return {
      ok: false,
      revision: request.revision,
      sourceDigest: computeHexDigest(request.xml),
      nodeCount: 0,
      flowCount: 0,
      participantCount: 0,
      extensionElementsCount: 0,
      diagnostics: [],
      svgMarkup: null,
      tikzSource: null,
      pdfBase64: null,
      pngDataUrl: null,
      renderMs: 0,
      errorRu: 'Нативная проверка/экспорт PDF BPMN доступны в окне Tauri v2.',
    };
  }
  return invokeTauriCommand<TauriBpmnValidateExportResponse>(
    'tz_validate_and_export_bpmn',
    { req: request },
    explicitGlobal
  );
}

export interface TauriCstSpanUtf16Dto {
  start: number;
  end: number;
  lineStart: number;
  lineEnd: number;
}

export interface TauriCstPreambleItemDto {
  id: number;
  kind: string;
  span: TauriCstSpanUtf16Dto;
  optionsSpan: TauriCstSpanUtf16Dto | null;
  argSpan: TauriCstSpanUtf16Dto | null;
  name: string | null;
}

export interface TauriCstStatementSummaryDto {
  id: number;
  kind: string;
  span: TauriCstSpanUtf16Dto;
  decidability: string;
  rawCommand: string;
  legacyN1Span: TauriCstSpanUtf16Dto | null;
  children: TauriCstStatementSummaryDto[];
}

export interface TauriCstPictureDto {
  id: number;
  span: TauriCstSpanUtf16Dto;
  optionsSpan: TauriCstSpanUtf16Dto | null;
  statements: TauriCstStatementSummaryDto[];
}

export interface TauriCstDocumentDto {
  revision: number;
  sourceSha256: string;
  byteLen: number;
  utf16Len: number;
  lineEnding: string;
  preamble: TauriCstPreambleItemDto[];
  pictures: TauriCstPictureDto[];
  opaqueCount: number;
  refusedCount: number;
  legacyN1Count: number;
}

export interface TauriParseTikzCstResponse {
  ok: boolean;
  document: TauriCstDocumentDto | null;
  errorRu: string | null;
}

export interface TauriPlanTikzConstraintPatchRequest {
  source: string;
  revision: number;
  expectedSha256: string;
  mode: 'clean_legacy_n1' | 'span_replace';
  startByte?: number;
  endByte?: number;
  startOffset?: number;
  endOffset?: number;
  replacement?: string;
  descriptionRu?: string;
}

export interface TauriCstPatchEditDto {
  startOffset: number;
  endOffset: number;
  startByte: number;
  endByte: number;
  expectedOld: string;
  replacement: string;
  descriptionRu: string;
}

export interface TauriCstPatchPlanResponse {
  ok: boolean;
  sourceRevision: number;
  beforeSha256: string;
  edits: TauriCstPatchEditDto[];
  refusalRu: string | null;
}

/** Invokes the native Rust Clean-TikZ CST parser returning camelCase UTF-16 spans. */
export async function tauriParseTikzCst(
  source: string,
  revision: number,
  explicitGlobal?: Record<string, unknown>
): Promise<TauriParseTikzCstResponse> {
  if (!isTauriRuntime(explicitGlobal)) {
    return {
      ok: false,
      document: null,
      errorRu: 'Нативный Rust CST-парсер доступен только в окне Tauri v2.',
    };
  }
  return invokeTauriCommand<TauriParseTikzCstResponse>(
    'tz_parse_tikz_cst',
    { source, revision },
    explicitGlobal
  );
}

/** Invokes the native Rust CST constraint patch planner (clean_legacy_n1 / span_replace). */
export async function tauriPlanTikzConstraintPatch(
  request: TauriPlanTikzConstraintPatchRequest,
  explicitGlobal?: Record<string, unknown>
): Promise<TauriCstPatchPlanResponse> {
  if (!isTauriRuntime(explicitGlobal)) {
    return {
      ok: false,
      sourceRevision: request.revision,
      beforeSha256: computeHexDigest(request.source),
      edits: [],
      refusalRu: 'Нативный Rust CST-патчер доступен только в окне Tauri v2.',
    };
  }
  return invokeTauriCommand<TauriCstPatchPlanResponse>(
    'tz_plan_tikz_constraint_patch',
    { req: request },
    explicitGlobal
  );
}
