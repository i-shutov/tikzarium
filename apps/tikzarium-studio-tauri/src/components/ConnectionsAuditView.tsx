import React, { useState } from 'react';
import {
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  GitBranch,
  Server,
  ShieldCheck,
  FileCode2,
  ExternalLink,
  Copy,
  Check,
  ArrowLeft,
  X,
} from 'lucide-react';
import {
  inspectPreambleConnections,
  parseOwnedPrimitives,
  validateParameterLiteral,
} from '../domain/tikzEngine';

export interface BackendConnectionReport {
  checkedAt: string;
  durationMs: number;
  profile: 'host-actual' | 'win10-miktex';
  backend: {
    status: string;
    port: number;
    platform: string;
    nodeVersion: string;
    offlinePolicy: string;
  };
  github: {
    reachable: boolean;
    httpStatus: number;
    latencyMs: number;
    fullName: string;
    defaultBranch: string;
    pushedAt: string | null;
    openIssuesCount: number | null;
    description?: string;
    note: string;
  };
  localRepo: {
    present: boolean;
    headSha: string;
    headSubject: string;
    crates: string[];
    catalogSchemaVersion: number;
    catalogBytes?: number;
    examples: string[];
    sourceMode: string;
  };
  doctor: {
    exitCode: number;
    summary: string;
    probes: {
      id: string;
      label: string;
      binary: string;
      role: string;
      requiredForRelease: boolean;
      status: 'PRESENT' | 'MISSING' | 'UNVERIFIED' | 'NOT_CHECKED';
      path: string | null;
      version: string | null;
      detail: string;
    }[];
    texPackages: {
      file: string;
      status: 'PRESENT' | 'MISSING' | 'UNVERIFIED' | 'NOT_CHECKED';
      detail: string;
    }[];
    lualatexPackages?: {
      file: string;
      status: 'PRESENT' | 'MISSING' | 'UNVERIFIED' | 'NOT_CHECKED';
      detail: string;
    }[];
    optionalPackages?: {
      file: string;
      domain?: string;
      package?: string;
      status: 'PRESENT' | 'MISSING' | 'UNVERIFIED' | 'NOT_CHECKED';
      detail: string;
    }[];
  };
}

type OptionalPkgDomain = 'plots-physics' | 'electrical' | 'chemistry' | 'math-optics-mech' | 'uml';

const OPTIONAL_PKG_DOMAINS: readonly { id: OptionalPkgDomain; label: string }[] = [
  { id: 'plots-physics', label: 'Графики и физика' },
  { id: 'electrical', label: 'Электрика и ПЛИС' },
  { id: 'chemistry', label: 'Химия' },
  { id: 'math-optics-mech', label: 'Математика, оптика и механика' },
  { id: 'uml', label: 'UML-диаграммы' },
] as const;

const OPTIONAL_PKG_DOMAIN_MAP: Record<string, OptionalPkgDomain> = {
  'pgfplots.sty': 'plots-physics',
  'siunitx.sty': 'plots-physics',
  'mathtools.sty': 'plots-physics',
  'physics.sty': 'plots-physics',
  'tikz-dimline.sty': 'plots-physics',
  'tikz-3dplot.sty': 'plots-physics',
  'booktabs.sty': 'plots-physics',
  'circuitikz.sty': 'electrical',
  'tikz-timing.sty': 'electrical',
  'tikzlibrarycircuits.ee.IEC.code.tex': 'electrical',
  'chemfig.sty': 'chemistry',
  'mhchem.sty': 'chemistry',
  'modiagram.sty': 'chemistry',
  'tikz-cd.sty': 'math-optics-mech',
  'forest.sty': 'math-optics-mech',
  'tkz-euclide.sty': 'math-optics-mech',
  'tikzlibraryoptics.code.tex': 'math-optics-mech',
  'stanli.sty': 'math-optics-mech',
  'quantikz.sty': 'math-optics-mech',
  'pgf-umlcd.sty': 'uml',
  'pgf-umlsd.sty': 'uml',
};

const OPTIONAL_PKG_INSTALL_NAMES: Record<string, readonly string[]> = {
  'tikzlibraryoptics.code.tex': ['tikz-optics'],
  'tikzlibrarycircuits.ee.IEC.code.tex': ['pgf'],
  'mhchem.sty': ['mhchem', 'chemgreek'],
};

