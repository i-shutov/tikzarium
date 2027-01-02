import type { TauriDataDependencyStatusDto } from './tauriNativeBridge';

function pathKey(path: string) {
  return path.split(/[\\/]/).filter((part) => part && part !== '.').join('/');
}

/** Use the pre-build bytes only for inputs that the verified recorder says TeX read. */
export function dataDependencyBuildAudit(items: readonly TauriDataDependencyStatusDto[], recordedInputs?: readonly string[]) {
  const recordedKeys = recordedInputs && new Set(recordedInputs.map(pathKey));
  const pairs: [string, string][] = [];
  const statuses = items.map((item) => {
    if (!item.sha256 || (recordedKeys && !recordedKeys.has(pathKey(item.path)))) return item;
    pairs.push([item.path, item.sha256]);
    return { ...item, status: 'FRESH' as const, builtSha256: item.sha256 };
  });
  return { hashes: Object.fromEntries(pairs), statuses };
}
