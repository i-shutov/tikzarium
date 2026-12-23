import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkbenchHistory,
  detectLineEnding,
  pushWorkbenchHistory,
  redoWorkbenchHistory,
  undoWorkbenchHistory,
} from '../components/workbench/useWorkbenchDocument';

test('workbench history tracks dirty state, undo/redo, revision, and CRLF detection', () => {
  assert.equal(detectLineEnding('a\r\nb\r\n'), 'CRLF');
  assert.equal(detectLineEnding('a\nb\n'), 'LF');

  let state = createWorkbenchHistory('initial\r\n', 'Init');
  assert.equal(state.lineEnding, 'CRLF');
  assert.equal(state.savedText, 'initial\r\n');
  assert.equal(state.revision, 0);

  state = pushWorkbenchHistory(state, 'edited\r\n', 6, 'Edit 1');
  assert.equal(state.index, 1);
  assert.equal(state.revision, 1);
  assert.notEqual(state.entries[state.index]?.text, state.savedText);

  // Pushing identical text is a no-op
  const same = pushWorkbenchHistory(state, 'edited\r\n', 6, 'Noop');
  assert.equal(same, state);

  state = undoWorkbenchHistory(state);
  assert.equal(state.index, 0);
  assert.equal(state.entries[state.index]?.text, 'initial\r\n');
  assert.equal(state.revision, 2);

  state = redoWorkbenchHistory(state);
  assert.equal(state.index, 1);
  assert.equal(state.entries[state.index]?.text, 'edited\r\n');
  assert.equal(state.revision, 3);
});
