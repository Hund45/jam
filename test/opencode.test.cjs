'use strict';
// OpenCode seat: its `run --format json` stream (shape recorded from OpenCode 2.2.2) -> answer, steps, session, tokens,
// and the activity log's full paths (file claims use them).
const test = require('node:test');
const assert = require('assert');
const path = require('path');
const { _parse: parse, configModel, AIS } = require('../lib/adapters.cjs');
const actlog = require('../lib/actlog.cjs');
const project = require('../lib/project.cjs');

const CWD = path.join(__dirname, '..');
const file = path.join(CWD, 'notes', 'note.txt');
const ev = [
  { type: 'step_start', sessionID: 'ses_1', part: { type: 'step-start' } },
  { type: 'text', sessionID: 'ses_1', part: { type: 'text', text: 'Writing the note now.' } },
  { type: 'tool_use', sessionID: 'ses_1', part: { type: 'tool', tool: 'write', state: { status: 'completed', input: { path: file, content: 'hi' }, output: 'Created file successfully: note.txt' } } },
  { type: 'step_finish', sessionID: 'ses_1', part: { type: 'step-finish', tokens: { input: 5466, output: 70, reasoning: 195, cache: { read: 4096, write: 0 } } } },
  { type: 'step_start', sessionID: 'ses_1', part: { type: 'step-start' } },
  { type: 'text', sessionID: 'ses_1', part: { type: 'text', text: 'pong' } },
];

test('parse: last text is the answer, earlier text and tools are steps, tokens add up, session kept', () => {
  const st = {}, acts = [];
  for (const e of ev) acts.push(...parse('opencode', e, st, CWD));
  assert.strictEqual(st.text, 'pong');
  assert.strictEqual(st.sessionId, 'ses_1');
  assert.deepStrictEqual(st.usage, { in: 5466 + 4096, cached: 4096, out: 70 + 195, ctx: 9562 });
  assert.deepStrictEqual(acts.map(a => a.say || a.act), ['Writing the note now.', `write  ${path.join('notes', 'note.txt')}`]);
  const err = {};
  parse('opencode', { type: 'error', error: { name: 'ProviderError', data: { message: 'free model is rate limited' } } }, err, CWD);
  assert.strictEqual(err.error, 'free model is rate limited');
});

test('activity log: tool calls carry the full path, so claims and project adoption see the edit', () => {
  const entries = ev.flatMap(e => actlog.describe('opencode', e));
  const tool = entries.find(x => x.k === 'tool');
  assert.deepStrictEqual([tool.tool, tool.text], ['write', file]);
  assert.deepStrictEqual(project.editedPaths(tool), [file]);
  assert.ok(entries.some(x => x.k === 'out' && !x.err));
});

test('seat and model: listed as OpenCode; JAM_OPENCODE_MODEL wins, else a model is always set', () => {
  assert.strictEqual(AIS.opencode.name, 'OpenCode');
  const old = process.env.JAM_OPENCODE_MODEL;
  process.env.JAM_OPENCODE_MODEL = 'opencode/some-model';
  assert.strictEqual(configModel('opencode'), 'opencode/some-model');
  delete process.env.JAM_OPENCODE_MODEL;
  assert.ok(configModel('opencode').length > 0);
  if (old !== undefined) process.env.JAM_OPENCODE_MODEL = old;
});

test('opencode runs with its own private server (--standalone) and still resumes its session', () => {
  const { _argv } = require('../lib/adapters.cjs');
  const a = _argv('opencode', { sessionId: 'ses_x', cwd: '.' });
  assert.ok(a.includes('--standalone'));
  assert.deepStrictEqual(a.slice(a.indexOf('--session'), a.indexOf('--session') + 2), ['--session', 'ses_x']);
});
