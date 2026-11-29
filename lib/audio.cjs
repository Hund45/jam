// Audio for jam's /vibe mode: what the computer is playing -> {bands[32], peaks[32], bass, mid, high, kick, snare} for Status.setAudio().
// lib/audio/capture.ps1 (WASAPI, compiled once into %TEMP%) streams raw band magnitudes; the Analyzer here turns them
// into 0..1 levels with automatic gain and simple onset detection. Pure Analyzer = testable without a sound card.
// Try it: node lib/audio.cjs [--device "What U Hear"|loopback] [--list]
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const readline = require('readline');

const SCRIPT = path.join(__dirname, 'audio', 'capture.ps1');
const DEFAULT_DEVICE = 'What U Hear';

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
    const kick = warm && this.onset(rb, b, 180, this.lastKick, now);
    const snare = warm && !kick && this.onset(rx, x, 140, this.lastSnare, now);
    if (kick) this.lastKick = now;
    if (snare) this.lastSnare = now;
    const bands = this.spectrum(f.s || []);
    return { bands, peaks: this.peaks.slice(0, bands.length), bass: rb.show, mid: rm.show, high: rh.show, kick, snare };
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
  let kicks = 0, snares = 0, kAt = 0, sAt = 0;
  const stop = startAudio({
    device,
    onInfo: i => console.log(i.ready ? `listening: ${i.device} (${i.mode}, ${i.rate} Hz)  ctrl+c to stop` : JSON.stringify(i)),
    onFrame: f => {
      const now = Date.now();
      if (f.kick) { kicks++; kAt = now; }
      if (f.snare) { snares++; sAt = now; }
      process.stdout.write(`\r bass ${bar(f.bass)}  mid ${bar(f.mid)}  high ${bar(f.high)}  ${now - kAt < 120 ? 'KICK' : '    '} ${now - sAt < 120 ? 'SNARE' : '     '}  k${kicks} s${snares} `);
    },
  });
  process.on('SIGINT', () => { stop(); process.stdout.write('\n'); process.exit(0); });
}
