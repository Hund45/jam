// jam's coloured status lines (ui.tint): AI names in their colour, status words coloured, the rest dim.
'use strict';
const assert = require('assert');
delete process.env.NO_COLOR;
const { EventEmitter } = require('events');
Object.defineProperty(process, 'stdout', { value: Object.assign(new EventEmitter(), { isTTY: true, columns: 80, write() { return true; } }), configurable: true });
const ui = require('../lib/ui.cjs');
const strip = s => s.replace(/\x1b\[[0-9;]*m/g, '');
const names = { claude: [217, 119, 87], codex: [200, 200, 200] };
const colourOf = (s, word) => (new RegExp(`\\x1b\\[38;2;(\\d+;\\d+;\\d+)m${word}`).exec(s) || [])[1];

const a = ui.tint('    claude finished; codex picks up its task now', names);
assert.strictEqual(strip(a), '    claude finished; codex picks up its task now', 'text unchanged');
assert.strictEqual(colourOf(a, 'claude'), '217;119;87', 'AI name in its own colour');
assert.strictEqual(colourOf(a, 'codex'), '200;200;200');
assert.strictEqual(colourOf(a, 'finished'), '120;200;120', 'finished is green');
assert.strictEqual(colourOf(a, 'picks up its task now'), '120;200;120', 'longest phrase wins');
assert.ok(a.startsWith('\x1b[2m') && a.endsWith('\x1b[22m'), 'the rest stays dim');

const b = ui.tint('    claude stopped without finishing; codex stays held', names);
assert.strictEqual(colourOf(b, 'stopped without finishing'), '230;110;90', 'red');
assert.strictEqual(colourOf(b, 'stays held'), '230;180;80', 'amber');
assert.strictEqual(colourOf(ui.tint('    lead: claude instead of codex', names), 'lead:'), '120;170;230', 'blue');

// no colouring inside other words or paths
const c = ui.tint('    rated: gpt-6-luna light (~/.jam/models.json) unfinished leader', names);
assert.ok(!/38;2;[\d;]+mfinished/.test(c) && !/38;2;[\d;]+mlead/.test(c), 'whole words only');

ui.setPlain(true);                                                // last: --plain cannot be switched off again
assert.strictEqual(ui.tint('claude finished', names), 'claude finished', '--plain: no colour at all');
require('fs').writeSync(1, 'tint ok\n');
