'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { describe: desc, format } = require('../lib/actlog.cjs');
const strip = s => s.replace(/\x1b\[[0-9;]*m|\x1b\][^\x07]*\x07/g, '');

test('claude: tool call, its result and a thinking pulse', () => {
  const a = desc('claude', { type: 'assistant', message: { content: [{ type: 'thinking', thinking: '' }, { type: 'tool_use', name: 'Bash', input: { command: 'git status', description: 'Show tree' } }] } });
  assert.deepStrictEqual(a.map(x => x.k), ['think', 'tool']);
  assert.strictEqual(a[1].text, 'git status');
  const r = desc('claude', { type: 'user', message: { content: [{ type: 'tool_result', is_error: true, content: [{ type: 'text', text: 'fatal: not a repo\nmore' }] }] } });
  assert.strictEqual(r[0].err, true);
  assert.deepStrictEqual(r[0].lines, ['fatal: not a repo', 'more']);
  assert.match(strip(format({ t: 0, ai: 'claude', ...a[0] })), /thinking…/);
});

test('codex: reasoning text and a failed command with exit code', () => {
  const t = desc('codex', { type: 'item.completed', item: { type: 'reasoning', text: 'Look at the parser first' } });
  assert.strictEqual(t[0].k, 'think');
  const c = desc('codex', { type: 'item.completed', item: { type: 'command_execution', command: 'npm test', exit_code: 1, aggregated_output: 'not ok 1\n' } });
  assert.deepStrictEqual(c.map(x => x.k), ['tool', 'out']);
  assert.match(strip(format({ t: 0, ai: 'codex', ...c[1] })), /✗ exit 1/);
});

test('gemini: a tool step is logged once, its result after', () => {
  const st = {}, ev = state => ({ event: 'step_update', step_update: { step_index: 2, step_type: 'tool', state, tool_name: 'read_file', duration_seconds: 0.4, tool_info: { parameters: { Path: 'a.txt' }, output: '3 lines' } } });
  assert.strictEqual(desc('gemini', ev('ACTIVE'), st).length, 1);
  assert.strictEqual(desc('gemini', ev('ACTIVE'), st).length, 0);          // repeated ACTIVE updates
  const d = desc('gemini', ev('DONE'), st);
  assert.strictEqual(d[0].k, 'out');
  assert.match(strip(format({ t: 0, ai: 'gemini', ...d[0] })), /✓.*0\.4s/);
});

test('recorded streams never throw and every entry formats to text', () => {
  const dir = path.join(__dirname, '..', 'spike');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')) : []) {
    const ai = f.startsWith('agy') ? 'gemini' : f.startsWith('codex') ? 'codex' : 'claude', st = {};
    for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!l.trim().startsWith('{')) continue;
      for (const x of desc(ai, JSON.parse(l), st)) assert.strictEqual(typeof format({ t: 0, ai, ...x }, 60), 'string');
    }
  }
});

test('end line shows time, a bar and tokens', () => {
  const s = strip(format({ t: 0, ai: 'claude', k: 'end', ms: 30000, ok: true, usage: { in: 12000, out: 800 }, calls: 4 }));
  assert.match(s, /done 30\.0s +█+░+ +in 12k · out 800 · 4 calls/);
});

test('a stale pane marker does not block /log from opening a new pane', () => {
  const os = require('os'), { toggle, FILE } = require('../lib/actlog.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'actlog-')), f = path.join(dir, FILE);
  fs.writeFileSync(f + '.view', String(process.pid));                  // a live pid, but an old heartbeat
  const old = new Date(Date.now() - 60000); fs.utimesSync(f + '.view', old, old);
  const wt = process.env.WT_SESSION; delete process.env.WT_SESSION;     // never open a real pane from a test
  try { assert.match(toggle(dir), /no Windows Terminal/); } finally { if (wt) process.env.WT_SESSION = wt; }
  assert.ok(!fs.existsSync(f + '.view'));
  assert.ok(!fs.existsSync(f + '.stop'));
  fs.rmSync(dir, { recursive: true, force: true });
});
