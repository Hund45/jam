// Picker redraw must climb over every physical line it drew (wrapped rows included), or the header repeats.
const { EventEmitter } = require('events');
const assert = require('assert');
const fakeIn = Object.assign(new EventEmitter(), { isTTY: true, setRawMode() {}, setEncoding() {}, resume() {}, pause() {} });
const writes = [];
const COLS = 50;
const fakeOut = Object.assign(new EventEmitter(), { isTTY: true, columns: COLS, write(s) { writes.push(s); return true; } });
Object.defineProperty(process, 'stdin', { value: fakeIn });
Object.defineProperty(process, 'stdout', { value: fakeOut });
const ui = require('../lib/ui.cjs');

const vis = s => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
const phys = block => block.replace(/\n$/, '').split('\n').reduce((n, r) => n + Math.max(1, Math.ceil(vis(r).length / COLS)), 0);
const items = ['claude', 'codex', 'gemini'].map((k, i) => ({
  key: k, meta: { label: k, color: [200, 100, 50], experimental: i === 2 ? 'x' : '' }, model: 'Some Long Model Name (high)',
  usage: { go: true, line: 'Weekly 72% left, resets Thursday 18:00 local time, plenty of words here' }, checked: true,
}));
(async () => {
  const p = ui.picker(items, { canResume: true });
  for (const k of ['down', 'down', 'up', 'space']) fakeIn.emit('keypress', '', { name: k });
  fakeIn.emit('keypress', '\r', { name: 'return' });
  const r = await p;
  assert.deepStrictEqual(r, { action: 'start', keys: ['claude', 'gemini'] }); // codex toggled off
  // Every render after the first starts with "climb N" where N = physical lines of the previous render.
  const idx = writes.map((w, i) => w.includes('who') ? i : -1).filter(i => i >= 0);
  const renders = idx.map(i => writes[i]);
  for (let n = 1; n < idx.length; n++) {
    const m = /^\x1b\[(\d+)A\x1b\[0J$/.exec(writes[idx[n] - 1]);
    assert.ok(m, 'render ' + n + ' is preceded by a climb');
    assert.strictEqual(+m[1], phys(renders[n - 1]), `render ${n}: climbs ${m[1]}, drew ${phys(renders[n - 1])}`);
  }
  process.stderr.write(`ok: ${renders.length} renders, each climb matches the wrapped height\n`);
})().catch(e => { process.stderr.write('FAIL ' + e.stack + '\n'); process.exit(1); });
