'use strict';
// Copilot seat: token counts from its json stream (shape recorded from Copilot CLI 1.0.119).
const test = require('node:test');
const assert = require('assert');
const { _parse: parse } = require('../lib/adapters.cjs');

const checkpoint = (prompt, read) => ({ type: 'session.usage_checkpoint', data: { totalPremiumRequests: 1,
  promptCacheBreakState: [{ conversation: 'main', models: { 'mai-code-2-flash': { prompt_tokens: prompt, cache_read: read, cache_write: 1000 } } }] } });

test('tokens: output from each answer, input from the checkpoint once per model call (it holds only the last call)', () => {
  const st = {};
  for (const e of [
    { type: 'model.call_start' }, { type: 'assistant.message', data: { outputTokens: 34 } },
    { type: 'model.call_start' }, { type: 'assistant.message', data: { phase: 'final_answer', content: 'v22, git 2.50', outputTokens: 27 } },
    checkpoint(16991, 15872),
  ]) parse('copilot', e, st, '.');
  assert.deepStrictEqual(st.usage, { in: 2 * 16991, cached: 2 * 15872, out: 61, ctx: 16991 });
  assert.strictEqual(st.text, 'v22, git 2.50');
});

test('tokens: a plain answer is one call; older builds with tokenDetails still count', () => {
  const st = {};
  for (const e of [{ type: 'model.call_start' }, { type: 'assistant.message', data: { outputTokens: 5 } }, checkpoint(14702, 9944)]) parse('copilot', e, st, '.');
  assert.deepStrictEqual(st.usage, { in: 14702, cached: 9944, out: 5, ctx: 14702 });
  const old = {};
  parse('copilot', { type: 'session.usage_checkpoint', data: { tokenDetails: { input: { tokenCount: 100 }, cache_read: { tokenCount: 50 }, output: { tokenCount: 7 } } } }, old, '.');
  assert.deepStrictEqual(old.usage, { in: 150, cached: 50, out: 7 });
});
