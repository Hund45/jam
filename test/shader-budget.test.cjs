'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const shader = fs.readFileSync(path.join(__dirname, '..', 'shader', 'jam-glow.hlsl'), 'utf8');

test('shader marker scan stays within one quarter of the screen', () => {
  const match = shader.match(/Resolution\.y\s*\*\s*([\d.]+)\s*\/\s*9\.0/);
  assert.ok(match, 'marker scan should derive its row count from Resolution.y');
  const fraction = Number(match[1]);
  assert.ok(Number.isFinite(fraction), `marker scan fraction should be numeric, got ${match[1]}`);
  assert.ok(fraction <= 0.25, `marker scan fraction ${fraction} exceeds 0.25`);
});

test('shader does not restore a one-pixel walk for run edges', () => {
  const oldWalk = /\[loop\]\s*for\s*\(\s*int\s+(\w+)\s*=\s*1\s*;\s*\1\s*<\s*(?:48|64|80)\b/i;
  assert.doesNotMatch(shader, oldWalk, 'run edges should use the bounded binary search, not a 1 px walk');
});
