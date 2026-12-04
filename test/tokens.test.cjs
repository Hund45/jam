'use strict';
// Token cuts (2026-12-04): copilot's exact usage records, per-call context, fresh-session offers, short rules.
const test = require('node:test');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { _parse: parse, _copilotLogUsage } = require('../lib/adapters.cjs');
const L = require('../lib/live.cjs');

const rec = (input, read, out, ts = '2026-12-04T11:30:00.000Z') => ({ type: 'session.usage_record', timestamp: ts, data: { usage: { model: 'gpt-6-luna', inputTokens: input, cacheReadTokens: read, cacheWriteTokens: input - read, outputTokens: out } } });
const staleCheckpoint = { type: 'session.usage_checkpoint', data: { promptCacheBreakState: [{ conversation: 'main', models: {
  'mai-code-2-flash': { model: 'mai-code-2-flash', prompt_tokens: 500000, cache_read: 10000 },
  'gpt-6-luna': { model: 'gpt-6-luna', prompt_tokens: 72847, cache_read: 14112 } } }] } };

test('copilot: usage records replace the checkpoint estimate (stale model entries counted 7x too much)', () => {
  const st = {};
  for (const e of [{ type: 'model.call_start' }, rec(60000, 50000, 10), { type: 'assistant.message', data: { outputTokens: 10 } },
    { type: 'model.call_start' }, rec(72847, 14112, 452), staleCheckpoint]) parse('copilot', e, st, '.');
  assert.deepStrictEqual(st.usage, { in: 132847, cached: 64112, out: 10, ctx: 72847 });
});

test('copilot: without records the checkpoint counts only the model this turn ran', () => {
  const st = {};
  for (const e of [{ type: 'session.auto_mode_resolved', data: { chosenModel: 'gpt-6-luna' } }, { type: 'model.call_start' }, staleCheckpoint]) parse('copilot', e, st, '.');
  assert.deepStrictEqual(st.usage, { in: 72847, cached: 14112, out: 0, ctx: 72847 });
});

test('copilot: the session log gives this turn only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jamcp-')), id = 'sess1';
  fs.mkdirSync(path.join(dir, id));
  fs.writeFileSync(path.join(dir, id, 'events.jsonl'), [rec(900000, 0, 5, '2026-12-04T10:00:00.000Z'), { type: 'user.message' }, rec(70000, 14000, 400), rec(73000, 70000, 50, '2026-12-04T11:30:05.000Z')].map(e => JSON.stringify(e)).join('\n'));
  assert.deepStrictEqual(_copilotLogUsage(id, Date.parse('2026-12-04T11:29:59Z'), dir), { in: 143000, cached: 84000, out: 450, ctx: 73000 });
  assert.strictEqual(_copilotLogUsage('missing', 0, dir), null);
});

test('claude and opencode report the last model call as ctx', () => {
  const st = {};
  for (const e of [{ type: 'assistant', message: { usage: { input_tokens: 5, cache_read_input_tokens: 100000, cache_creation_input_tokens: 2000 }, content: [] } },
    { type: 'assistant', message: { usage: { input_tokens: 3, cache_read_input_tokens: 150000, cache_creation_input_tokens: 1000 }, content: [] } },
    { type: 'result', result: 'ok', usage: { input_tokens: 8, cache_read_input_tokens: 250000, cache_creation_input_tokens: 3000, output_tokens: 9 } }]) parse('claude', e, st, '.');
  assert.strictEqual(st.usage.ctx, 151003);
  assert.strictEqual(st.usage.in, 253008);
  const o = {};
  for (const t of [{ input: 10, cache: { read: 40000, write: 0 } }, { input: 20, cache: { read: 90000, write: 500 } }]) parse('opencode', { type: 'step_finish', part: { tokens: t } }, o, '.');
  assert.strictEqual(o.usage.ctx, 90520);
});

test('fresh offer: at 150k per call, again only 50k later', () => {
  assert.strictEqual(L.offerFresh(149000, 0), false);
  assert.strictEqual(L.offerFresh(190000, 0), true);
  assert.strictEqual(L.offerFresh(220000, 190000), false);
  assert.strictEqual(L.offerFresh(240000, 190000), true);
  assert.strictEqual(L.offerFresh(undefined, 0), false);
});

test('fresh blockers: open task, someone waiting, open issues, go round', () => {
  const members = ['claude', 'codex', 'opencode'];
  const args = board => ({ board, members, ai: 'claude' });
  assert.strictEqual(L.freshBlocker(args('- claude: build | files: a | done\n- codex: AFTER claude, review | files: none | done')), null);
  assert.match(L.freshBlocker(args('- claude: build | files: a | doing')), /open/);
  assert.match(L.freshBlocker(args('- claude: build | files: a | todo')), /open/);
  assert.strictEqual(L.freshBlocker(args('- claude: later | files: a | hold')), null, 'parked work is on the board, not in the seat');
  assert.match(L.freshBlocker({ ...args(''), openIssues: 2 }), /2 issues/);
  assert.match(L.freshBlocker({ ...args(''), goRound: true }), /go round/);
});

