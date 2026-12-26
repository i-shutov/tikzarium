import React, { useMemo, useState } from 'react';
import { PenTool, Plus, Sparkles, ZoomIn } from 'lucide-react';
import {
  formatArrowMetaSpec,
  formatDecorationOption,
  formatPatternMetaSpec,
  formatSpyStatement,
  parsePathActionGraph,
  parseTikzCst,
} from '../../domain/tikz-cst';
import { ensureExtensionPreambleRequirements } from '../../domain/tikzExtensionsSuite';
import type {
  ArrowMetaTipName,
  DecorationName,
  PatternMetaName,
  TikzStatement,
} from '../../domain/tikz-cst';

interface InspectorPathAndVisualsCardProps {
  source: string;
  onApplySourcePatch: (nextSource: string, descriptionRu: string) => void;
}

const ARROW_TIPS: ArrowMetaTipName[] = [
  'Stealth',
  'Latex',
  'Triangle',
  'Circle',
  'Bar',
  'Bracket',
  'Hooks',
];

const PATTERN_NAMES: PatternMetaName[] = ['Lines', 'Hatch', 'Dots', 'Stars'];

const DECORATION_NAMES: DecorationName[] = [
  'snake',
  'zigzag',
  'coil',
  'random steps',
  'brace',
  'ticks',
  'markings',
  'text along path',
];

function collectPaths(list: readonly TikzStatement[], out: TikzStatement[]): void {
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (s.kind === 'path') out.push(s);
    if (s.children.length > 0) collectPaths(s.children, out);
  }
}

