// A message an AI writes mid-turn (before a tool call) must reach jam live as a 'say' event; the final answer must not.
'use strict';
const assert = require('assert');
const { _parse: parse, _countCommands: count } = require('../lib/adapters.cjs');

const run = (ai, events) => { const st = { text: '' }, out = []; for (const e of events) out.push(...parse(ai, e, st, process.cwd())); return { st, out }; };
const says = out => out.filter(a => a.say).map(a => a.say);

// claude: text, tool, text, tool, final text
let { out } = run('claude', [
  { type: 'assistant', message: { content: [{ type: 'text', text: 'Open github.com/login/device, code AB-12' }] } },
  { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'gh auth refresh' } }] } },
  { type: 'assistant', message: { content: [{ type: 'text', text: 'checking' }, { type: 'tool_use', name: 'Bash', input: { command: 'gh auth status' } }] } },
  { type: 'assistant', message: { content: [{ type: 'text', text: 'All done.' }] } },
  { type: 'result', result: 'All done.', session_id: 's' },
]);
assert.deepStrictEqual(says(out), ['Open github.com/login/device, code AB-12', 'checking']);
assert.ok(out.some(a => a.act && a.act.startsWith('bash') && a.cmds === 1), 'tool activity still reported, with its command count');

// codex: earlier agent messages come through in full, the last one is the answer
const long = 'x'.repeat(300);
({ out } = run('codex', [
  { type: 'item.completed', item: { type: 'agent_message', text: long } },
  { type: 'item.completed', item: { type: 'agent_message', text: 'final' } },
]));
assert.deepStrictEqual(says(out), [long]);

// gemini: agy streams pre-tool text via agent_response text_delta; flush on tool or newer step_index, last response is st.text
let st;
({ st, out } = run('gemini', [
  { event: 'init', conversation_id: 'c1' },
  { event: 'step_update', step_update: { step_index: 0, state: 'DONE', step_type: 'user_input' } },
  { event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Checking pac' } },
  { event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'kage version.' } },
  { event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: '\n' } },
  { event: 'step_update', step_update: { step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { parameters: { Path: require('path').join(process.cwd(), 'package.json') } } } },
  { event: 'step_update', step_update: { step_index: 2, state: 'DONE', step_type: 'tool', tool_name: 'read_file' } },
  { event: 'step_update', step_update: { step_index: 4, state: 'ACTIVE', step_type: 'agent_response', text_delta: '`jam-local` ' } },
  { event: 'step_update', step_update: { step_index: 4, state: 'ACTIVE', step_type: 'agent_response', text_delta: '`0.1.0`' } },
  { event: 'step_update', step_update: { step_index: 4, state: 'DONE', step_type: 'agent_response', text_delta: '\n' } },
  { event: 'result', result: { conversation_id: 'c1', status: 'SUCCESS', response: 'Checking package version.\n`jam-local` `0.1.0`\n', usage: { input_tokens: 19664, output_tokens: 379, thinking_tokens: 299, cache_read_tokens: 11085 } } },
]));
assert.deepStrictEqual(says(out), ['Checking package version.']);
assert.strictEqual(st.text, '`jam-local` `0.1.0`');
assert.strictEqual(st.sessionId, 'c1');
assert.ok(out.includes('read_file  package.json'), 'tool activity still reported');

// gemini: a newer agent_response step_index also flushes the earlier one without a tool in between
({ st, out } = run('gemini', [
  { event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'First thought.' } },
  { event: 'step_update', step_update: { step_index: 2, state: 'DONE', step_type: 'agent_response', text_delta: 'Final answer.' } },
  { event: 'result', result: { response: 'First thought.\nFinal answer.' } },
]));
assert.deepStrictEqual(says(out), ['First thought.']);
assert.strictEqual(st.text, 'Final answer.');

// gemini: fallback splits glued status lines from result.response when nothing streamed
({ st, out } = run('gemini', [
  { event: 'init', conversation_id: 'c2' },
  { event: 'result', result: { conversation_id: 'c2', response: 'Checking logs.\nAll clear.' } },
]));
assert.deepStrictEqual(says(out), ['Checking logs.']);
assert.strictEqual(st.text, 'All clear.');
// commands inside one shell call: Codex packs several into one line
assert.strictEqual(count('node --version; git --version; echo hi'), 3);
assert.strictEqual(count('cd x && git status | head -1'), 2, 'a pipe is one command');
assert.strictEqual(count(`echo "a; b" && echo 'c && d'`), 2, 'separators inside quotes do not count');
assert.strictEqual(count('$x = $(a; b); echo $x'), 2, 'subexpressions are one command');
assert.strictEqual(count(''), 1);
assert.strictEqual(count('Add-Type x\n$r = 1; $y = 2\n$bmp.Save()'), 1, 'a multi-line script is one command');
const ui = require('../lib/ui.cjs');
const tbl = ui.render('| a | b |\n|---|---|\n| `x \\| y` | 1 |').replace(/\x1b\[[0-9;]*m/g, '');
assert.ok(tbl.includes('x | y') && tbl.split('\n')[2].split('│').length === 2, 'escaped pipe stays inside its table cell');
console.log('say ok');
