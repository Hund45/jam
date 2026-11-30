// Audio for jam's /vibe mode: what the computer is playing -> {bands[64], peaks[64], bass, mid, high, kick, snare} for Status.setAudio().
// lib/audio/capture.ps1 (WASAPI, compiled once into %TEMP%) streams raw band magnitudes; the Analyzer here turns them
// into 0..1 levels with automatic gain and simple onset detection. Pure Analyzer = testable without a sound card.
// Try it: node lib/audio.cjs [--device "What U Hear"|loopback] [--list]
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const readline = require('readline');

const SCRIPT = path.join(__dirname, 'audio', 'capture.ps1');
const DEFAULT_DEVICE = 'loopback';   // whatever the default speakers/headphones play; /vibe device <name> picks an input

class Analyzer {
  constructor(o = {}) {
    this.sens = o.sensitivity || 1;          // >1 = more beats, <1 = fewer
    this.st = {};
    for (const k of ['b', 'm', 'h', 'x']) this.st[k] = { avg: 0, peak: 0.02, prev: 0, show: 0 };
    this.lastKick = -1e9; this.lastSnare = -1e9; this.n = 0;
    this.topDb = -60; this.show = [];           // spectrum: one shared gain (in dB) so bands keep their real balance
  }
  band(k, v) {
    const s = this.st[k];
    s.peak = Math.max(v, s.peak * 0.996, 0.02);  // auto gain: follows the loudest recent hit, forgets over ~5 s
    const level = Math.min(1, v / s.peak);
    s.show = Math.max(level, s.show * 0.82);    // fast attack, soft release (calm bars)
    const r = { level, show: s.show, avg: s.avg, prev: s.prev, peak: s.peak };
    s.avg = s.avg * 0.9 + v * 0.1;
    s.prev = v;
    return r;
  }
  onset(r, v, gap, last, now) {
    return now - last >= gap && v > r.avg * (1.35 / this.sens) && v - r.prev > r.peak * 0.12 / this.sens && v > r.peak * 0.3;
  }
  push(f, now = Date.now()) {
    const b = +f.b || 0, m = +f.m || 0, h = +f.h || 0, x = m * 0.4 + h;
    const rb = this.band('b', b), rm = this.band('m', m), rh = this.band('h', h), rx = this.band('x', x);
    const warm = ++this.n > 8;                       // no beats until the averages have some history
    let kick, snare, hat = false, tone = rb.show;
    // the spectrum comes in 64 bands (finer bars); drum detection was tuned on 32, so it hears pairs merged (energy sum)
    const s64 = Array.isArray(f.s) && f.s.length >= 64 ? f.s : null;
    const s = s64 ? Array.from({ length: 32 }, (_, i) => Math.sqrt(((+s64[2 * i] || 0) ** 2 + (+s64[2 * i + 1] || 0) ** 2) / 2))
      : Array.isArray(f.s) && f.s.length >= 32 ? f.s : null;
    if (s) {                                         // full spectrum: drums and tones told apart (see drums())
      const d = this.drums(s, now, warm);
      kick = d.kick; snare = d.snare; hat = d.hat; tone = d.tone;
    } else {                                         // only the three broad levels: the old onset rules
      kick = warm && this.onset(rb, b, 180, this.lastKick, now);
      snare = warm && !kick && this.onset(rx, x, 140, this.lastSnare, now);
    }
    if (kick) this.lastKick = now;
    if (snare) this.lastSnare = now;
    const bands = this.spectrum(f.s || []);
    return { bands, peaks: this.peaks.slice(0, bands.length), bass: rb.show, mid: rm.show, high: rh.show, kick, snare, hat, tone };
  }
  // Drums vs tones, live (a causal take on harmonic/percussive separation). Per band, the median of its last 9
  // frames (~190 ms) is the steady part: a tone. What jumps above it is new; and a drum is new across several
  // neighbouring bands at once (a frequency median of 5), while a new bass or vocal note is new in only one or
  // two. So a bass line changing notes no longer fires kicks. From the drum part:
  //   kick  = drum energy 40-110 Hz        snare = body 150-300 Hz together with noise 2-8 kHz
  //   hat   = drum energy 8-16 kHz on its own (not part of a snare)
  // tone = the steady low end (40-250 Hz) as a smooth 0..1 level: the bass line, without the drum hits.
  drums(s, now, warm) {
    const n = 32, H = this.hist || (this.hist = Array.from({ length: n }, () => []));
    const med = a => { const c = a.slice().sort((p, q) => p - q); return c[c.length >> 1]; };
    const harm = new Array(n), perc = new Array(n);
    for (let i = 0; i < n; i++) {
      const v = +s[i] || 0, h = H[i];
      harm[i] = h.length ? med(h) : v;
      perc[i] = Math.max(0, v - harm[i] * 1.2);
      h.push(v); if (h.length > 9) h.shift();
    }
    const pf = perc.map((_, i) => med(perc.slice(Math.max(0, i - 2), Math.min(n, i + 3))));   // broadband only
    const sum = (a, lo, hi) => { let t = 0; for (let i = lo; i <= hi; i++) t += a[i]; return t; };
    const kE = sum(pf, 0, 5), bodyE = sum(pf, 7, 11), noiseE = sum(pf, 20, 27), hE = sum(pf, 28, 31);
    const sE = Math.min(bodyE * 2, noiseE) ;                // a snare needs both its body and its rattle
    const kick = warm && this.hit('kick', kE, 200, now);
    const snare = warm && !kick && this.hit('snare', sE, 150, now);
    const hat = warm && !snare && this.hit('hat', hE, 90, now);
    const tl = sum(harm, 0, 11);
    const ts = this.toneSt || (this.toneSt = { peak: 1e-6, show: 0 });
    ts.peak = Math.max(tl, ts.peak * 0.997, 1e-6);
    ts.show = ts.show * 0.8 + Math.min(1, tl / ts.peak) * 0.2;   // smooth: a level, not a trigger
    return { kick, snare, hat, tone: ts.show };
  }
  // Onset on one drum signal: well above its own recent average and spread, rising, louder than a fraction of
  // its recent peak, and not too soon after the last one.
  hit(name, e, gap, now) {
    const st = (this.hits || (this.hits = {}))[name] || (this.hits[name] = { avg: 0, dev: 0, peak: 1e-6, prev: 0, last: -1e9 });
    st.peak = Math.max(e, st.peak * 0.995, 1e-6);
    const on = now - st.last >= gap && e > st.prev && e > st.avg + 1.5 * st.dev / this.sens && e > st.peak * 0.25 / this.sens && e > 1e-6;
    st.avg = st.avg * 0.92 + e * 0.08;
    st.dev = st.dev * 0.92 + Math.abs(e - st.avg) * 0.08;
    st.prev = e;
    if (on) st.last = now;
    return on;
  }
  // Bands -> 0..1 bars. Music falls ~2.7 dB/octave, so tilt the highs up (~1.15x per half octave), show the top
  // 36 dB under one shared, slowly falling ceiling; fast attack, soft release. Peaks = caps that drift down slowly.
  spectrum(raw) {
    const RANGE = 36, n = raw.length || 1, tilt = Math.pow(1.15, 16 / n);
    const db = raw.map((v, i) => v > 0 ? 20 * Math.log10(v * Math.pow(tilt, i)) : -200);
    const loud = Math.max(-200, ...db);
    this.topDb = Math.max(loud, this.topDb - 0.06, -60);   // ceiling forgets ~3 dB/s; floor so silence stays dark
    this.peaks = this.peaks || [];
    return db.map((d, i) => {
      const lvl = Math.max(0, Math.min(1, (d - (this.topDb - RANGE)) / RANGE));
      const v = (this.show[i] = Math.max(lvl, (this.show[i] || 0) * 0.85));
      this.peaks[i] = Math.max(v, (this.peaks[i] || 0) - 0.012);   // ~0.5 per second
      return v;
    });
  }
}

