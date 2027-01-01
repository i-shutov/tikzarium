import { parseActivePackageCst } from '../packageCanvasSemantics';
import { applyCheckedSourcePatch, type CheckedSourcePatchResult } from '../sourcePatchEngine';
import type { TauriDataDependencyStatusDto } from '../tauriNativeBridge';
import { scanTopLevelPreamble } from './activePreamble';
import { findMatchingBrace, isEscapedAt, skipWsAndComments } from './lexer';

export const OPTICAL_TEMPLATE = {
  path: 'optics-common.tex',
  sha256: 'ed5002ecb8ad354356d72f8ca52e39c51b3e93df836fafc2c9f70e1cf6c809a4',
} as const;

const DECIMAL = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const LITERAL = new RegExp(`^${DECIMAL}$`);
const PARAMETERS = new RegExp(
  String.raw`^\\PlateParameters\s*\{\s*(${DECIMAL})\s*\}\s*\{\s*(${DECIMAL})\s*\}\s*\{\s*(${DECIMAL})\s*\}\s*$`, 'd',
);
const CONSUMER = new RegExp(
  String.raw`^\\Plate\s*\{\s*[A-Za-z][A-Za-z0-9_-]*\s*\}\s*\{\s*[A-Za-z][A-Za-z0-9_-]*\s*\}\s*\{\s*(${DECIMAL})\s*\}\s*$`,
);

export const OPTICAL_PLATE_LABELS = {
  index: 'Показатель преломления',
  thickness: 'Толщина пластинки',
} as const;

export type OpticalPlateKey = keyof typeof OPTICAL_PLATE_LABELS;
type TemplateAudit = Pick<TauriDataDependencyStatusDto, 'path' | 'status' | 'sha256'>;

/** STALE compares against an earlier build. The audited on-disk bytes still decide compatibility. */
export function isVerifiedOpticalTemplate(item: TemplateAudit | undefined): boolean {
  return item?.path === OPTICAL_TEMPLATE.path && item.sha256 === OPTICAL_TEMPLATE.sha256 &&
    (item.status === 'FRESH' || item.status === 'UNBUILT' || item.status === 'STALE');
}

function isValidValue(key: OpticalPlateKey, text: string) {
  if (!LITERAL.test(text)) return false;
  const value = Number(text);
  return Number.isFinite(value) && (key === 'index' ? value >= 1 : value > 0);
}

function readBracedCall(syntax: string, start: number, head: string, limit: number) {
  let end = start + head.length;
  for (let argument = 0; argument < 3; argument++) {
    end = findMatchingBrace(syntax, skipWsAndComments(syntax, end, limit), limit);
    if (end === -1) return;
  }
  if (syntax[skipWsAndComments(syntax, end, limit)] === '{') return;
  return syntax.slice(start, end);
}

