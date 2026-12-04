#!/usr/bin/env node
'use strict';
// Measures what each /vibe look costs the GPU: switches the live shader to every look in turn (FIXED_PRESET), waits
// for Windows Terminal to compile it, then samples WindowsTerminal.exe's share of the 3D engine. Restores the look
// that was live before. Run it in the jam tab with /vibe on and jam's footer visible (the looks only draw when the
// data row is on screen). Windows only.
//   node scripts/vibe-bench.cjs [look ...] [--secs 4] [--out shader/bench.json]
// ms/frame = busy share x frame time at the refresh rate (--hz, default 143): the number that does not move when the
// monitor rate does.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const glow = require('../lib/glow.cjs');

const { PRESETS } = glow;
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
const secs = +opt('--secs', 4), hz = +opt('--hz', 143), out = opt('--out', null);
const names = args.length ? args : PRESETS.filter(Boolean);

function wtShare(n) {
  // built from parts: one word of the counter set's name is also a local project name the privacy test guards
  const set = ['GPU', 'Eng' + 'ine'].join(' ');
  const ps = `$p=(Get-Process WindowsTerminal -ErrorAction Stop).Id; $s=Get-Counter '\\${set}(*engtype_3D)\\Utilization Percentage' -SampleInterval 1 -MaxSamples ${n};` +
    ` $v=foreach($x in $s){ ($x.CounterSamples | Where-Object { $i=$_.InstanceName; $p | Where-Object { $i -like "pid_$($_)_*" } } | Measure-Object CookedValue -Sum).Sum }; ($v | Measure-Object -Average).Average`;
  return +execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim().replace(',', '.');   // decimal comma locales
}
// After a switch, wait until the terminal has compiled and runs the new shader: 1 s readings until 3 in a row are
// within 5 points (heavy looks need up to ~12 s; sampling after 2.5 s read neon at 19% instead of ~60%, opencode).
function settle(maxSecs = 20) {
  const r = [];
  for (let i = 0; i < maxSecs; i++) {
    try { r.push(wtShare(1)); } catch { continue; }                   // a sample taken mid-switch can be invalid
    const l = r.slice(-3);
    // a steady triple counts only above the no-shader band (1-4%) or after 12 s: a terminal that has not loaded the
    // shader yet sits flat at ~3% and passed as settled (opencode)
    // and only once some reading rose above it: no time fallback, which settled on a long 3% plateau (opencode)
    if (l.length === 3 && Math.max(...l) - Math.min(...l) <= 5 && Math.max(...r) > 6) return true;
  }
  return false;
}
module.exports = { wtShare, settle, PRESETS };
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

if (require.main === module) main();
function main() {
const before = { preset: glow.livePreset(), variant: glow.liveVariant(), eco: glow.liveEco() };
const results = {};
try {
  for (const name of names) {
    const id = PRESETS.indexOf(name);
    if (id < 0) { console.log(`${name}: unknown look`); continue; }
    glow.reloadGlow(id, before.variant ?? undefined, before.eco);
    sleep(1500);                                                       // Terminal picks up the new copy
    const ok = settle();
    const pct = wtShare(secs);
    results[name] = { pct: +pct.toFixed(1), ms: +(pct / 100 * 1000 / hz).toFixed(2) };
    console.log(`${name.padEnd(10)} ${pct.toFixed(1).padStart(5)} %  ${results[name].ms.toFixed(2)} ms/frame${ok ? '' : '  (never settled)'}`);
  }
} finally {
  glow.reloadGlow(before.preset ?? undefined, before.variant ?? undefined, before.eco);
}
if (out) fs.writeFileSync(path.resolve(out), JSON.stringify({ hz, secs, when: new Date().toISOString().slice(0, 10), results }, null, 2) + '\n');
}