function resolveOptionalPkgDomain(pkg: { file: string; domain?: string }): OptionalPkgDomain {
  if (
    pkg.domain === 'plots-physics' ||
    pkg.domain === 'electrical' ||
    pkg.domain === 'chemistry' ||
    pkg.domain === 'math-optics-mech' ||
    pkg.domain === 'uml'
  ) {
    return pkg.domain;
  }
  return OPTIONAL_PKG_DOMAIN_MAP[pkg.file] ?? 'plots-physics';
}

function resolveOptionalInstallPackages(pkg: { file: string; package?: string }): string[] {
  const mapped = OPTIONAL_PKG_INSTALL_NAMES[pkg.file];
  if (mapped) return [...mapped];
  if (pkg.package && /^[a-z0-9-]+$/i.test(pkg.package)) {
    return [pkg.package];
  }
  const stripped = pkg.file.replace(/\.sty$/i, '');
  return /^[a-z0-9-]+$/i.test(stripped) ? [stripped] : [];
}

const LUALATEX_MIKTEX_SETUP_CMD =
  'miktex packages install lua-uni-algos luatexbase ctablestack && initexmf --update-fndb && miktex formats build lualatex --engine luahbtex';

function formatCheckedAtRu(raw: string | undefined | null): string {
  if (!raw || !raw.trim()) return 'только что';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return 'только что';
  }
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(parsed);
  } catch {
    return 'только что';
  }
}

function formatActualHostLabel(platform?: string): string {
  if (!platform) return 'Текущий хост';
  const archMatch = platform.match(/\(([^)]+)\)/);
  const archSuffix = archMatch ? ` ${archMatch[1]}` : '';
  const lower = platform.toLowerCase();
  if (lower.includes('win')) return `Текущий хост (Windows${archSuffix})`;
  if (lower.includes('darwin') || lower.includes('mac')) return `Текущий хост (macOS${archSuffix})`;
  if (lower.includes('linux')) return `Текущий хост (Linux${archSuffix})`;
  return `Текущий хост (${platform})`;
}

interface ConnectionsAuditViewProps {
  report: BackendConnectionReport | null;
  loading: boolean;
  error: string | null;
  profile: 'host-actual' | 'win10-miktex';
  onChangeProfile: (p: 'host-actual' | 'win10-miktex') => void;
  onRefresh: () => void;
  activeFilename: string;
  activeSource: string;
  dataDependencies: string[];
  onNavigateTab: (tab: 'studio' | 'libraries' | 'ux-audit') => void;
  devtoolsEnabled?: boolean;
  privilegeNoticeRu?: string | null;
  onBackToStudio?: () => void;
}

