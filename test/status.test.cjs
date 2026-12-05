'use strict';
// 2026-12-05: the board status line after each round, the lead's release (todoLines) and the test baseline.
const test = require('node:test');
const assert = require('assert');
const L = require('../lib/live.cjs');
const gate = require('../lib/testgate.cjs');
const review = require('../lib/review.cjs');

const M = ['claude', 'claude2', 'haiku', 'opencode'];

test('status line: running, waiting, ready, pool and parked from the board file', () => {
  const b = [
    '- claude: old task | files: a | done',
    '- claude2: fix the pickup collision | files: x | doing',
    '- haiku (light model): AFTER claude2, PIE check of the pickup | files: none | todo',
    '- opencode: review the FX | files: none | todo',
    '- any(strong): hidden target fix | files: y | todo',
    '- claude: step 4+5 | files: z | hold',
  ].join('\n');
  const s = L.boardStatus(b, M);
  assert.match(s, /running: claude2 \(fix the pickup collision\)/);
  assert.match(s, /waiting: haiku \(PIE check of the pickup\)/);
  assert.match(s, /ready: opencode \(review the FX\)/);
  assert.match(s, /1 in the pool/);
  assert.match(s, /1 on hold/);
});

test('status line: only parked lines says nothing starts until approved; an empty board says nothing', () => {
  assert.strictEqual(L.boardStatus('- claude: x | files: a | hold\n- haiku: y | files: b | done', M), 'board: nothing running · 1 on hold (starts only when you approve)');
  assert.strictEqual(L.boardStatus('- claude: x | files: a | done', M), '');
});

test('release: the lead\'s new todo lines for others are seen, its own are not', () => {
  const before = '- claude2: pickup | files: x | hold\n- claude: plan | files: b | doing';
  const after = '- claude2: pickup | files: x | todo\n- claude: plan | files: b | doing\n- claude: later | files: c | todo';
  const was = new Set(L.todoLines(before, 'claude'));
  assert.deepStrictEqual(L.todoLines(after, 'claude').filter(l => !was.has(l)), ['- claude2: pickup | files: x | todo']);
});

test('failing test names from TAP and spec output', () => {
  const tap = ['not ok 3 - pool claims once', 'ok 4 - other', '# fail 1'];
  assert.deepStrictEqual(gate.failingTests(tap), ['pool claims once']);
  const spec = ['✖ pool claims once (1.2ms)', 'ℹ fail 1', '✖ failing tests:', '✖ pool claims once (1.2ms)'];
  assert.deepStrictEqual(gate.failingTests(spec), ['pool claims once']);
});

test('baseline: only failures that were not there before blame the batch', () => {
  const base = { failing: ['old one'] };
  assert.deepStrictEqual(review.newFailures({ ok: false, failing: ['old one'] }, base), { fresh: [], old: ['old one'], known: true });
  assert.deepStrictEqual(review.newFailures({ ok: false, failing: ['old one', 'new one'] }, base).fresh, ['new one']);
  assert.strictEqual(review.newFailures({ ok: false, failing: ['x'] }, null).known, false);        // no base: all new
  assert.strictEqual(review.newFailures({ ok: false, failing: [] }, base).known, false);           // crash, no names
  assert.deepStrictEqual(review.newFailures({ ok: true }, base).fresh, []);
});

test('review text says a red tree was red before', () => {
  const t = review.reviewText({ author: 'a', reviewer: 'b', root: 'r', from: '1', to: '2', list: [{ sha: '2', subject: 's' }], tests: { cmd: 'npm test', ok: false, preexisting: true, tail: 't' } });
  assert.match(t, /already failed before this batch/);
});

test('a released line without deps starts its seat even if an older line of that seat waits (live release check)', () => {
  const b = [
    '- opencode: scratch turn check | files: none | hold',
    '- haiku (light model): AFTER opencode, PIE check v2 | files: none | todo',
    '- claude: live check | files: none | doing',
    '- haiku (light model): release check: one line | files: none | todo',
  ].join('\n');
  const W = L.waits(b, M);
  assert.deepStrictEqual(L.heldAtLaunch(W, ['haiku'], L.doneOnBoard(b, M), b, M), []);
  assert.match(L.boardStatus(b, M), /waiting: haiku \(PIE check v2\) · ready: haiku \(release check: one line\)/);
});

test('a seat whose only open line still waits has no ready task, so the pool may use it (throughput run)', () => {
  const b = [
    '- claude: throughput test: measure | files: none | doing',
    '- claude2: AFTER claude, live check | files: none | todo',
    '- any(medium): task B | files: scratch/tp-b/* | todo',
  ].join('\n');
  assert.strictEqual(L.hasTodo(b, 'claude2'), true);                 // the old check: not free
  assert.strictEqual(L.nextTask(b, 'claude2', M), -1);               // the new check: nothing ready, free for the pool
});
