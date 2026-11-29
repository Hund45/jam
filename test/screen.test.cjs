// Replays jam's terminal output through a tiny VT emulator and checks the final screen: footer anchored at the
// bottom, output above it, no leftover rows from earlier frames. Prints the screen for a visual check.
const { EventEmitter } = require('events');
const assert = require('assert');
const COLS = 72;

class Screen {
  constructor() { this.rows = [[]]; this.r = 0; this.c = 0; }
  line(i) { while (this.rows.length <= i) this.rows.push([]); return this.rows[i]; }
  write(s) {
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\x1b') {
        const m = /^\x1b\[(\??)([0-9;]*)([A-Za-z~])/.exec(s.slice(i));
        if (!m) continue;
        i += m[0].length - 1;
        const n = parseInt(m[2] || '1', 10), cmd = m[3];
        if (m[1]) continue;                                        // ?25h, ?2004h
        if (cmd === 'A') this.r = Math.max(0, this.r - n);
        else if (cmd === 'B') this.r += n;
        else if (cmd === 'C') this.c = Math.min(COLS - 1, this.c + n);
        else if (cmd === 'K') this.line(this.r).length = Math.min(this.line(this.r).length, this.c);
        else if (cmd === 'J') { this.line(this.r).length = Math.min(this.line(this.r).length, this.c); this.rows.length = this.r + 1; }
        continue;                                                  // m (colours) ignored
      }
      if (ch === '\r') { this.c = 0; continue; }
      if (ch === '\n') { this.r++; this.line(this.r); continue; }
      if (this.c >= COLS) { this.r++; this.c = 0; }
      const l = this.line(this.r);
      while (l.length < this.c) l.push(' ');
      l[this.c++] = ch;
    }
  }
  text() { return this.rows.map(r => r.join('').replace(/\s+$/, '')); }
}

const scr = new Screen();
const fakeIn = Object.assign(new EventEmitter(), { isTTY: true, setRawMode() {}, setEncoding() {}, resume() {}, pause() {}, isPaused() { return false; } });
const fakeOut = Object.assign(new EventEmitter(), { isTTY: true, columns: COLS, write(s) { scr.write(s); return true; } });
Object.defineProperty(process, 'stdin', { value: fakeIn, configurable: true });
Object.defineProperty(process, 'stdout', { value: fakeOut, configurable: true });
delete process.env.NO_COLOR;
const ui = require('../lib/ui.cjs');
const labelFor = b => ({ text: '→ claude · Opus 5.5', colors: [[217, 119, 87]], right: 'claude 53k · codex 80k', plain: '→ claude' });

(async () => {
  fakeOut.write('\n  jam · full access · C:\\Projects\\jam\n');
  const p = ui.input({ labelFor, history: [] });
  fakeIn.emit('data', 'lets work on jam!');
  fakeIn.emit('data', '\r');
  await p;
  const status = new ui.Status();
  status.start('claude', { color: [217, 119, 87], label: 'claude' });
  status.start('codex', { color: [16, 163, 127], label: 'codex' });
  const off = ui.workInput({ labelFor, history: [], onCancel() {} });
  status.log('  │ claude  read  NOW.md');
  fakeIn.emit('data', 'also check the');
  status.log('  │ codex   run   git status');
  status.log('');
  status.log(' ● claude  Opus 5.5 · 4.2k tokens\n\n   I will take the footer, codex takes /td.');
  fakeIn.emit('data', ' tests');
  status.draw();
  const working = scr.text();
  off(); status.stop();
  const p2 = ui.input({ labelFor, history: [] });
  const idle = scr.text();
  fakeIn.emit('data', '\x03'); await p2;

  const show = t => t.map(l => '  |' + l).join('\n');
  process.stderr.write('--- while working ---\n' + show(working) + '\n--- idle afterwards ---\n' + show(idle) + '\n');
  const w = working.join('\n');
  assert.ok(w.indexOf('I will take the footer') < w.search(/claude [▁▂▃▄▅▆▇]{5}/), 'answers above the status row');
  assert.ok(w.search(/codex [▁▂▃▄▅▆▇]{5}/) < w.indexOf('also check the tests'), 'status row above the input band');
  assert.strictEqual((w.match(/enter queues/g) || []).length, 1, 'exactly one footer on screen (no leftovers)');
  assert.strictEqual((w.match(/→ claude · Opus 5.5/g) || []).length, 1, 'one band label');
  assert.ok(working[working.length - 1].includes('enter queues'), 'footer is the last thing on screen');
  const i = idle.join('\n');
  assert.ok(!/[▁▂▃▄▅▆▇]{5}/.test(i), 'equalizers gone when idle');
  assert.ok(i.includes('› lets work on jam!'), 'sent message kept as a compact line');
  assert.ok(i.includes('also check the tests'), 'unsent text carried into the idle band');
  assert.strictEqual((i.match(/enter sends/g) || []).length, 1, 'one idle footer');
  process.stderr.write('ok: footer anchored, output above it, no leftovers, idle band takes over\n');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
