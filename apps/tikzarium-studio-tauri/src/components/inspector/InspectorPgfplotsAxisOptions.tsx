import { useMemo, useState } from 'react';
import type { RecognizedPackageObject } from '../../domain/packageCanvasSemantics';
import { computeSourceDigest } from '../../domain/sourceDigest';
import {
  findMatchingBrace, parsePgfKeysAst, planPatchPgfplotsAxis, readControlWord, scanPgfplotsAxes,
  skipLineComment, skipWsAndComments, trySkipVerb, trySkipVerbatimEnv,
} from '../../domain/tikz-cst';
import type { PgfKeyEntry } from '../../domain/tikz-cst';
import { isImeComposingEvent } from '../StudioModalShell';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

const labels = {
  xtick: 'Деления X (xtick)',
  ytick: 'Деления Y (ytick)',
  xticklabels: 'Подписи делений X (xticklabels)',
  yticklabels: 'Подписи делений Y (yticklabels)',
  'axis lines': 'Расположение осей (axis lines)',
  'axis x line': 'Расположение оси X (axis x line)',
  'axis y line': 'Расположение оси Y (axis y line)',
};
type AxisKey = keyof typeof labels;
const keys = Object.keys(labels) as AxisKey[];
const placements = {
  'axis lines': ['box', 'left', 'middle', 'center', 'right', 'none'],
  'axis x line': ['box', 'bottom', 'middle', 'center', 'top', 'left', 'right', 'none'],
  'axis y line': ['box', 'left', 'middle', 'center', 'right', 'none'],
};
const cartesianEnvironments = new Set(['axis', 'semilogxaxis', 'semilogyaxis', 'loglogaxis']);
const literalNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const literalLabel = /^[\p{L}\p{M}\p{N} .+:/()−–-]+$/u;
type SelectedAxis = Pick<RecognizedPackageObject, 'kind' | 'axisEnv' | 'startLine' | 'endLine' | 'rawSnippet'>;

function normalizedKey(entry: PgfKeyEntry) {
  return entry.keyRaw.replace(/^\/pgfplots\s*\/\s*/, '').split(/\/\s*\./, 1)[0].trim().replace(/\*$/, '');
}

function containsOpaqueSetting(entry: PgfKeyEntry) {
  const handler = /\/\s*\.\s*(.+)$/.exec(entry.keyRaw)?.[1];
  return entry.keyRaw.includes('%') || (handler !== undefined
    && !['style', 'append style', 'prefix style'].includes(handler));
}

function externalSettingKeys(source: string) {
  const keys = new Set<string>();
  const settings = new Set(['\\pgfplotsset', '\\pgfkeys', '\\tikzset']);
  let end = 0;
  for (const { index, 0: token } of source.matchAll(/[%\\]/g)) {
    if (index < end) continue;
    if (token === '%') {
      end = skipLineComment(source, index, source.length);
      continue;
    }

    const verbEnd = trySkipVerb(source, index, source.length);
    const verbatim = trySkipVerbatimEnv(source, index, source.length);
    const command = readControlWord(source, index, source.length);
    end = verbatim?.end ?? (verbEnd > index ? verbEnd : command?.end ?? index + 2);
    if (verbatim || verbEnd > index || !command || !settings.has(command.name)) continue;

    const start = skipWsAndComments(source, end, source.length);
    if (source[start] !== '{') return null;
    end = findMatchingBrace(source, start, source.length);
    if (end < 0) return null;
    const groups = [{ text: source.slice(start + 1, end - 1), depth: 0 }];
    while (groups.length > 0) {
      const { text, depth } = groups.pop()!;
      if (depth > 16) return null;
      const entries = parsePgfKeysAst(text);
      for (const entry of entries) {
        if (containsOpaqueSetting(entry)) return null;
        keys.add(normalizedKey(entry));
        if (entry.valueRaw?.startsWith('{') && entry.valueRaw.endsWith('}') && entry.valueRaw.includes('=')) {
          groups.push({ text: entry.valueRaw.slice(1, -1), depth: depth + 1 });
        }
      }
    }
  }
  return keys;
}

function axisPlacements(key: AxisKey) {
  return key === 'axis lines' || key === 'axis x line' || key === 'axis y line' ? placements[key] : undefined;
}

function readTickList(raw: string, logarithmic: boolean, labelCount?: number) {
  if (labelCount === undefined && raw === '\\empty') return raw;
  if (/[\r\n]/.test(raw)) return null;
  const grouped = raw.startsWith('{') && raw.endsWith('}');
  const contents = grouped ? raw.slice(1, -1) : raw;
  const parts = contents.split(',').map((part) => part.trim());
  const valid = labelCount === undefined
    ? parts.every((part) => literalNumber.test(part) && Number.isFinite(Number(part))
        && (!logarithmic || Number(part) > 0))
    : parts.length === labelCount && parts.every((part) => literalLabel.test(part));
  if (!valid) return null;
  return !grouped && parts.length > 1 ? `{${raw}}` : raw;
}

