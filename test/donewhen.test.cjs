'use strict';
// "done when" on board tasks and the review that checks against it (2026-12-04).
const test = require('node:test');
const assert = require('assert');
const L = require('../lib/live.cjs');
const R = require('../lib/review.cjs');

const board = [
  '- claude: old work | files: a.cjs | done when: old thing works | done',
  '- codex: review X | files: none | done when: says met or not | todo',
  '- claude: build the hook | files: lib/testgate.cjs, bin/jam.cjs | done when: npm test passes and /hooks shows on | doing',
  '- claude (lead): no criteria here | files: b.cjs | doing',
].join('\n');

test('taskGoal: the author\'s doing task with a done-when wins, else its last done one; others and todo are ignored', () => {
  assert.deepStrictEqual(L.taskGoal(board, 'claude'), { task: 'build the hook', doneWhen: 'npm test passes and /hooks shows on' });
  assert.deepStrictEqual(L.taskGoal(board.split('\n').filter(l => !l.includes('build the hook')).join('\n'), 'claude'),
    { task: 'old work', doneWhen: 'old thing works' });
  assert.strictEqual(L.taskGoal(board, 'codex'), null);                  // todo: not the work being reviewed
  assert.strictEqual(L.taskGoal('- haiku: x | files: y | doing', 'haiku'), null);
  assert.strictEqual(L.taskGoal('', 'claude'), null);
});

test('the files segment stops before done when, so claims see only the files', () => {
  assert.strictEqual(L.conflictOwner(board, ['claude', 'codex'], 'codex', 'bin/jam.cjs'), 'claude');
  assert.strictEqual(L.conflictOwner(board, ['claude', 'codex'], 'codex', 'npm'), null);
});

test('reviewText: with a goal it asks for the spec check first and a met / not met line; without, as before', () => {
  const base = { author: 'claude', reviewer: 'codex', root: 'C:/p', from: 'a'.repeat(40), to: 'b'.repeat(40), list: [{ sha: 'b', subject: 's' }] };
  const t = R.reviewText({ ...base, goal: { task: 'build the hook', doneWhen: 'npm test passes' } });
  assert.match(t, /done when: "npm test passes"/); assert.match(t, /checked: <what you ran and what it showed>", a line "done when: met" or "done when: not met/);
  const plain = R.reviewText(base);
  assert.doesNotMatch(plain, /done when/); assert.match(plain, /End with a line "checked: <what you ran and what it showed>" and a done: line/);
});
