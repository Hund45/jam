'use strict';
// One builder per request (lib/live.cjs builderFor/oneBuilderLine): a build asked of several AIs in one round is
// done by one of them, so they do not make two versions of one component (TouchDesigner, 2026-12-03).
const test = require('node:test');
const assert = require('assert');
const L = require('../lib/live.cjs');

const members = ['claude', 'copilot', 'opencode', 'gemini', 'codex'];

test('builderFor: the lead when it is in the round, else the first addressed member', () => {
  assert.strictEqual(L.builderFor(['claude', 'codex'], 'claude', members), 'claude');
  assert.strictEqual(L.builderFor(['codex', 'claude'], 'claude', members), 'claude', 'order of addressing does not matter');
  assert.strictEqual(L.builderFor(['codex', 'copilot'], 'claude', members), 'codex', 'no lead: the first one the user addressed (codex review)');
  assert.strictEqual(L.builderFor(['copilot', 'codex'], 'claude', members), 'copilot');
});

test('builderFor: nothing to decide with one AI or none', () => {
  assert.strictEqual(L.builderFor(['codex'], 'claude', members), null);
  assert.strictEqual(L.builderFor([], 'claude', members), null);
  assert.strictEqual(L.builderFor(undefined, 'claude', members), null);
  assert.strictEqual(L.builderFor(['codex', 'ghost'], 'claude', members), null, 'unknown names do not count');
});

test('oneBuilderLine: the builder builds alone and hands over; the others wait for it', () => {
  assert.match(L.oneBuilderLine('claude', 'claude'), /you build it alone/);
  assert.match(L.oneBuilderLine('claude', 'claude'), /hand over on the board/);
  const other = L.oneBuilderLine('codex', 'claude');
  assert.match(other, /claude builds it; you do not build a second version/);
  assert.match(other, /once claude hands over/);
  assert.strictEqual(L.oneBuilderLine('codex', null), '');
});
