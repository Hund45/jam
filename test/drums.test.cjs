// Drums vs tones on synthetic 32-band spectra (no sound card needed): a bass line changing notes must not fire
// kicks; kicks, snares and hats are told apart; the tone level follows the bass line.
const assert = require('assert');
const { Analyzer } = require('../lib/audio.cjs');

const base = () => Array.from({ length: 32 }, (_, i) => 0.004 / Math.pow(1.15, i / 2));   // pink-ish bed
const run = (gen, ms = 8000) => {
  const a = new Analyzer(); const c = { kick: 0, snare: 0, hat: 0 }; let f;
  for (let t = 0; t < ms; t += 21) {
    f = a.push({ b: 0.02, m: 0.05, h: 0.05, s: gen(t) }, t);
    if (t > 600) { c.kick += f.kick; c.snare += f.snare; c.hat += f.hat; }
  }
  return { c, f };
};
// a hit: loud for one frame, then decaying over ~3 frames
const env = (t, period, off = 0) => { const p = (t + off) % period; return p < 21 ? 8 : p < 42 ? 4 : p < 63 ? 2 : 1; };

// Bass line: a loud steady note that changes every 500 ms (narrowband onsets). No kicks.
{ const { c } = run(t => { const s = base(); const note = 2 + (Math.floor(t / 500) % 3); s[note] *= 12; return s; });
  assert.strictEqual(c.kick, 0, 'bass line fired kicks: ' + c.kick); }

// Four-on-the-floor kick (40-120 Hz, broadband in its range) every 500 ms: ~one kick per beat, no snares/hats.
{ const { c } = run(t => { const s = base(), k = env(t, 500); for (let i = 0; i <= 6; i++) s[i] *= k; return s; });
  assert.ok(c.kick >= 13 && c.kick <= 15, 'kicks ' + c.kick); assert.strictEqual(c.snare, 0, 'snares ' + c.snare); assert.strictEqual(c.hat, 0, 'hats ' + c.hat); }

// Kick over the same bass line: still the kicks, not the notes.
{ const { c } = run(t => { const s = base(), k = env(t, 500); s[2 + (Math.floor(t / 333) % 3)] *= 12; for (let i = 0; i <= 6; i++) s[i] *= k; return s; });
  assert.ok(c.kick >= 13 && c.kick <= 15, 'kicks over bass ' + c.kick); }

// Snare on 2 and 4 (body 150-300 Hz + noise 2-8 kHz) every 1000 ms: snares, no kicks.
{ const { c } = run(t => { const s = base(), k = env(t, 1000, 500); for (let i = 7; i <= 11; i++) s[i] *= k; for (let i = 19; i <= 28; i++) s[i] *= k; return s; });
  assert.ok(c.snare >= 6 && c.snare <= 8, 'snares ' + c.snare); assert.strictEqual(c.kick, 0, 'kicks ' + c.kick); }

// Hi-hats (8-16 kHz only) every 250 ms: hats, no kicks or snares.
{ const { c } = run(t => { const s = base(), k = env(t, 250); for (let i = 27; i <= 31; i++) s[i] *= k; return s; });
  assert.ok(c.hat >= 26 && c.hat <= 30, 'hats ' + c.hat); assert.strictEqual(c.kick, 0, 'kicks ' + c.kick); assert.strictEqual(c.snare, 0, 'snares ' + c.snare); }

// Tone level: high while the bass line plays, falls when it stops.
{ const a = new Analyzer(); let f;
  for (let t = 0; t < 3000; t += 21) { const s = base(); s[3] *= 12; f = a.push({ b: 0.02, m: 0.05, h: 0.05, s }, t); }
  const on = f.tone;
  for (let t = 3000; t < 5000; t += 21) f = a.push({ b: 0.02, m: 0.05, h: 0.05, s: base() }, t);
  assert.ok(on > 0.8 && f.tone < on * 0.7, 'tone on ' + on.toFixed(2) + ' off ' + f.tone.toFixed(2)); }

console.log('drums ok');
