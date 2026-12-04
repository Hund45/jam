'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const shader = fs.readFileSync(path.join(__dirname, '..', 'shader', 'jam-glow.hlsl'), 'utf8');

test('shader marker scan is capped at a fixed height from the bottom', () => {
  // a fixed pixel cap (jam's row sits a fixed number of lines up), at most a quarter of a 1440 px screen
  const match = shader.match(/int scanN = \(int\)\(min\(Resolution\.y,\s*([\d.]+)\)\s*\/\s*9\.0\)/);
  assert.ok(match, 'marker scan should be min(Resolution.y, <px>) / 9.0');
  const px = Number(match[1]);
  assert.ok(px >= 300 && px <= 360, `marker scan cap ${px} px should stay within 300..360 px`);
});

test('shader does not restore a one-pixel walk for run edges', () => {
  const oldWalk = /\[loop\]\s*for\s*\(\s*int\s+(\w+)\s*=\s*1\s*;\s*\1\s*<\s*(?:48|64|80)\b/i;
  assert.doesNotMatch(shader, oldWalk, 'run edges should use the bounded binary search, not a 1 px walk');
});
