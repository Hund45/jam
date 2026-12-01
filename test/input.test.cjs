// Drives ui.input() with a fake TTY: keystrokes in, final value + no crash out.
const { EventEmitter } = require('events');
const assert = require('assert');

const fakeIn = Object.assign(new EventEmitter(), {
  isTTY: true, paused: true,
  setRawMode() {}, setEncoding() {}, resume() { this.paused = false; }, pause() { this.paused = true; }, isPaused() { return this.paused; },
});
let written = '';
const fakeOut = Object.assign(new EventEmitter(), { isTTY: true, columns: 40, write(s) { written += s; return true; } });
Object.defineProperty(process, 'stdin', { value: fakeIn, configurable: true });
Object.defineProperty(process, 'stdout', { value: fakeOut, configurable: true });
delete process.env.NO_COLOR;
delete require.cache[require.resolve('../lib/ui.cjs')];
const ui = require('../lib/ui.cjs');
ui.setPlain(false);

const labelFor = b => ({ text: '→ test ' + b.length, colors: [[200, 100, 50]], plain: '→ test' });
async function run(keys, history = []) {
  const p = ui.input({ labelFor, history });
  for (const k of keys) fakeIn.emit('data', k);
  return p;
}
const log = [];
(async () => {
  assert.strictEqual(await run(['h', 'e', 'l', 'l', 'o', '\r']), 'hello'); log.push('typing');
  assert.strictEqual(await run(['a', 'b', 'c', '\x7f', 'x', '\r']), 'abx'); log.push('backspace');
  assert.strictEqual(await run(['a', 'c', '\x1b[D', 'b', '\r']), 'abc'); log.push('left arrow + insert');
  assert.strictEqual(await run(['line one\r\nline two\r\n', '\r']), 'line one\nline two'); log.push('multi-line paste stays, enter sends');
  const hist = ['older', 'newest'];
  assert.strictEqual(await run(['\x1b[A', '\r'], hist.slice()), 'older'.length ? 'older' : ''); log.push('history up');
  assert.strictEqual(await run(['x'.repeat(100), '\r']), 'x'.repeat(100)); log.push('long line wraps');
  assert.strictEqual(await run(['abc', '\x1b', 'z', '\r']), 'z'); log.push('esc clears');
  assert.strictEqual(await run(['\x03']), null); log.push('ctrl+c quits');
  assert.strictEqual(await run(['a', '\x1b[H', '\x1b[3~', 'b', '\r']), 'b'); log.push('home + delete');
  assert.strictEqual(await run(['hel', 'lo\r']), 'hello'); log.push('fast typing: "lo\\r" in one chunk submits');
  assert.strictEqual(await run(['\x1b[200~first\r\nsec', 'ond\r\n\x1b[201~', '\r']), 'first\nsecond'); log.push('bracketed paste across chunks');
  assert.strictEqual(await run(['\x1b[200~one line\x1b[201~\r']), 'one line'); log.push('bracketed paste then enter in same chunk');
  assert.strictEqual(await run(['a\r\nb', '\r']), 'a\nb'); log.push('unbracketed multi-line paste');
  assert.strictEqual(await run(['@all hi', '\x1b\r', 'there', '\r']), '@all hi\nthere'); log.push('shift+enter (ESC+CR) = new line');
  assert.strictEqual(await run(['a', '\n', 'b', '\r']), 'a\nb'); log.push('ctrl+enter (LF) = new line');
  assert.strictEqual(await run(['a\\', '\r', 'b', '\r']), 'a\nb'); log.push('backslash+enter = new line');
  assert.strictEqual(await run(['a', '\x1b[13;2u', 'b', '\r']), 'a\nb'); log.push('kitty shift+enter = new line');
  assert.strictEqual(await run(['a', '\x1b[27;2;13~', 'b', '\r']), 'a\nb'); log.push('xterm shift+enter = new line');
  {
    const seen = [];
    ui.setNewlineKey('shift+enter', k => seen.push(k));
    await run(['a', '\x1b\r', 'b', '\r']);
    assert.deepStrictEqual(seen, [], 'same key: nothing to learn');
    await run(['a', '\n', 'b', '\r']);
    assert.deepStrictEqual(seen, ['ctrl+enter']); assert.strictEqual(ui.newlineKey(), 'ctrl+enter');
    const at = written.length, p = ui.input({ labelFor, history: [] }); fakeIn.emit('data', '\r'); await p;
    const drawn = written.slice(at);
    assert.ok(drawn.includes('ctrl+enter new line') && !drawn.includes('shift+enter new line'), 'hint shows only the learned key');
    ui.setNewlineKey('ctrl+enter', null); log.push('new-line key is learned and shown in the hint');
  }
  assert.strictEqual(await run(['abc', '\x1b', 'x', '\r']), 'x'); log.push('esc alone still clears');
  const UP = '\x1b[A', DOWN = '\x1b[B', HIST = ['old prompt'];
  assert.strictEqual(await run(['line1', '\x1b\r', 'line2', UP, 'X', '\r'], HIST.slice()), 'line1X\nline2'); log.push('up moves into the line above, not history');
  assert.strictEqual(await run(['abcdef', '\x1b\r', 'xy', '\x1b[D', UP, 'Z', '\r'], HIST.slice()), 'aZbcdef\nxy'); log.push('up keeps the column');
  assert.strictEqual(await run(['ab', '\x1b\r', 'cd', UP, '\x1b[H', DOWN, 'Q', '\r'], HIST.slice()), 'ab\nQcd'); log.push('down moves into the line below');
  assert.strictEqual(await run(['one line', UP, '\r'], HIST.slice()), 'old prompt'); log.push('up on the first line still browses history');
  assert.strictEqual(await run(['ab', '\x1b\r', 'cd', '\x1b[H', 'X', '\r']), 'ab\nXcd'); log.push('home = start of current line');
  assert.strictEqual(await run(['ab', '\x1b\r', 'cd', UP, '\x1b[F', 'X', '\r']), 'abX\ncd'); log.push('end = end of current line');
  assert.strictEqual(await run(['hello big world', '\x1b[1;5D', '\x1b[1;5D', 'X', '\r']), 'hello Xbig world'); log.push('ctrl+left jumps words');
  assert.strictEqual(await run(['x'.repeat(50), UP, 'Y', '\r']), 'x'.repeat(15) + 'Y' + 'x'.repeat(35)); log.push('up moves within a wrapped long line');
  {
    const p = ui.input({ labelFor, history: [] });
    fakeIn.emit('data', '\x1b[200~pasted');                      // end marker never comes
    await new Promise(r => setTimeout(r, 500));
    fakeIn.emit('data', ' typed'); fakeIn.emit('data', '\r');
    assert.strictEqual(await p, 'pasted typed'); log.push('lost paste end marker does not swallow typing');
  }
  assert.ok(written.includes('\x1b[?25l'), 'hardware cursor hidden for the drawn prompt cursor'); log.push('hardware cursor hidden');
  assert.ok(written.includes('\x1b[7m') && written.includes('\x1b[27m'), 'drawn inverse-video prompt cursor'); log.push('drawn prompt cursor');
  assert.ok(written.includes('\x1b[?2004h'), 'bracketed paste switched on'); log.push('bracketed paste mode on');
  // Between bands nothing is open, but keys must not get lost: they land in the next band.
  fakeIn.emit('data', 'typed in the gap');
  assert.strictEqual(await run(['!', '\r']), 'typed in the gap!'); log.push('keys typed between bands are kept');
  fakeIn.emit('data', 'queued in the gap\r');
  assert.strictEqual(ui.takeQueued(), 'queued in the gap'); log.push('enter between bands queues');
  let rawOff = 0; fakeIn.setRawMode = v => { if (!v) rawOff++; };
  await run(['x', '\r']); await run(['y', '\r']);
  assert.strictEqual(rawOff, 0, 'raw mode never switched off between bands'); log.push('raw mode held for the session');
  assert.ok(!/undefined|NaN/.test(written), 'no undefined/NaN in output'); log.push('clean output');
  process.stderr.write('ok: ' + log.join(', ') + String.fromCharCode(10));
})().catch(e => { console.error('FAIL after: ' + log.join(', ') + '\n', e); process.exit(1); });
