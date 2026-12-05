'use strict';
// Away-from-a-live-CLI behaviour of the adapters: what counts as "out of usage", which directories Gemini may see,
// and that a long Gemini prompt's temp file does not outlive the turn (2026-12-03 code review).
const assert = require('assert');
const path = require('path');
const os = require('os');
const fs = require('fs');
const A = require('../lib/adapters.cjs');

const CWD = path.resolve(__dirname, '..');
const HOME = os.homedir();

// Out of usage: only wording about limits. The bare words "quota" and "insufficient" used to match, so an ordinary
// "insufficient permissions" error marked that AI as exhausted and moved the lead.
for (const s of [
  'insufficient_quota',
  'You exceeded your current quota, please check your plan',
  'quota exceeded',
  'usage limit reached',
  '429 Too Many Requests',
  'rate limit hit',
  'rate-limit exceeded',
  'out of credits',
]) assert.ok(A._looksLimited(s), `should count as limited: ${s}`);

for (const s of [
  'insufficient permissions to read C:\\Users',
  'quota is 200000 tokens, 1200 used',
  'file not found',
  'exit code 1',
  'the model returned no text',
  '',
]) assert.ok(!A._looksLimited(s), `should not count as limited: ${s}`);

// Gemini's workspace: the project plus ~/memory. HOME itself is not added any more (it made the whole user folder
// part of the workspace). ~/AGENTS.md is deliberately not in it; see the note in argv().
const gargs = A._argv('gemini', { cwd: CWD, prompt: 'hello' });
assert.ok(gargs.includes(CWD), 'project dir');
assert.strictEqual(A.MEM, path.join(HOME, 'memory'), 'memory is ~/memory');
assert.ok(!gargs.includes(HOME), 'HOME is not a workspace dir');
// ~/memory is only added where it exists (a fresh clone / CI has none): opencode review 2026-12-03.
const hasMem = fs.existsSync(A.MEM);
assert.strictEqual(gargs.includes(A.MEM), hasMem, 'shared memory dir exactly when it exists');
assert.strictEqual(gargs.filter(a => a === '--add-dir').length, hasMem ? 2 : 1, 'project (+ memory), nothing else');

// Long prompts go to a temp file, and the file is removed when the turn ends.
A._dropGeminiTmp();
const long = 'x'.repeat(25000);
const largs = A._argv('gemini', { cwd: CWD, prompt: long });
assert.strictEqual(A._geminiTmp.size, 1, 'temp file tracked for cleanup');
const tmp = [...A._geminiTmp][0];
assert.ok(fs.existsSync(tmp), 'temp file written');
assert.strictEqual(fs.readFileSync(tmp, 'utf8'), long, 'temp file holds the prompt');
assert.ok(largs.some(a => a.startsWith('--print=') && a.includes(tmp)), 'prompt points agy at the file');
A._dropGeminiTmp();
assert.ok(!fs.existsSync(tmp), 'temp file deleted after the turn');
assert.strictEqual(A._geminiTmp.size, 0, 'tracking cleared');
A._dropGeminiTmp();                                                    // twice is harmless
assert.strictEqual(A._geminiTmp.size, 0);

// A short prompt goes through unchanged, with no file to clean up.
const sargs = A._argv('gemini', { cwd: CWD, prompt: 'short' });
assert.ok(sargs.some(a => a === '--print=short'), 'short prompt is passed inline');
assert.strictEqual(A._geminiTmp.size, 0);

