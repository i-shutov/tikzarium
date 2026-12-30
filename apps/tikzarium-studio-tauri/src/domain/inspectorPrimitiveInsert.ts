import type { ToolId } from './catalog';
import { ensureRequiredLibsForInspectorPatch } from './atomicFigureProfile';
import { ensureDefineColorInPreamble } from './scientificCadBundle';
import { insertCleanPrimitiveIntoSource, insertCheckedTikzCommandIntoFigure } from './tikz-cst';
import { generateTikzCommand } from './tikzEngine';

const RICH_COMMAND_FIELDS = [
  'from_node', 'to_node', 'hatch_pattern', 'decoration_kind', 'custom_style',
  'poly_points', 'name_path', 'at_ref', 'relative_of', 'callout', 'beamer_spec',
] as const;

/** Prepare the command and its preamble additions together for a single source transaction. */
export function planInspectorPrimitiveInsert(source: string, tool: ToolId, values: Record<string, string>) {
  if (values.group_id?.trim()) {
    throw new Error('Вставьте примитив без группы. Группу укажите через scope в исходнике.');
  }
  let base = source;
  for (const color of [values.stroke_color, values.fill_color]) {
    if (color?.startsWith('oi')) base = ensureDefineColorInPreamble(base, color);
  }
  const libraries = ensureRequiredLibsForInspectorPatch(base, tool, values);
  const usesRichCommand =
    RICH_COMMAND_FIELDS.some((key) => values[key]?.trim()) ||
    (values.coord_mode && values.coord_mode !== 'cartesian');
  const insertion = usesRichCommand
    ? insertCheckedTikzCommandIntoFigure(libraries.nextSource, generateTikzCommand(tool, values))
    : insertCleanPrimitiveIntoSource(libraries.nextSource, tool, values);
  return { ...insertion, autoConnectedLibs: libraries.autoConnectedLibs };
}