// Starts capture. onFrame gets {bass, mid, high, kick, snare}; onInfo gets {ready|info|error,...}. Returns stop().
function startAudio({ device = DEFAULT_DEVICE, sensitivity = 1, onFrame = () => {}, onInfo = () => {} } = {}) {
  const ps = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Device', device],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const an = new Analyzer({ sensitivity });
  let stopped = false;
  readline.createInterface({ input: ps.stdout }).on('line', line => {
    let j; try { j = JSON.parse(line); } catch { return; }
    if ('b' in j) onFrame(an.push(j));
    else onInfo(j);
  });
  let err = '';
  ps.stderr.on('data', d => { err += d; });
  ps.on('error', e => onInfo({ error: e.message }));
  ps.on('exit', code => { if (!stopped && code) onInfo({ error: (err.trim().split('\n').pop() || `audio helper exited ${code}`) }); });
  return function stop() { stopped = true; try { ps.stdin.end(); } catch {} setTimeout(() => { try { ps.kill(); } catch {} }, 500).unref(); };
}

function listDevices() {
  return new Promise(resolve => {
    const ps = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-List'], { windowsHide: true });
    let o = ''; ps.stdout.on('data', d => { o += d; });
    ps.on('close', () => resolve(o.split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)));
  });
}

module.exports = { Analyzer, startAudio, listDevices, DEFAULT_DEVICE };

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a.includes('--list')) { listDevices().then(l => l.forEach(d => console.log(d.capture ? `capture   ${d.capture}` : `playback  ${d.playback}`))); return; }
  const di = a.indexOf('--device');
  const device = di >= 0 ? a[di + 1] : DEFAULT_DEVICE;
  const bar = v => '█'.repeat(Math.round(v * 20)).padEnd(20, '·');
  let kicks = 0, snares = 0, hats = 0, kAt = 0, sAt = 0, hAt = 0;
  const stop = startAudio({
    device,
    onInfo: i => console.log(i.ready ? `listening: ${i.device} (${i.mode}, ${i.rate} Hz)  ctrl+c to stop` : JSON.stringify(i)),
    onFrame: f => {
      const now = Date.now();
      if (f.kick) { kicks++; kAt = now; }
      if (f.snare) { snares++; sAt = now; }
      if (f.hat) { hats++; hAt = now; }
      const lit = (at, w) => now - at < 120 ? w : ' '.repeat(w.length);
      process.stdout.write(`\r bass tone ${bar(f.tone || 0)}  ${lit(kAt, 'KICK')} ${lit(sAt, 'SNARE')} ${lit(hAt, 'HAT')}  k${kicks} s${snares} h${hats} `);
    },
  });
  process.on('SIGINT', () => { stop(); process.stdout.write('\n'); process.exit(0); });
}