export function resolvePgfplotsAxisOptions(source: string, selected: SelectedAxis) {
  if (selected.kind !== 'pgfplots-axis' || !selected.axisEnv || !cartesianEnvironments.has(selected.axisEnv)) return null;
  const axes = scanPgfplotsAxes(source);
  const candidates = axes.filter((axis) => axis.lineNumber === selected.startLine);
  const [axis] = candidates;
  if (candidates.length !== 1 || !axis.closed || axis.envName !== selected.axisEnv) return null;
  if (axes.some((other) => other !== axis && other.span.start < axis.span.end && other.span.end > axis.span.start)) return null;

  const lineEnd = source.indexOf('\n', axis.span.start);
  const headerLine = source.slice(axis.span.start, lineEnd < 0 ? undefined : lineEnd).trim();
  if (headerLine !== selected.rawSnippet) return null;
  let endLine = axis.lineNumber;
  for (let next = lineEnd; next >= 0 && next < axis.span.end; next = source.indexOf('\n', next + 1)) endLine++;
  if (endLine !== selected.endLine) return null;
  const bracket = axis.optionsSpan;
  if (!bracket && source[skipWsAndComments(source, axis.bodyStart, axis.bodyEnd)] === '[') return null;
  const entries = bracket ? parsePgfKeysAst(bracket.raw.slice(1, -1), bracket.start + 1) : [];
  if (entries.some(containsOpaqueSetting)) return null;
  const outsideKeys = externalSettingKeys(source);
  if (!outsideKeys) return null;

  return { axis, entries, outsideKeys };
}

type AxisOptions = NonNullable<ReturnType<typeof resolvePgfplotsAxisOptions>>;

function getLogMode({ axis, entries }: AxisOptions, dimension: 'x' | 'y') {
  const key = dimension + 'mode';
  const modes = entries.filter((entry) => normalizedKey(entry) === key);
  const [mode] = modes;
  if (modes.length === 0) return (dimension === 'x' ? axis.xMode : axis.yMode) === 'log';
  const value = mode.valueRaw?.replace(/^\{|\}$/g, '').trim();
  if (modes.length > 1 || !value || !['log', 'normal', 'linear'].includes(value)
    || mode.keyRaw.split('/').at(-1)?.trim() !== key) return null;
  return value === 'log' || (dimension === 'x' ? axis.xMode : axis.yMode) === 'log';
}

function readAxisOption(target: AxisOptions, key: AxisKey) {
  const { entries, outsideKeys } = target;
  const positions = axisPlacements(key);
  const dimension = key.startsWith('x') ? 'x' : 'y';
  const matching = entries.filter((entry) => normalizedKey(entry) === key);
  const [entry] = matching;
  const conflicting = positions && entries.some((item) => {
    const name = normalizedKey(item);
    return key === 'axis lines' ? name === 'axis x line' || name === 'axis y line' : name === 'axis lines';
  });
  if (conflicting || matching.length > 1 || (entry && (entry.keyRaw !== key || entry.valueRaw === undefined))) return null;

  if (positions && Object.keys(placements).some((item) => outsideKeys.has(item))) return null;
  const logarithmic = !positions && getLogMode(target, dimension);
  if (logarithmic === null) return null;
  let labelCount: number | undefined;
  if (!positions) {
    const tickKey = dimension + 'tick';
    const incompatible = [
      'symbolic ' + dimension + ' coords', dimension + ' coord trafo', dimension + ' coord inv trafo',
      'date coordinates in', tickKey + 'ten', tickKey + 'label', tickKey + 'labels from table',
      dimension + ' tick label as interval', 'tick label as interval',
    ];
    const outsideIncompatible = [...incompatible, tickKey, tickKey + 'labels', dimension + 'mode'];
    if (outsideIncompatible.some((item) => outsideKeys.has(item))) return null;
    if (key === tickKey) incompatible.push(tickKey + 'labels');
    if (entries.some((item) => incompatible.includes(normalizedKey(item)))) return null;
    if (key !== tickKey) {
      const positions = entries.filter((item) => normalizedKey(item) === tickKey);
      const [tick] = positions;
      if (positions.length !== 1 || tick.keyRaw !== tickKey || !tick.valueRaw || tick.valueRaw === '\\empty'
        || readTickList(tick.valueRaw, logarithmic) !== tick.valueRaw) return null;
      labelCount = tick.valueRaw.split(',').length;
    }
  }

  const raw = entry?.valueRaw;
  if (raw === undefined) return { entry, value: '', grouped: false, positions, logarithmic, labelCount };

  const grouped = raw.startsWith('{') && raw.endsWith('}');
  const value = positions && grouped ? raw.slice(1, -1).trim() : raw;
  if (positions ? !positions.includes(value) : readTickList(raw, logarithmic, labelCount) !== raw) return null;
  return { entry, value, grouped, positions, logarithmic, labelCount };
}

function isInsertion(before: string, after: string) {
  const insertedLength = after.length - before.length;
  if (insertedLength <= 0) return false;
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  return before.slice(start) === after.slice(start + insertedLength);
}

