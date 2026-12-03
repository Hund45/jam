'use strict';
// Messages from outside the keyboard (a local extension) join the same queue as Enter (lib/ui.cjs inject).
const test = require('node:test');
const assert = require('assert');
const ui = require('../lib/ui.cjs');

test('inject queues a message like Enter; empty text is ignored', () => {
  assert.strictEqual(ui.inject('  '), false);
  assert.strictEqual(ui.inject('@copilot hi'), true);
  assert.strictEqual(ui.takeQueued(), '@copilot hi');
  assert.strictEqual(ui.takeQueued(), undefined);
});

test('cancelWork does nothing when no AI is working', () => {
  assert.strictEqual(ui.cancelWork(), false);
});
