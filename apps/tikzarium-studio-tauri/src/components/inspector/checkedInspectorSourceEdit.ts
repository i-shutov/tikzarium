export interface CheckedInspectorSourceEdit {
  revisionKey: string;
  apply: (nextSource: string, labelRu: string) => boolean;
}