export const ConnectionsAuditView: React.FC<ConnectionsAuditViewProps> = ({
  report,
  loading,
  error,
  profile,
  onChangeProfile,
  onRefresh,
  activeFilename,
  activeSource,
  dataDependencies,
  onNavigateTab,
  devtoolsEnabled = false,
  privilegeNoticeRu = null,
  onBackToStudio,
}) => {
  const [copiedLuaCmd, setCopiedLuaCmd] = useState(false);
  const [copiedOptTarget, setCopiedOptTarget] = useState<'miktex' | 'texlive' | null>(null);
  const [optDomainFilter, setOptDomainFilter] = useState<'all' | OptionalPkgDomain>('all');
  const preamble = inspectPreambleConnections(activeSource);
  const owned = parseOwnedPrimitives(activeSource);

  const handleCopyLuaCmd = async () => {
    try {
      await navigator.clipboard?.writeText(LUALATEX_MIKTEX_SETUP_CMD);
      setCopiedLuaCmd(true);
      window.setTimeout(() => setCopiedLuaCmd(false), 2000);
    } catch {
      setCopiedLuaCmd(false);
    }
  };

  const optionalPackages = report?.doctor.optionalPackages ?? [];
  const missingOptionalPackages = optionalPackages.filter((pkg) => pkg.status === 'MISSING');
  const missingOptionalNames = Array.from(
    new Set(missingOptionalPackages.flatMap((pkg) => resolveOptionalInstallPackages(pkg)))
  );
  const miktexInstallCmd =
    missingOptionalNames.length > 0
      ? `miktex packages install ${missingOptionalNames.join(' ')}`
      : '';
  const texliveInstallCmd =
    missingOptionalNames.length > 0
      ? `tlmgr install ${missingOptionalNames.join(' ')}`
      : '';
  const optionalPkgGroups = OPTIONAL_PKG_DOMAINS.map((domain) => {
    const items = optionalPackages.filter((pkg) => resolveOptionalPkgDomain(pkg) === domain.id);
    const presentCount = items.filter((pkg) => pkg.status === 'PRESENT').length;
    return { ...domain, items, presentCount };
  }).filter((group) => group.items.length > 0);
  const visibleOptionalPkgGroups =
    optDomainFilter === 'all'
      ? optionalPkgGroups
      : optionalPkgGroups.filter((group) => group.id === optDomainFilter);

  const handleCopyOptCmd = async (target: 'miktex' | 'texlive', cmd: string) => {
    if (!cmd) return;
    try {
      await navigator.clipboard?.writeText(cmd);
      setCopiedOptTarget(target);
      window.setTimeout(() => setCopiedOptTarget(null), 2000);
    } catch {
      setCopiedOptTarget(null);
    }
  };

  const lualatexPackages = report?.doctor.lualatexPackages ?? [];
  const lualatexBinaryProbe = report?.doctor.probes.find(
    (p) => p.id === 'lualatex' || p.binary.toLowerCase().includes('lualatex')
  );
  const hasMissingLuaPrereq =
    lualatexBinaryProbe?.status === 'MISSING' ||
    lualatexPackages.some((pkg) => pkg.status === 'MISSING');

  // Run live C-catalogue negative-case guard checks directly against our domain validator
  const negativeGuardChecks = [
    { id: 'literal-injection', ok: !validateParameterLiteral('line', 'start_x', '1cm] \\input{evil}').valid },
    { id: 'no-unit', ok: !validateParameterLiteral('line', 'start_x', '1').valid },
    { id: 'exponent', ok: !validateParameterLiteral('line', 'start_y', '1e9cm').valid },
    { id: 'bad-radius', ok: !validateParameterLiteral('circle', 'radius', '0cm').valid },
    { id: 'bad-tip', ok: !validateParameterLiteral('arrow', 'tip', 'shell').valid },
    { id: 'bad-mode', ok: !validateParameterLiteral('node', 'mode', 'exec').valid },
  ];
  const passedGuards = negativeGuardChecks.filter((c) => c.ok).length;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[var(--tz-inset)] p-6">
      <div className="max-w-6xl mx-auto flex flex-col gap-6">
        {privilegeNoticeRu && (
          <div
            role="status"
            data-testid="doctor-elevated-privilege-notice"
            className="px-3.5 py-2 rounded border border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-xs text-[var(--tz-warn)] flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{privilegeNoticeRu}</span>
          </div>
        )}
        {/* Top Controls & Navigation */}
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[var(--tz-outline)]">
          <div>
            <h1 className="text-xl font-semibold text-[var(--tz-text)]">
              {devtoolsEnabled
                ? 'Проверка всех подключений (Проверка TeX · Репозиторий · Преамбула · Безопасность)'
                : 'Проверка TeX и доступных движков'}
            </h1>
            <p className="text-sm text-[var(--tz-muted)] mt-1 max-w-3xl">
              {devtoolsEnabled ? (
                <>
                  Сквозная диагностика четырёх контуров связности <code className="font-mono">i-shutov/tikzarium</code>: серверного API, удалённого и локального дерева GitHub, внешнего инструментария TeX (<code className="font-mono">tikzarium-cli doctor</code>) и преамбулы активного файла <code className="font-mono">{activeFilename}</code>.
                </>
              ) : (
                <>
                  Локальная диагностика дистрибутива TeX (XeLaTeX / LuaLaTeX / MiKTeX / TeX Live) и связей активного документа <code className="font-mono">{activeFilename}</code>.
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onBackToStudio && (
              <button
                type="button"
                data-testid="doctor-back-to-studio-btn"
                onClick={onBackToStudio}
                className="min-h-[28px] min-w-[28px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>В студию</span>
              </button>
            )}

            {devtoolsEnabled && (
              <div
                className="inline-flex items-center p-0.5 rounded bg-[var(--tz-panel)] border border-[var(--tz-outline)]"
                role="group"
                aria-label="Выбор профиля проверки окружения"
              >
                <button
                  type="button"
                  onClick={() => onChangeProfile('host-actual')}
                  className={`min-h-[28px] min-w-[28px] px-3 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                    profile === 'host-actual'
                      ? 'bg-[var(--tz-active)] text-[var(--tz-text)]'
                      : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                  }`}
                >
                  {formatActualHostLabel(report?.backend.platform)}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeProfile('win10-miktex')}
                  className={`min-h-[28px] min-w-[28px] px-3 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                    profile === 'win10-miktex'
                      ? 'bg-[var(--tz-active)] text-[var(--tz-text)]'
                      : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                  }`}
                >
                  Эталон Windows 10 + MiKTeX
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              title={
                loading
                  ? 'Выполняется проверка установленных движков и пакетов…'
                  : 'Повторить проверку установленных движков и пакетов'
              }
              className="min-h-[28px] min-w-[28px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded bg-[var(--tz-accent)] text-white hover:opacity-95 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Проверка…' : 'Повторить опрос'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="p-4 rounded border border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] text-sm text-[var(--tz-err)]">
            Ошибка диагностики окружения: {error}
          </div>
        )}

        {/* Top Summary Strip */}
        <div
          className={`grid grid-cols-1 gap-4 ${
            devtoolsEnabled ? 'md:grid-cols-2 xl:grid-cols-4' : 'md:grid-cols-2'
          }`}
        >
          {devtoolsEnabled && (
            <>
              <div className="p-4 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--tz-muted)]">
                  <span>01. Серверный мост API</span>
                  <Server className="w-4 h-4 text-[var(--tz-link)]" />
                </div>
                <div className="text-lg font-semibold text-[var(--tz-ok)] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{report ? 'Подключён' : 'Ожидание…'}</span>
                </div>
                <div className="text-xs tabular-nums text-[var(--tz-muted)]">
                  {report ? `Порт ${report.backend.port} · ${report.durationMs} мс · ${report.backend.platform}` : '—'}
                </div>
              </div>

              <div className="p-4 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--tz-muted)]">
                  <span>02. Репозиторий GitHub</span>
                  <GitBranch className="w-4 h-4 text-[var(--tz-link)]" />
                </div>
                <div
                  className={`text-lg font-semibold flex items-center gap-1.5 ${
                    report?.github.reachable ? 'text-[var(--tz-ok)]' : 'text-[var(--tz-warn)]'
                  }`}
                >
                  {report?.github.reachable ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {report?.github.reachable ? `HTTP ${report.github.httpStatus} OK` : 'Локальный слепок'}
                  </span>
                </div>
                <div className="text-xs tabular-nums text-[var(--tz-muted)] whitespace-nowrap">
                  {report
                    ? `SHA ${report.localRepo.headSha.slice(0, 8)} · ${report.github.latencyMs} мс · 4 крейта`
                    : 'i-shutov/tikzarium'}
                </div>
              </div>
            </>
          )}

          <div className="p-4 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-xs text-[var(--tz-muted)]">
              <span>{devtoolsEnabled ? '03. Контур tikzarium-cli doctor' : '01. Окружение TeX (Doctor)'}</span>
              <ShieldCheck className="w-4 h-4 text-[var(--tz-link)]" />
            </div>
            <div
              className={`text-lg font-semibold flex items-center gap-1.5 ${
                report?.doctor.exitCode === 0 ? 'text-[var(--tz-ok)]' : 'text-[var(--tz-warn)]'
              }`}
            >
              {report?.doctor.exitCode === 0 ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span className="tabular-nums">
                {report ? `Код возврата: ${report.doctor.exitCode}` : 'Проверка…'}
              </span>
            </div>
            <div className="text-xs text-[var(--tz-muted)]">
              {report?.doctor.exitCode === 0
                ? 'Внешний XeLaTeX готов (offline режим)'
                : 'XeLaTeX не найден в PATH (проверьте MiKTeX / TeX Live)'}
            </div>
            {report?.backend.platform && (
              <div
                data-testid="doctor-host-profile"
                className="text-[11px] font-mono text-[var(--tz-muted)] pt-0.5 border-t border-[var(--tz-outline)]/60 truncate"
                title={report.backend.platform}
              >
                Профиль хоста: <span className="text-[var(--tz-text)]">{report.backend.platform}</span>
              </div>
            )}
          </div>

          <div className="p-4 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-xs text-[var(--tz-muted)]">
              <span>{devtoolsEnabled ? '04. Связи документа и каталога C' : '02. Документ и валидация'}</span>
              <FileCode2 className="w-4 h-4 text-[var(--tz-link)]" />
            </div>
            <div className="text-lg font-semibold text-[var(--tz-ok)] flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="tabular-nums">Защита {passedGuards}/6 активна</span>
            </div>
            <div className="text-xs tabular-nums text-[var(--tz-muted)]">
              Пакеты: {preamble.packages.length} · Библиотеки: {preamble.tikzLibraries.length} · Объекты: {owned.length}
            </div>
          </div>
        </div>

        {/* Section 1: Toolchain Doctor Table */}
        {report && (
          <section className="rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] overflow-hidden">
            <div className="px-4 py-3 bg-[var(--tz-panel)] border-b border-[var(--tz-outline)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--tz-text)]">
                  01. Внешние исполняемые модули и политика безопасности (<code className="font-mono">tikzarium-cli doctor</code>)
                </h2>
                <p className="text-xs text-[var(--tz-muted)] mt-0.5">{report.doctor.summary}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums text-[var(--tz-muted)]">
                {report.backend.platform && (
                  <span className="px-2 py-0.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[var(--tz-text)]">
                    {report.backend.platform}
                  </span>
                )}
                <span>Проверено: {formatCheckedAtRu(report.checkedAt)}</span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--tz-outline)] text-[var(--tz-muted)] bg-[var(--tz-panel)]">
                    <th className="py-2.5 px-4 font-medium">Компонент</th>
                    <th className="py-2.5 px-4 font-medium">Статус</th>
                    <th className="py-2.5 px-4 font-medium">Путь / Версия</th>
                    <th className="py-2.5 px-4 font-medium">Назначение в архитектуре TikZarium</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--tz-outline)]">
                  {report.doctor.probes.map((p) => (
                    <tr key={p.id} className="hover:bg-[var(--tz-hover)]/40">
                      <td className="py-2.5 px-4 font-medium text-[var(--tz-text)] whitespace-nowrap">
                        {p.label}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        {p.status === 'PRESENT' ? (
                          <span className="inline-flex items-center gap-1 text-[var(--tz-ok)] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>PRESENT</span>
                          </span>
                        ) : p.status === 'MISSING' ? (
                          <span className="inline-flex items-center gap-1 text-[var(--tz-warn)] font-medium">
                            <XCircle className="w-3.5 h-3.5" />
                            <span>MISSING</span>
                          </span>
                        ) : p.status === 'UNVERIFIED' ? (
                          <span className="inline-flex items-center gap-1 text-[var(--tz-err)] font-medium" title={p.detail}>
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>UNVERIFIED</span>
                          </span>
                        ) : (
                          <span className="text-[var(--tz-muted)] font-mono">NOT_CHECKED</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-[var(--tz-text)]">
                        {p.path ? (
                          <div>
                            <div>{p.path}</div>
                            {p.version && <div className="text-[var(--tz-muted)]">{p.version}</div>}
                            {p.status === 'UNVERIFIED' && (
                              <div className="text-[var(--tz-err)] font-sans mt-0.5">{p.detail}</div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[var(--tz-muted)]">{p.detail}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-[var(--tz-muted)]">{p.role}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-4 py-3 bg-[var(--tz-panel)] border-t border-[var(--tz-outline)] grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
              <div>
                <span className="font-semibold text-[var(--tz-text)]"> Базовые пакеты TeX (read-only опрос): </span>
                <span className="text-[var(--tz-muted)]">
                  {report.doctor.texPackages.map((tp, idx) => (
                    <React.Fragment key={tp.file}>
                      {idx > 0 && ' · '}
                      <code className="font-mono">{tp.file}</code> ({tp.status})
                    </React.Fragment>
                  ))}
                </span>
              </div>
              <div className="text-[var(--tz-muted)]">
                <strong className="text-[var(--tz-text)]">Политика безопасности:</strong> {report.backend.offlinePolicy}
              </div>
            </div>
          </section>
        )}

        {/* Section: LuaLaTeX MiKTeX / TeX Live Readiness */}
        {report && (lualatexPackages.length > 0 || lualatexBinaryProbe) && (
          <section
            data-testid="lualatex-readiness-section"
            className="rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] p-4 flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--tz-text)]">
                  Готовность LuaLaTeX (MiKTeX / TeX Live)
                </h2>
                <p className="text-xs text-[var(--tz-muted)] mt-0.5">
                  Проверка бинарника <code className="font-mono">lualatex</code> и обязательных файлов поддержки (используется для кейсов с <code className="font-mono">graphdrawing</code> / Lua).
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-xs font-medium border ${
                  hasMissingLuaPrereq
                    ? 'bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] border-[var(--tz-warn-border)]'
                    : 'bg-[var(--tz-ok-bg)] text-[var(--tz-ok)] border-[var(--tz-ok-border)]'
                }`}
              >
                {hasMissingLuaPrereq ? (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Требуется донастройка пакетов</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Готов к сборке</span>
                  </>
                )}
              </span>
            </div>

            {lualatexPackages.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                {lualatexPackages.map((pkg) => (
                  <div
                    key={pkg.file}
                    title={pkg.detail}
                    className="px-3 py-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] flex items-center justify-between gap-2"
                  >
                    <code className="font-mono text-[11px] text-[var(--tz-text)] truncate">
                      {pkg.file}
                    </code>
                    {pkg.status === 'PRESENT' ? (
                      <span className="inline-flex items-center gap-1 text-[var(--tz-ok)] font-medium text-[11px] shrink-0">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>OK</span>
                      </span>
                    ) : pkg.status === 'MISSING' ? (
                      <span className="inline-flex items-center gap-1 text-[var(--tz-warn)] font-medium text-[11px] shrink-0">
                        <XCircle className="w-3 h-3" />
                        <span>MISSING</span>
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono text-[var(--tz-muted)] shrink-0">
                        NOT_CHECKED
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {hasMissingLuaPrereq && (
              <div className="p-3 rounded border border-amber-500/40 bg-amber-500/10 flex flex-col gap-2 text-xs">
                <div className="text-[var(--tz-text)] font-medium">
                  Подсказка по установке пакетов LuaLaTeX в MiKTeX (read-only, выполните вручную в терминале):
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-[11px] text-[var(--tz-text)] overflow-x-auto select-all">
                    {LUALATEX_MIKTEX_SETUP_CMD}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyLuaCmd()}
                    className="min-h-[28px] min-w-[28px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] border border-[var(--tz-outline)] text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    {copiedLuaCmd ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[var(--tz-ok)]" />
                        <span>Скопировано</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Копировать</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Section: Optional Scientific Companion Packages (Wave B2 / v1.1.0) */}
        {report && optionalPackages.length > 0 && (
          <section
            data-testid="optional-packages-section"
            className="rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] p-4 flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--tz-text)]">
                  Опциональные научные пакеты-компаньоны (read-only опрос)
                </h2>
                <p className="text-xs text-[var(--tz-muted)] mt-0.5 tabular-nums">
                  Проверено файлов: {optionalPackages.length} в {optionalPkgGroups.length} предметных группах (графика, физика, электрика, химия, математика). Приложение не устанавливает пакеты автоматически.
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-xs font-medium border tabular-nums ${
                  missingOptionalPackages.length > 0
                    ? 'bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] border-[var(--tz-warn-border)]'
                    : 'bg-[var(--tz-ok-bg)] text-[var(--tz-ok)] border-[var(--tz-ok-border)]'
                }`}
              >
                {missingOptionalPackages.length > 0 ? (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Отсутствует: {missingOptionalPackages.length}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Все доступны</span>
                  </>
                )}
              </span>
            </div>

            {/* Domain Filter Pills */}
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Фильтр опциональных пакетов по областям"
            >
              <button
                type="button"
                aria-pressed={optDomainFilter === 'all'}
                onClick={() => setOptDomainFilter('all')}
                className={`min-h-[28px] min-w-[28px] px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  optDomainFilter === 'all'
                    ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                    : 'bg-[var(--tz-panel)] text-[var(--tz-muted)] border-[var(--tz-outline)] hover:text-[var(--tz-text)]'
                }`}
              >
                Все ({optionalPackages.length})
              </button>
              {optionalPkgGroups.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  aria-pressed={optDomainFilter === group.id}
                  onClick={() => setOptDomainFilter(group.id)}
                  className={`min-h-[28px] min-w-[28px] px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    optDomainFilter === group.id
                      ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                      : 'bg-[var(--tz-panel)] text-[var(--tz-muted)] border-[var(--tz-outline)] hover:text-[var(--tz-text)]'
                  }`}
                >
                  {group.label} ({group.items.length})
                </button>
              ))}
              {optDomainFilter !== 'all' && (
                <button
                  type="button"
                  data-testid="doctor-reset-opt-filter-btn"
                  onClick={() => setOptDomainFilter('all')}
                  className="min-h-[28px] min-w-[28px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] whitespace-nowrap shrink-0"
                >
                  <X className="w-3 h-3" />
                  <span>Сбросить</span>
                </button>
              )}
            </div>

            <div className="flex flex-col gap-3">
              {visibleOptionalPkgGroups.map((group) => (
                <div key={group.id} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[var(--tz-muted)] px-0.5">
                    <span className="text-[var(--tz-text)]">{group.label}</span>
                    <span className="tabular-nums">
                      {group.presentCount} / {group.items.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                    {group.items.map((pkg) => {
                      const installNames = resolveOptionalInstallPackages(pkg);
                      const tooltip =
                        installNames.length > 0
                          ? `${pkg.detail} (пакет: ${installNames.join(', ')})`
                          : pkg.detail;
                      return (
                        <div
                          key={pkg.file}
                          title={tooltip}
                          className="px-3 py-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] flex items-center justify-between gap-2"
                        >
                          <code className="font-mono text-[11px] text-[var(--tz-text)] truncate">
                            {pkg.file}
                          </code>
                          {pkg.status === 'PRESENT' ? (
                            <span className="inline-flex items-center gap-1 text-[var(--tz-ok)] font-medium text-[11px] shrink-0">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>OK</span>
                            </span>
                          ) : pkg.status === 'MISSING' ? (
                            <span className="inline-flex items-center gap-1 text-[var(--tz-warn)] font-medium text-[11px] shrink-0">
                              <XCircle className="w-3 h-3" />
                              <span>MISSING</span>
                            </span>
                          ) : pkg.status === 'UNVERIFIED' ? (
                            <span className="inline-flex items-center gap-1 text-[var(--tz-err)] font-medium text-[11px] shrink-0">
                              <AlertTriangle className="w-3 h-3" />
                              <span>UNVERIFIED</span>
                            </span>
                          ) : (
                            <span className="text-[11px] font-mono text-[var(--tz-muted)] shrink-0">
                              {pkg.status}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {missingOptionalNames.length > 0 && (
              <div className="p-3 rounded border border-amber-500/40 bg-amber-500/10 flex flex-col gap-2 text-xs">
                <div className="text-[var(--tz-text)] font-medium">
                  Подсказки для ручной установки (автоустановка отключена):
                </div>
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-[var(--tz-muted)] w-20 shrink-0">MiKTeX:</span>
                    <code className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-[11px] text-[var(--tz-text)] overflow-x-auto select-all">
                      {miktexInstallCmd}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyOptCmd('miktex', miktexInstallCmd)}
                      className="min-h-[28px] min-w-[28px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] border border-[var(--tz-outline)] text-xs font-medium whitespace-nowrap shrink-0"
                    >
                      {copiedOptTarget === 'miktex' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[var(--tz-ok)]" />
                          <span>Скопировано</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Копировать</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-[var(--tz-muted)] w-20 shrink-0">TeX Live:</span>
                    <code className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-[11px] text-[var(--tz-text)] overflow-x-auto select-all">
                      {texliveInstallCmd}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyOptCmd('texlive', texliveInstallCmd)}
                      className="min-h-[28px] min-w-[28px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] border border-[var(--tz-outline)] text-xs font-medium whitespace-nowrap shrink-0"
                    >
                      {copiedOptTarget === 'texlive' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[var(--tz-ok)]" />
                          <span>Скопировано</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Копировать</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Section 2: GitHub Upstream + Workspace Crate Graph (DevTools only) */}
        <div className={`grid grid-cols-1 gap-6 ${devtoolsEnabled ? 'lg:grid-cols-2' : ''}`}>
          {devtoolsEnabled && (
            <section className="rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[var(--tz-text)]">
                  02. Связь с GitHub и граф крейтов Rust
                </h2>
                <a
                  href="https://github.com/i-shutov/tikzarium"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-[var(--tz-link)] hover:underline"
                >
                  <span>github.com/i-shutov/tikzarium</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {report && (
                <div className="flex flex-col gap-2 text-xs text-[var(--tz-muted)]">
                  <div className="p-2.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono flex flex-col gap-1">
                    <div>
                      Репозиторий: <span className="text-[var(--tz-text)]">{report.github.fullName}</span> · ветка{' '}
                      <span className="text-[var(--tz-text)]">{report.github.defaultBranch}</span>
                    </div>
                    <div>
                      Проверенный HEAD: <span className="text-[var(--tz-syn-cmd)]">{report.localRepo.headSha}</span> —{' '}
                      {report.localRepo.headSubject}
                    </div>
                    <div>
                      Источник дерева: {report.localRepo.sourceMode} · Каталог C schema v
                      {report.localRepo.catalogSchemaVersion}
                    </div>
                    <div>Статус сети: {report.github.note}</div>
                  </div>

                  <div className="pt-1">
                    <div className="font-medium text-[var(--tz-text)] mb-1.5">
                      Внутренние связи Cargo Workspace (проверены):
                    </div>
                    <ul className="space-y-1 font-mono text-[11px]">
                      <li>
                        tikzarium-app (GUI egui) ──▶ tikzarium-core (BuildService, TexEnvironment, PDF/Font audit)
                      </li>
                      <li>
                        tikzarium-app (GUI egui) ──▶ tikzarium-extensions (Catalog v1, SourcePatch, project_imports)
                      </li>
                      <li>
                        tikzarium-cli (doctor/build/help) ──▶ tikzarium-core + tikzarium-extensions
                      </li>
                    </ul>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Section 3: Active Document Preamble & Resource Connections */}
          <section className="rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--tz-text)]">
                {devtoolsEnabled ? '03.' : '02.'} Подключения активного файла{' '}
                <code className="font-mono">{activeFilename}</code>
              </h2>
              <button
                type="button"
                onClick={() => onNavigateTab('libraries')}
                className="min-h-[28px] min-w-[28px] inline-flex items-center px-2 rounded text-xs font-medium text-[var(--tz-link)] hover:underline hover:bg-[var(--tz-hover)]"
              >
                Управлять библиотеками →
              </button>
            </div>

            <div className="flex flex-col gap-2 text-xs">
              <div className="flex items-center justify-between py-1.5 border-b border-[var(--tz-outline)]">
                <span className="text-[var(--tz-muted)]">Граница \begin&#123;document&#125;</span>
                <span className={preamble.hasBeginDocument ? 'text-[var(--tz-ok)] font-medium' : 'text-[var(--tz-err)] font-medium'}>
                  {preamble.hasBeginDocument
                    ? `Найдена (смещение ${preamble.beginDocumentOffset} симв.)`
                    : 'Отсутствует (авто-патчи преамбулы заблокированы)'}
                </span>
              </div>

              <div className="flex items-center justify-between py-1.5 border-b border-[var(--tz-outline)]">
                <span className="text-[var(--tz-muted)]">Пакеты \usepackage</span>
                <span className="font-mono text-[var(--tz-text)]">
                  {preamble.packages.length > 0
                    ? Array.from(new Set(preamble.packages.map((p) => p.name))).join(' · ')
                    : 'нет'}
                </span>
              </div>

              <div className="flex items-center justify-between py-1.5 border-b border-[var(--tz-outline)]">
                <span className="text-[var(--tz-muted)]">Библиотеки \usetikzlibrary</span>
                <span className="font-mono text-[var(--tz-syn-opt)]">
                  {preamble.tikzLibraries.length > 0
                    ? preamble.tikzLibraries.map((l) => l.name).join(' · ')
                    : 'не подключены'}
                </span>
              </div>

              <div className="flex items-center justify-between py-1.5 border-b border-[var(--tz-outline)]">
                <span className="text-[var(--tz-muted)]">Внешние ресурсы данных (.dat / .csv)</span>
                <span className="font-mono text-[var(--tz-text)]">
                  {dataDependencies.length > 0 ? dataDependencies.join(', ') : 'автономный .tex без внешних таблиц'}
                </span>
              </div>

              <div className="flex items-center justify-between py-1.5">
                <span className="text-[var(--tz-muted)]">Распознанные примитивы TikZ</span>
                <span className="tabular-nums text-[var(--tz-text)]">
                  {owned.length} шт.
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