export const InspectorPathAndVisualsCard: React.FC<InspectorPathAndVisualsCardProps> = ({
  source,
  onApplySourcePatch,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [arrowTip, setArrowTip] = useState<ArrowMetaTipName>('Stealth');
  const [arrowLength, setArrowLength] = useState('3mm');
  const [patternName, setPatternName] = useState<PatternMetaName>('Lines');
  const [patternAngle, setPatternAngle] = useState('45');
  const [decorationName, setDecorationName] = useState<DecorationName>('snake');
  const [spyTarget, setSpyTarget] = useState('(1,1)');
  const [spyInNode, setSpyInNode] = useState('(3.5,2.2)');
  const [spyMag, setSpyMag] = useState('2');
  const [previewTex, setPreviewTex] = useState<string>('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const summary = useMemo(() => {
    const doc = parseTikzCst(source);
    const paths: TikzStatement[] = [];
    for (const pic of doc.pictures) collectPaths(pic.statements, paths);
    let segmentsTotal = 0;
    let inlineNodesTotal = 0;
    for (let i = 0; i < paths.length && i < 64; i++) {
      const raw = source.slice(paths[i].span.start, paths[i].span.end);
      const g = parsePathActionGraph(raw, paths[i].span.start);
      if (!g) continue;
      segmentsTotal += g.segments.length;
      for (const seg of g.segments) inlineNodesTotal += seg.inlineNodes.length;
    }
    return { pathCount: paths.length, segmentsTotal, inlineNodesTotal };
  }, [source]);

  const copySnippet = async (text: string, msgRu: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setFeedback(`${msgRu} (скопировано)`);
    } catch {
      setFeedback(msgRu);
    }
  };

  const handleBuildArrow = () => {
    try {
      const spec = formatArrowMetaSpec({ tip: arrowTip, length: arrowLength.trim() || undefined });
      setPreviewTex(spec);
      const pre = ensureExtensionPreambleRequirements(source, [], ['arrows.meta']);
      if (pre.addedEntries.length > 0) {
        onApplySourcePatch(pre.nextSource, 'Подключена библиотека arrows.meta');
      }
      void copySnippet(spec, 'Наконечник arrows.meta сформирован');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка формата arrows.meta.');
    }
  };

  const handleBuildPattern = () => {
    try {
      const spec = formatPatternMetaSpec({
        pattern: patternName,
        angle: patternAngle.trim() || undefined,
        distance: '4pt',
      });
      setPreviewTex(spec);
      const pre = ensureExtensionPreambleRequirements(source, [], ['patterns.meta']);
      if (pre.addedEntries.length > 0) {
        onApplySourcePatch(pre.nextSource, 'Подключена библиотека patterns.meta');
      }
      void copySnippet(spec, 'Штриховка patterns.meta сформирована');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка формата patterns.meta.');
    }
  };

  const handleBuildDecoration = () => {
    try {
      const res = formatDecorationOption({ name: decorationName });
      setPreviewTex(res.option);
      const pre = ensureExtensionPreambleRequirements(source, [], [res.requiredLibrary]);
      if (pre.addedEntries.length > 0) {
        onApplySourcePatch(pre.nextSource, `Подключена библиотека ${res.requiredLibrary}`);
      }
      void copySnippet(res.option, `Декорация сформирована (${res.requiredLibrary})`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка формата decorations.');
    }
  };

  const handleInsertSpy = () => {
    try {
      const magNum = Number(spyMag);
      const spyLine = formatSpyStatement({
        target: spyTarget.trim() || '(1,1)',
        inNodeAt: spyInNode.trim() || '(3.5,2.2)',
        magnification: Number.isFinite(magNum) && magNum >= 1 ? magNum : 2,
        size: '1.8cm',
        shape: 'circle',
        connectSpies: true,
      });
      const pre = ensureExtensionPreambleRequirements(source, [], ['spy']);
      const baseSrc = pre.addedEntries.length > 0 ? pre.nextSource : source;
      const doc = parseTikzCst(baseSrc);
      const lastPic = doc.pictures.length > 0 ? doc.pictures[doc.pictures.length - 1] : null;
      if (!lastPic || !lastPic.closed) {
        setFeedback('Не найдена закрытая среда \\begin{tikzpicture}...\\end{tikzpicture}.');
        return;
      }
      const eol = baseSrc.includes('\r\n') ? '\r\n' : '\n';
      let lineStart = lastPic.bodySpan.end;
      while (lineStart > 0 && baseSrc.charCodeAt(lineStart - 1) !== 10) lineStart--;
      const prefixBeforeEnd = baseSrc.slice(lineStart, lastPic.bodySpan.end);
      const onlyWsBeforeEnd = /^[ \t]*$/.test(prefixBeforeEnd);
      const nextSource = onlyWsBeforeEnd
        ? baseSrc.slice(0, lineStart) + `  ${spyLine}` + eol + baseSrc.slice(lineStart)
        : baseSrc.slice(0, lastPic.bodySpan.end) + eol + `  ${spyLine}` + eol + baseSrc.slice(lastPic.bodySpan.end);
      onApplySourcePatch(nextSource, 'Вставка лупы \\spy (библиотека spy)');
      setPreviewTex(spyLine);
      setFeedback('Оператор \\spy вставлен в рисунок (библиотека spy подключена).');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка вставки \\spy.');
    }
  };

  return (
    <section
      data-testid="inspector-path-visuals-card"
      className="border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] px-3 py-2 text-[11px] space-y-2"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left font-semibold text-[var(--tz-text)] cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          <PenTool className="w-3.5 h-3.5 text-[var(--tz-link)] shrink-0" />
          <span>Пути, стрелки и графика TikZ</span>
          <span className="tz-badge tabular-nums">{summary.pathCount}</span>
        </span>
        <span className="text-[var(--tz-muted)] tabular-nums">{expanded ? '−' : '+'}</span>
      </button>

      {expanded && (
        <div className="space-y-2">
          <div className="text-[11px] text-[var(--tz-muted)] tabular-nums">
            Путей: {summary.pathCount} · сегментов: {summary.segmentsTotal} · встроенных меток: {summary.inlineNodesTotal}
          </div>

          <div className="grid grid-cols-[1fr_56px_auto] gap-1">
            <select
              aria-label="Тип наконечника arrows.meta"
              value={arrowTip}
              onChange={(e) => setArrowTip(e.target.value as ArrowMetaTipName)}
              className="px-1.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] text-[11px]"
            >
              {ARROW_TIPS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Длина наконечника стрелки"
              value={arrowLength}
              onChange={(e) => setArrowLength(e.target.value)}
              className="px-1.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] font-mono text-[11px]"
            />
            <button
              type="button"
              onClick={handleBuildArrow}
              title="Подключить arrows.meta и скопировать код наконечника"
              className="px-2 py-1 rounded bg-[var(--tz-accent)] text-white text-[11px] cursor-pointer"
            >
              Стрелка
            </button>
          </div>

          <div className="grid grid-cols-[1fr_48px_auto] gap-1">
            <select
              aria-label="Тип штриховки patterns.meta"
              value={patternName}
              onChange={(e) => setPatternName(e.target.value as PatternMetaName)}
              className="px-1.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] text-[11px]"
            >
              {PATTERN_NAMES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Угол штриховки в градусах"
              value={patternAngle}
              onChange={(e) => setPatternAngle(e.target.value)}
              className="px-1.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] font-mono text-[11px]"
            />
            <button
              type="button"
              onClick={handleBuildPattern}
              title="Подключить patterns.meta и скопировать код штриховки"
              className="px-2 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] text-[11px] cursor-pointer"
            >
              Штрих
            </button>
          </div>

          <div className="grid grid-cols-[1fr_auto] gap-1">
            <select
              aria-label="Тип декорации пути"
              value={decorationName}
              onChange={(e) => setDecorationName(e.target.value as DecorationName)}
              className="px-1.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] text-[11px]"
            >
              {DECORATION_NAMES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleBuildDecoration}
              title="Подключить библиотеку декорации и скопировать код"
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] text-[11px] cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              Декор
            </button>
          </div>

          <div className="pt-1 border-t border-[var(--tz-outline)]/60 space-y-1">
            <div className="grid grid-cols-[1fr_1fr_44px] gap-1">
              <input
                type="text"
                value={spyTarget}
                onChange={(e) => setSpyTarget(e.target.value)}
                aria-label="Точка цели лупы spy"
                title="Точка на рисунке для увеличения"
                placeholder="(1,1)"
                className="px-1.5 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={spyInNode}
                onChange={(e) => setSpyInNode(e.target.value)}
                aria-label="Положение выносной лупы spy"
                title="Координаты увеличенного окна"
                placeholder="(3.5,2.2)"
                className="px-1.5 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={spyMag}
                onChange={(e) => setSpyMag(e.target.value)}
                aria-label="Увеличение лупы spy"
                title="Кратность увеличения"
                placeholder="2"
                className="px-1.5 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]"
              />
            </div>
            <button
              type="button"
              onClick={handleInsertSpy}
              title="Вставить лупу \spy в рисунок и подключить библиотеку spy"
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] text-[11px] cursor-pointer"
            >
              <ZoomIn className="w-3 h-3" />
              <Plus className="w-3 h-3" />
              Вставить лупу \spy
            </button>
          </div>

          {previewTex && (
            <div className="flex items-start gap-1">
              <pre className="flex-1 min-w-0 p-1.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-[11px] font-mono text-[var(--tz-text)] overflow-x-auto whitespace-pre-wrap break-all">
                {previewTex}
              </pre>
              <button
                type="button"
                onClick={() => void copySnippet(previewTex, 'Код скопирован')}
                title="Скопировать фрагмент TikZ"
                className="px-1.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[11px] shrink-0"
              >
                Коп.
              </button>
            </div>
          )}
          {feedback && (
            <div className="text-[11px] text-[var(--tz-link)]">{feedback}</div>
          )}
        </div>
      )}
    </section>
  );
};
