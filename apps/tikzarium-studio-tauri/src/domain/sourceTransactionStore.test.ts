import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import {
  applyCheckedPatchToStore,
  commitSourceChange,
  createSourceTransactionState,
  getActiveSourceEntry,
  isSourceTransactionDirty,
  markSourceTransactionSaved,
  redoSourceTransaction,
  undoSourceTransaction,
} from './sourceTransactionStore';

test('MOD-01 SourceTransactionStore: monotonic revisions, no-op skip, redo truncation, Undo/Redo & dirty state', () => {
  const s0 = createSourceTransactionState('line1\r\nline2', 'Init', 1);
  assert.equal(isSourceTransactionDirty(s0), false);

  // No-op does not push entry or dirty state
  const noop = commitSourceChange(s0, 'line1\r\nline2', 'Noop');
  assert.equal(noop.ok, true);
  assert.equal(noop.changed, false);
  assert.equal(noop.state.entries.length, 1);

  // Commit #1 preserves CRLF and sets dirty
  const c1 = commitSourceChange(s0, 'line1\r\nline2-edit', 'Edit 1');
  assert.equal(c1.ok, true);
  assert.equal(c1.changed, true);
  assert.equal(getActiveSourceEntry(c1.state).revision, 2);
  assert.equal(isSourceTransactionDirty(c1.state), true);

  // Save marks clean
  const saved = markSourceTransactionSaved(c1.state);
  assert.equal(isSourceTransactionDirty(saved), false);

  // Commit #2, Undo back to #1 (clean), Redo back to #2 (dirty)
  const c2 = commitSourceChange(saved, 'line1\r\nline2-edit2', 'Edit 2');
  assert.equal(isSourceTransactionDirty(c2.state), true);
  const u1 = undoSourceTransaction(c2.state);
  assert.equal(getActiveSourceEntry(u1).revision, 2);
  assert.equal(isSourceTransactionDirty(u1), false);
  const r1 = redoSourceTransaction(u1);
  assert.equal(getActiveSourceEntry(r1).revision, 3);
  assert.equal(isSourceTransactionDirty(r1), true);

  // New commit after Undo truncates redo branch cleanly while keeping monotonic revision
  const u2 = undoSourceTransaction(c2.state);
  const c3 = commitSourceChange(u2, 'line1\r\nbranchB', 'Branch B');
  assert.equal(c3.state.entries.length, 3);
  assert.equal(getActiveSourceEntry(c3.state).revision, 4);
  assert.equal(getActiveSourceEntry(c3.state).source, 'line1\r\nbranchB');
});

test('MOD-01 SourceTransactionStore: stale revision/digest rejected fail-closed and maxEntries capped', () => {
  const s0 = createSourceTransactionState('alpha\nbeta', 'Init', 1, 1, 4);
  const badRev = commitSourceChange(s0, 'gamma', 'Stale rev', { expectedRevision: 99 });
  assert.equal(badRev.ok, false);
  assert.equal(badRev.state, s0);

  const badDig = commitSourceChange(s0, 'gamma', 'Stale digest', { expectedDigest: 'deadbeef' });
  assert.equal(badDig.ok, false);
  assert.equal(badDig.state, s0);

  const goodPatch = applyCheckedPatchToStore(
    s0,
    {
      startOffset: 0,
      endOffset: 5,
      replacement: 'ALPHA',
      descriptionRu: 'Capitalize',
    },
    computeSourceDigest('alpha\nbeta')
  );
  assert.equal(goodPatch.ok, true);
  assert.equal(getActiveSourceEntry(goodPatch.state).source, 'ALPHA\nbeta');

  // Exceed maxEntries=4 and verify oldest entries drop cleanly while savedRevision stays tracked
  let cur = goodPatch.state;
  for (let i = 0; i < 6; i++) {
    const step = commitSourceChange(cur, `ALPHA\nbeta-${i}`, `Step ${i}`);
    assert.equal(step.ok, true);
    cur = step.state;
  }
  assert.equal(cur.entries.length, 4);
  assert.equal(isSourceTransactionDirty(cur), true);
  assert.equal(getActiveSourceEntry(cur).revision, 8);
});