export function planPgfplotsAxisOptionEdit(
  source: string,
  target: AxisOptions,
  key: AxisKey,
  draft: string,
  expectedDigest: string,
) {
  if (expectedDigest !== computeSourceDigest(source)) return { errorRu: 'Исходник оси изменился.' };
  const option = readAxisOption(target, key);
  if (!option) return { errorRu: 'Для этой опции доступна правка в исходнике.' };
  const input = draft.trim();
  if (input === option.value) return { nextSource: source };

  const value = option.positions
    ? (option.positions.includes(input) ? (option.grouped ? `{${input}}` : input) : null)
    : readTickList(input, option.logarithmic, option.labelCount);
  if (value === null) {
    let errorRu = 'Укажите числа через запятую или \\empty. Для логарифмической оси нужны положительные числа.';
    if (option.positions) errorRu = 'Выберите положение оси из списка.';
    if (option.labelCount !== undefined) errorRu = 'Укажите по одной текстовой подписи на каждое деление. Команды TeX оставьте в исходнике.';
    return { errorRu };
  }
  if (value === option.entry?.valueRaw) return { nextSource: source };

  const patch = planPatchPgfplotsAxis(source, target.axis.index, key, value, expectedDigest);
  if (!patch.ok) return { errorRu: patch.errorRu ?? 'Не удалось изменить настройку оси.' };
  if (option.entry?.valueStart !== undefined && option.entry.valueEnd !== undefined) {
    const { valueStart, valueEnd } = option.entry;
    if (patch.nextSource === source.slice(0, valueStart) + value + source.slice(valueEnd)) {
      return { nextSource: patch.nextSource };
    }
  } else {
    const start = target.axis.optionsSpan?.start ?? target.axis.bodyStart;
    const end = target.axis.optionsSpan?.end ?? target.axis.bodyStart;
    const nextEnd = end + patch.nextSource.length - source.length;
    if (source.slice(0, start) === patch.nextSource.slice(0, start)
      && source.slice(end) === patch.nextSource.slice(nextEnd)
      && isInsertion(source.slice(start, end), patch.nextSource.slice(start, nextEnd))) {
      return { nextSource: patch.nextSource };
    }
  }
  return { errorRu: 'Опцию нельзя изменить без перезаписи другой части исходника.' };
}

interface InspectorPgfplotsAxisOptionsProps {
  source: string;
  selected: SelectedAxis;
  apply: CheckedInspectorSourceEdit['apply'];
}

export function InspectorPgfplotsAxisOptions({ source, selected, apply }: InspectorPgfplotsAxisOptionsProps) {
  const target = useMemo(() => resolvePgfplotsAxisOptions(source, selected), [source, selected]);
  const [key, setKey] = useState<AxisKey>('xtick');
  const [draft, setDraft] = useState<string | null>(null);
  const [errorRu, setErrorRu] = useState<string | null>(null);
  if (!target) return null;

  const option = readAxisOption(target, key);
  const value = draft ?? option?.value ?? '';
  const changed = Boolean(option && value.trim() !== option.value);
  const applyEdit = () => {
    if (!changed) return;
    const result = planPgfplotsAxisOptionEdit(source, target, key, value, computeSourceDigest(source));
    if (result.errorRu !== undefined) {
      setErrorRu(result.errorRu);
      return;
    }
    if (result.nextSource !== source && !apply(result.nextSource, `Изменение ${key} оси PGFPlots`)) {
      setErrorRu('Исходник оси изменился. Выберите ось снова.');
      return;
    }
    setDraft(null);
    setErrorRu(null);
  };
  const updateValue = (next: string) => {
    setDraft(next);
    setErrorRu(null);
  };
  const inputClass = 'w-full min-h-[32px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1.5 font-mono text-[var(--tz-text)]';

  return (
    <fieldset className="space-y-1" data-testid="pgfplots-axis-options">
      <legend>Деления и расположение осей</legend>
      <select aria-label="Параметр оси" className={inputClass} value={key} onChange={(event) => {
        setKey(event.currentTarget.value as AxisKey);
        setDraft(null);
        setErrorRu(null);
      }}>
        {keys.map((item) => <option key={item} value={item}>{labels[item]}</option>)}
      </select>
      {option ? (
        <>
          {option.positions ? (
            <select aria-label={labels[key]} className={inputClass} value={value}
              onChange={(event) => updateValue(event.currentTarget.value)}>
              {!option.value && <option value="" disabled>В исходнике не задано</option>}
              {option.positions.map((position) => <option key={position} value={position}>{position}</option>)}
            </select>
          ) : (
            <input aria-label={labels[key]} type="text" className={inputClass} value={value}
              placeholder={option.labelCount === undefined ? '{0, 0.5, 1}' : '{ноль, половина, один}'}
              onChange={(event) => updateValue(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (isImeComposingEvent(event) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  applyEdit();
                }
              }} />
          )}
          <button type="button" className="tz-btn min-h-[28px] px-2" disabled={!changed} onClick={applyEdit}>Применить</button>
        </>
      ) : <p className="text-[var(--tz-muted)]">Эта опция редактируется в исходнике.</p>}
      {errorRu && <p role="alert" className="text-[var(--tz-err)]">{errorRu}</p>}
    </fieldset>
  );
}
