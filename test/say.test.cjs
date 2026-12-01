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
