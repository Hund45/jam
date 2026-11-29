// Typing while the AIs work: visible on the status line, Enter queues, leftovers land in the next input bar.
const { EventEmitter } = require('events');
const assert = require('assert');
const fakeIn = Object.assign(new EventEmitter(), { isTTY: true, setRawMode() {}, setEncoding() {}, resume() {}, pause() {}, isPaused() { return false; } });
let written = '';
const fakeOut = Object.assign(new EventEmitter(), { isTTY: true, columns: 80, write(s) { written += s; return true; } });
Object.defineProperty(process, 'stdin', { value: fakeIn, configurable: true });
Object.defineProperty(process, 'stdout', { value: fakeOut, configurable: true });
delete process.env.NO_COLOR;
const ui = require('../lib/ui.cjs');
const vis = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
const key = (s, k) => fakeIn.emit('keypress', s, k || { name: s, sequence: s });
const log = [];

const status = new ui.Status();
status.start('claude', { color: [217, 119, 87], label: 'claude' });
let cancelled = false, mPressed = 0;
const off = ui.onCancelKey(() => { cancelled = true; }, k => { if (k === 'm') { mPressed++; return true; } });
for (const c of 'hi there') key(c, { name: c === ' ' ? 'space' : c, sequence: c });
assert.ok(vis(written.split('\r').pop()).includes('› hi there'), 'typing shows on the status line'); log.push('typing visible while working');
assert.strictEqual(mPressed, 0, 'm inside a word is text, not a shortcut'); log.push('m inside a word is typed');
key('\r', { name: 'return', sequence: '\r' });
assert.ok(vis(written.split('\r').pop()).includes('1 queued'), 'queued count shown'); log.push('enter queues');
key('m', { name: 'm', sequence: 'm' });
assert.strictEqual(mPressed, 1, 'm on an empty line is the shortcut'); log.push('m on empty line = shortcut');
key('x', { name: 'x', sequence: 'x' });
off(); status.stop();
assert.strictEqual(ui.takeQueued(), 'hi there'); assert.strictEqual(ui.takeQueued(), undefined); log.push('queued message delivered once');
assert.ok(!cancelled); log.push('no accidental cancel');
(async () => {
  const p = ui.input({ labelFor: () => ({ text: 'x', colors: [[1, 2, 3]], plain: 'x' }), history: [] });
  fakeIn.emit('data', 'y\r');
  assert.strictEqual(await p, 'xy'); log.push('unsent typing lands in the next input bar');
  process.stderr.write('ok: ' + log.join(', ') + '\n');
})().catch(e => { console.error('FAIL after: ' + log.join(', '), e); process.exit(1); });
