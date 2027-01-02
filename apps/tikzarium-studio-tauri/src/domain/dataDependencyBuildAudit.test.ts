import assert from 'node:assert/strict';
import test from 'node:test';
import { dataDependencyBuildAudit } from './dataDependencyBuildAudit';
import type { TauriDataDependencyStatusDto } from './tauriNativeBridge';

function candidate(path: string, sha256: string): TauriDataDependencyStatusDto {
  return { path, sha256, status: 'UNBUILT', bytes: 42, builtSha256: null, modifiedUnixMs: 1, detailRu: '' };
}

test('a project file present on disk but absent from the verified recorder has no build hash', () => {
  const direct = candidate('./data\\shared.dat', '1'.repeat(64));
  const unused = candidate('data/branch.dat', '2'.repeat(64));
  const usedConditional = candidate('data/active.dat', '3'.repeat(64));
  const audit = dataDependencyBuildAudit([direct, unused, usedConditional], ['data/shared.dat', 'data/active.dat']);
  assert.deepEqual(audit.hashes, { [direct.path]: direct.sha256, [usedConditional.path]: usedConditional.sha256 });
  assert.deepEqual(audit.statuses.map(({ status, builtSha256 }) => [status, builtSha256]), [
    ['FRESH', direct.sha256], ['UNBUILT', null], ['FRESH', usedConditional.sha256],
  ]);
  assert.deepEqual(dataDependencyBuildAudit([unused], []).hashes, {});
  assert.deepEqual(dataDependencyBuildAudit([unused]).hashes, { [unused.path]: unused.sha256 });
});
