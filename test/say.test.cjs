// A message an AI writes mid-turn (before a tool call) must reach jam live as a 'say' event; the final answer must not.
'use strict';
const assert = require('assert');
const { _parse: parse } = require('../lib/adapters.cjs');

const run = (ai, events) => { const st = { text: '' }, out = []; for (const e of events) out.push(...parse(ai, e, st, process.cwd())); return { st, out }; };
const says = out => out.filter(a => typeof a !== 'string').map(a => a.say);

// claude: text, tool, text, tool, final text
let { out } = run('claude', [
  { type: 'assistant', message: { content: [{ type: 'text', text: 'Open github.com/login/device, code AB-12' }] } },
  { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'gh auth refresh' } }] } },
  { type: 'assistant', message: { content: [{ type: 'text', text: 'checking' }, { type: 'tool_use', name: 'Bash', input: { command: 'gh auth status' } }] } },
  { type: 'assistant', message: { content: [{ type: 'text', text: 'All done.' }] } },
  { type: 'result', result: 'All done.', session_id: 's' },
]);
assert.deepStrictEqual(says(out), ['Open github.com/login/device, code AB-12', 'checking']);
assert.ok(out.some(a => typeof a === 'string' && a.startsWith('bash')), 'tool activity still reported');

// codex: earlier agent messages come through in full, the last one is the answer
const long = 'x'.repeat(300);
({ out } = run('codex', [
  { type: 'item.completed', item: { type: 'agent_message', text: long } },
  { type: 'item.completed', item: { type: 'agent_message', text: 'final' } },
]));
assert.deepStrictEqual(says(out), [long]);
console.log('say ok');