/** Exposes literal inputs of the verified optical template while leaving its geometry opaque. */
export function scanOpticalPlate(source: string) {
  if (!source.includes('\\PlateParameters') || !source.includes(OPTICAL_TEMPLATE.path)) return;
  const { cst, syntax, outerConditionals, documentEnd } = parseActivePackageCst(source);
  if (cst.pictures.length !== 1) return;
  const [picture] = cst.pictures;
  const outsideConditional = (offset: number) => !outerConditionals.some(({ start, end }) => start <= offset && offset < end);
  if (!picture.closed || picture.span.end > documentEnd || !outsideConditional(picture.span.start)) return;
  if (/\\(?:begingroup|endgroup|bgroup|egroup)(?![A-Za-z@])/.test(syntax.slice(picture.span.start, picture.span.end))) return;

  const preamble = scanTopLevelPreamble(syntax, outerConditionals, '\\input');
  if (!preamble || preamble.offsets.size !== 1 || preamble.documentStart >= picture.span.start) return;
  const input = cst.preamble.find(({ kind, span }) => kind === 'input' && preamble.offsets.has(span.start));
  if (!input || !/^\\input\s*\{\s*optics-common\.tex\s*\}$/.test(syntax.slice(input.span.start, input.span.end))) return;
  const references = (word: RegExp) => [...syntax.matchAll(word)].filter(({ index }) => !isEscapedAt(syntax, index));
  if (references(/\\(?:input|include|subfile)(?![A-Za-z@])/g).length !== 1 ||
      references(/\\(?:catcode|csname|newif|PlateTilt|PlateThickness|PlateIndex|PlateNormal|Incidence|RefractAngle|InsideAngle|InsideLength)(?![A-Za-z@])/g).length > 0) return;

  const owners = references(/\\PlateParameters(?![A-Za-z@])/g);
  const consumers = references(/\\Plate(?![A-Za-z@])/g);
  if (owners.length !== 1 || consumers.length !== 1) return;
  const [owner] = owners;
  const [consumer] = consumers;
  if (owner.index >= consumer.index) return;
  const statement = picture.statements.find(({ head, span }) => head === '\\PlateParameters' && span.start === owner.index);
  const plate = picture.statements.find(({ head, span }) => head === '\\Plate' && span.start === consumer.index);
  if (!statement || !plate || statement.decidability !== 'class-b' || plate.decidability !== 'class-b' ||
      !outsideConditional(owner.index) || !outsideConditional(consumer.index)) return;
  // The opaque CST span identifies the owner even when it ends after the first physical line.
  const plateCall = readBracedCall(syntax, plate.span.start, plate.head, picture.bodySpan.end);
  const plateArgs = plateCall && CONSUMER.exec(plateCall);
  if (!plateArgs || !isValidValue('thickness', plateArgs[1])) return;

  const parameterCall = readBracedCall(syntax, statement.span.start, statement.head, consumer.index);
  const match = parameterCall ? PARAMETERS.exec(parameterCall) : undefined;
  if (!match?.indices || Number(match[1]) !== 45 ||
      !isValidValue('thickness', match[2]) || !isValidValue('index', match[3])) return;
  const [, , thickness, index] = match.indices;
  if (!thickness || !index) return;
  const literal = (value: string, span: [number, number]) => ({
    value, start: statement.span.start + span[0], end: statement.span.start + span[1],
  });
  return {
    id: statement.id,
    line: statement.span.lineStart,
    templateLine: input.span.lineStart,
    tilt: match[1],
    parameters: { thickness: literal(match[2], thickness), index: literal(match[3], index) },
  };
}

export function patchOpticalPlateLiteral(
  source: string,
  statementId: string,
  key: OpticalPlateKey,
  expectedValue: string,
  replacement: string,
  expectedDigest: string,
  audit: TemplateAudit | undefined,
): CheckedSourcePatchResult | { ok: false; nextSource: string; errorRu: string } {
  const fail = (errorRu: string) => ({ ok: false as const, nextSource: source, errorRu });
  if (!expectedDigest || !isVerifiedOpticalTemplate(audit)) {
    return fail('Проверьте текущий исходник и версию локального шаблона пластинки.');
  }
  const owner = scanOpticalPlate(source);
  if (!owner || owner.id !== statementId || !Object.hasOwn(owner.parameters, key)) {
    return fail('Активный вызов параметров пластинки не найден.');
  }
  const literal = owner.parameters[key];
  if (literal.value !== expectedValue) return fail('Выбранный параметр уже изменился.');
  const value = replacement.trim();
  if (!isValidValue(key, value)) return fail(key === 'index'
    ? 'Укажите десятичный показатель преломления не меньше 1.'
    : 'Укажите положительную толщину в сантиметрах.');
  return applyCheckedSourcePatch(source, {
    startOffset: literal.start,
    endOffset: literal.end,
    expectedText: expectedValue,
    replacement: value,
    descriptionRu: OPTICAL_PLATE_LABELS[key],
    lineEndingPolicy: 'exact',
  }, expectedDigest);
}
