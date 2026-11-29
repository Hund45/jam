// Analyzer: synthetic band magnitudes -> levels and beat flags (no sound card needed).
const assert = require('assert');
const { Analyzer } = require('../lib/audio.cjs');

// Silence: no beats, levels at zero.
{ const a = new Analyzer(); let beats = 0, f;
  for (let i = 0; i < 200; i++) { f = a.push({ b: 0, m: 0, h: 0 }, i * 21); beats += f.kick + f.snare; }
  assert.strictEqual(beats, 0); assert.strictEqual(f.bass, 0); }

// Four-on-the-floor at 120 bpm (kick every 500 ms) over quiet pad: one kick per beat, no snares.
{ const a = new Analyzer(); let kicks = 0, snares = 0;
  for (let t = 0; t < 8000; t += 21) {
    const hit = t % 500 < 42;
    const f = a.push({ b: hit ? 0.3 : 0.03, m: 0.05, h: 0.04 }, t);
    kicks += f.kick; snares += f.snare;
  }
  assert.ok(kicks >= 14 && kicks <= 16, 'kicks ' + kicks); assert.strictEqual(snares, 0, 'snares ' + snares); }

// Backbeat snare on 2 and 4 (every 1000 ms, offset 500): snares counted, no kicks.
{ const a = new Analyzer(); let kicks = 0, snares = 0;
  for (let t = 0; t < 8000; t += 21) {
    const hit = (t + 500) % 1000 < 42;
    const f = a.push({ b: 0.03, m: hit ? 0.25 : 0.05, h: hit ? 0.3 : 0.04 }, t);
    kicks += f.kick; snares += f.snare;
  }
  assert.ok(snares >= 7 && snares <= 8, 'snares ' + snares); assert.strictEqual(kicks, 0, 'kicks ' + kicks); }

// Steady loud tone: auto gain settles, no repeated triggers, level near 1.
{ const a = new Analyzer(); let beats = 0, f;
  for (let t = 0; t < 5000; t += 21) { f = a.push({ b: 0.2, m: 0.2, h: 0.2 }, t); if (t > 200) beats += f.kick + f.snare; }
  assert.strictEqual(beats, 0); assert.ok(f.bass > 0.9); }

console.log('audio ok');

// Spectrum: 16 bands, pink-ish music reads as a fairly even row; one loud band stands out; silence goes dark.
{ const a = new Analyzer(); let f;
  const pink = Array.from({ length: 16 }, (_, i) => 0.004 / Math.pow(1.15, i));
  for (let t = 0; t < 2000; t += 21) f = a.push({ b: 0.02, m: 0.05, h: 0.05, s: pink }, t);
  assert.strictEqual(f.bands.length, 16);
  assert.ok(Math.min(...f.bands) > 0.9, 'pink even ' + f.bands.map(v => v.toFixed(2)));
  const spike = pink.slice(); spike[3] *= 30;
  for (let t = 2000; t < 4000; t += 21) f = a.push({ b: 0.02, m: 0.05, h: 0.05, s: spike }, t);
  assert.ok(f.bands[3] > 0.95 && f.bands[10] < 0.25, 'spike ' + f.bands.map(v => v.toFixed(2)));
  for (let t = 4000; t < 6000; t += 21) f = a.push({ b: 0, m: 0, h: 0, s: new Array(16).fill(0) }, t);
  assert.ok(Math.max(...f.bands) < 0.01, 'silence ' + f.bands); }
console.log('spectrum ok');
