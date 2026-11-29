// Footer while the AIs work: the same input band under the equalizers, Enter queues, esc stops,
// output goes above the footer, unsent text carries into the next idle band.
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
const labelFor = () => ({ text: '→ claude', colors: [[217, 119, 87]], plain: '→ claude' });
const log = [];

(async () => {
  const status = new ui.Status();
  let cancelled = 0;
  status.start('claude', { color: [217, 119, 87], label: 'claude' });
  const off = ui.workInput({ labelFor, history: [], onCancel: () => cancelled++ });
  written = '';
  fakeIn.emit('data', 'hi there');
  const frame = vis(written);
  assert.ok(/claude [▁▂▃▄▅▆▇]{5}/.test(frame), 'equalizer drawn in the footer'); log.push('equalizers in the footer');
  assert.ok(frame.includes('hi there'), 'typing shows in the band'); log.push('typing visible in the band');
  assert.ok(frame.indexOf('claude ') < frame.indexOf('hi there'), 'status row above the band'); log.push('status row above the band');
  assert.ok(frame.includes('enter queues a message'), 'working hint shown'); log.push('working hint');
  fakeIn.emit('data', '\r');
  assert.ok(vis(written).includes('1 queued'), 'queued count shown'); log.push('enter queues');
  written = '';
  status.log('  │ claude  read lib/ui.cjs');
  const after = vis(written);
  assert.ok(after.indexOf('read lib/ui.cjs') < after.lastIndexOf('enter queues'), 'output printed above the footer'); log.push('output goes above the footer');
  fakeIn.emit('data', '\x1b');
  assert.strictEqual(cancelled, 1, 'esc stops the AIs'); log.push('esc stops');
  fakeIn.emit('data', 'left');
  off(); status.stop();
  assert.strictEqual(ui.takeQueued(), 'hi there'); assert.strictEqual(ui.takeQueued(), undefined); log.push('queued message delivered once');
  const p = ui.input({ labelFor, history: [] });
  fakeIn.emit('data', 'over\r');
  assert.strictEqual(await p, 'leftover'); log.push('unsent text lands in the next band');
  assert.ok(/› leftover/.test(vis(written)), 'sent message echoed compactly'); log.push('sent message stays as a compact line');
  process.stderr.write('ok: ' + log.join(', ') + '\n');
})().catch(e => { console.error('FAIL after: ' + log.join(', '), e); process.exit(1); });