test('idle fresh: only past the cache life, with enough context, for seats whose cache life is known', () => {
  const now = Date.parse('2026-12-04T12:00:00Z');
  assert.strictEqual(L.idleFresh('copilot', now - 31 * 60e3, 250000, now), true);
  assert.strictEqual(L.idleFresh('copilot', now - 20 * 60e3, 250000, now), false);
  assert.strictEqual(L.idleFresh('copilot', now - 31 * 60e3, 40000, now), false);
  assert.strictEqual(L.idleFresh('claude', now - 59 * 60e3, 250000, now), false);
  assert.strictEqual(L.idleFresh('opencode', now - 9e6, 250000, now), false);
});

test('state line: done line, files, and INCOMPLETE when files were written without one', () => {
  assert.deepStrictEqual(L.stateLine({ files: ['a.js'], text: 'did x\n\ndone: built a (a.js)' }), { text: 'built a (a.js) · files: a.js', incomplete: false });
  assert.deepStrictEqual(L.stateLine({ files: ['a.js', 'b.js'], text: 'Halfway: a done, b next.' }), { text: 'INCOMPLETE: Halfway: a done, b next. · files: a.js, b.js', incomplete: true });
  assert.deepStrictEqual(L.stateLine({ text: 'Just an answer.' }), { text: 'no open work (last turn: chat answer)', incomplete: false });
  assert.strictEqual(L.stateLine({ text: 'ok\ndone: reviewed x' }).text, 'reviewed x');
});

test('auto reset only from CTX_AUTO per call', () => {
  assert.strictEqual(L.autoFresh(299000), false);
  assert.strictEqual(L.autoFresh(300000), true);
  assert.strictEqual(L.autoFresh(undefined), false);
});

test('full rules: new session, changed rules, every 12 turns, after a compaction', () => {
  const base = { sessionId: 's', key: 'k', sentKey: 'k', sinceFull: 3, ctx: 180000, prevCtx: 170000 };
  assert.strictEqual(L.needFullRules(base), false);
  assert.strictEqual(L.needFullRules({ ...base, sessionId: null }), true);
  assert.strictEqual(L.needFullRules({ ...base, key: 'k2' }), true);
  assert.strictEqual(L.needFullRules({ ...base, sinceFull: 12 }), true);
  assert.strictEqual(L.needFullRules({ ...base, ctx: 40000, prevCtx: 300000 }), true, 'context halved: the CLI compacted');
  assert.notStrictEqual(L.hashText('a'), L.hashText('b'));
});

test('extra claude seats: own name, claude CLI underneath, --model flag', () => {
  const A = require('../lib/adapters.cjs');
  assert.strictEqual(A.cliOf('haiku'), 'claude');
  assert.strictEqual(A.cliOf('codex'), 'codex');
  const a = A._argv('haiku', { cwd: '.' });
  assert.ok(a.includes('-p') && a[a.indexOf('--model') + 1] === 'claude-haiku-5-5');
  assert.ok(!A._argv('claude', { cwd: '.' }).includes('--model'));
  assert.strictEqual(A.configModel('sonnet'), 'claude-sonnet-5-5');
  assert.strictEqual(A.prettyModel(A.configModel('haiku')), 'Haiku 5.5');
});

test('a board review task after the author covers the after-commit review; hold, done and own lines do not', () => {
  const ms = ['claude', 'codex', 'haiku'];
  const b = s => `- claude: build x | files: a.js | done\n${s}`;
  assert.strictEqual(L.boardReviewer(b('- codex: AFTER claude, review that commit once | files: none | todo'), 'claude', ms), 'codex');
  assert.strictEqual(L.boardReviewer(b('- haiku: AFTER claude and codex, review a336023 | files: none | doing'), 'claude', ms), 'haiku');
  assert.strictEqual(L.boardReviewer(b('- codex: AFTER claude, review that commit | files: none | hold'), 'claude', ms), null);
  assert.strictEqual(L.boardReviewer(b('- codex: AFTER claude, review that commit | files: none | done'), 'claude', ms), null);
  assert.strictEqual(L.boardReviewer(b('- codex: review the docs | files: none | todo'), 'claude', ms), null);
  assert.strictEqual(L.boardReviewer(b('- codex: AFTER claude, write tests | files: t.js | todo'), 'claude', ms), null);
  assert.strictEqual(L.boardReviewer(b('- claude: AFTER codex, review it | files: none | todo'), 'claude', ms), null);
  assert.strictEqual(L.boardReviewer(b('- opencode: AFTER claude, review it | files: none | todo'), 'claude', ms), null);
});