// One turn's cleanup must not delete another turn's prompt file (claude review 2026-12-03).
{
  A._argv('gemini', { cwd: process.cwd(), prompt: 'x'.repeat(30000) });
  A._argv('gemini', { cwd: process.cwd(), prompt: 'y'.repeat(30000) });
  const [f1, f2] = [...A._geminiTmp];
  A._dropGeminiTmp([f1]);
  assert.ok(!fs.existsSync(f1) && fs.existsSync(f2), 'only the given file is removed');
  assert.deepStrictEqual([...A._geminiTmp], [f2]);
  A._dropGeminiTmp();
  assert.ok(!fs.existsSync(f2) && A._geminiTmp.size === 0);
}
// Copilot gets the prompt as a -p argument too: a long one goes through a file (spawn ENAMETOOLONG, 2026-12-03).
{
  const big = 'z'.repeat(40000);
  const cargs = A._argv('copilot', { cwd: CWD, prompt: big });
  const p = cargs[cargs.indexOf('-p') + 1];
  assert.ok(p.length < 1000 && /jam-copilot-/.test(p), 'copilot gets a short pointer to the file');
  const f = [...A._geminiTmp][0];
  assert.strictEqual(fs.readFileSync(f, 'utf8'), big);
  A._dropGeminiTmp();
  const s = A._argv('copilot', { cwd: CWD, prompt: 'hi' });
  assert.strictEqual(s[s.indexOf('-p') + 1], 'hi', 'short prompt inline');
  assert.strictEqual(A._geminiTmp.size, 0);
}
// Copilot progress shows live: commentary messages and tool starts (a board task showed nothing for 3.5 min).
{
  const st = { text: '' };
  assert.deepStrictEqual(A._parse('copilot', { type: 'assistant.message', data: { phase: 'commentary', content: ' Checking the board. ' } }, st, CWD), [{ say: 'Checking the board.' }]);
  const [t] = A._parse('copilot', { type: 'tool.execution_start', data: { toolName: 'powershell', arguments: { command: 'curl.exe -sS http://127.0.0.1:9980/' } } }, st, CWD);
  assert.match(t.act, /^powershell  curl\.exe/);
  const [u] = A._parse('copilot', { type: 'tool.execution_start', data: { toolName: 'web_fetch', arguments: { url: 'http://127.0.0.1:9980/' } } }, st, CWD);
  assert.strictEqual(u.act, 'web_fetch  http://127.0.0.1:9980/', 'URLs are not treated as paths (opencode review)');
  const [r] = A._parse('copilot', { type: 'tool.execution_start', data: { toolName: 'read_powershell', arguments: { shellId: 'abc-123' } } }, st, CWD);
  assert.strictEqual(r.act, 'read_powershell  ', 'ids are not shown');
  assert.deepStrictEqual(A._parse('copilot', { type: 'tool.execution_start', data: { toolName: 'report_intent', arguments: { intent: 'x' } } }, st, CWD), []);
  assert.deepStrictEqual(A._parse('copilot', { type: 'assistant.message', data: { content: '' } }, st, CWD), [], 'empty tool-call messages stay silent');
  A._parse('copilot', { type: 'assistant.message', data: { phase: 'final_answer', content: 'done' } }, st, CWD);
  assert.strictEqual(st.text, 'done', 'final answer still the reply');
}
for (const t of ['rate_limit_error', 'Rate-limit hit', 'usage_limit_reached']) assert.ok(A._looksLimited(t), t);

// Deny lists for the AIs without Claude's hook (2026-12-03): enforced by the CLI, switchable with JAM_GUARD=off.
{
  const cargs = A._argv('copilot', { cwd: process.cwd(), prompt: 'hi' });
  for (const c of A.DENY_CMDS) assert.strictEqual(cargs[cargs.indexOf(`shell(${c})`) - 1], '--deny-tool', c);
  const cfg = JSON.parse(A._guardEnv('opencode').OPENCODE_CONFIG_CONTENT);
  for (const c of A.DENY_CMDS) assert.ok(cfg.permission.bash[c] === 'deny' && cfg.permission.bash[c + ' *'] === 'deny', c);
  assert.ok(A.DENY_CMDS.includes('rm') && A.DENY_CMDS.includes('Remove-Item') && A.DENY_CMDS.includes('git push'));
  assert.ok(cfg.permission.bash['git * push *'] === 'deny', 'opencode also denies git -C <dir> push');
  assert.deepStrictEqual(A._guardEnv('copilot'), {}, 'only opencode gets the env config');
  process.env.JAM_GUARD = 'off';
  assert.ok(!A._argv('copilot', { cwd: process.cwd(), prompt: 'hi' }).includes('--deny-tool'));
  assert.deepStrictEqual(A._guardEnv('opencode'), {});
  delete process.env.JAM_GUARD;
}

// Numbered seats for every CLI family (2026-12-05): made from the base seat on demand.
require('node:test')('ensureSeat makes codex2 / gemini3 / opencode2 from their base; bad names are refused', () => {
  const A = require('../lib/adapters.cjs');
  assert.strictEqual(A.ensureSeat('codex2'), true);
  assert.strictEqual(A.cliOf('codex2'), 'codex');
  assert.strictEqual(A.AIS.codex2.name, 'Codex 2');
  assert.strictEqual(A.configModel('codex2'), A.configModel('codex'));         // same account, same model
  assert.strictEqual(A.ensureSeat('opencode2'), true);
  assert.strictEqual(A.cliOf('opencode2'), 'opencode');
  assert.strictEqual(A.ensureSeat('haiku2'), true);                             // a copy of a copy keeps CLI + model
  assert.strictEqual(A.cliOf('haiku2'), 'claude');
  assert.strictEqual(A.configModel('haiku2'), 'claude-haiku-5-5');
  assert.strictEqual(A.ensureSeat('gemini3'), true);
  assert.ok(A.AIS.gemini3.experimental);                                        // inherits the base seat's warning
  for (const bad of ['CLAUDE4', 'Codex2', 'codex1', 'codex0', 'nobody2', 'codex-2', 'codex_2', '']) assert.strictEqual(A.ensureSeat(bad), false, bad);
  assert.strictEqual(A.ensureSeat('claude'), true);
});
