#!/usr/bin/env node
'use strict';
// A/B cost of a shader change: alternates the committed shader (git <rev>, default HEAD) and the working copy for
// one look, N rounds each, and prints the median Windows Terminal 3D-engine share of each side. Alternating matters:
// a single reading moves by 2x with what is on screen and the GPU clock (2026-12-04).
//   node scripts/vibe-ab.cjs <look> [--rounds 4] [--rev HEAD] [--secs 3]
const { execFileSync } = require('child_process');
const path = require('path');
const glow = require('../lib/glow.cjs');
const { wtShare, settle, PRESETS } = require('./vibe-bench.cjs');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
const rounds = +opt('--rounds', 4), rev = opt('--rev', 'HEAD'), secs = +opt('--secs', 3);
const look = args[0] || 'bloom', id = PRESETS.indexOf(look);
if (id < 0) { console.error(`unknown look ${look}`); process.exit(1); }

const root = path.join(__dirname, '..');
const git = f => execFileSync('git', ['-C', root, 'show', `${rev}:${f}`], { encoding: 'utf8' });
const looks = execFileSync('git', ['-C', root, 'ls-tree', '--name-only', rev, 'shader/looks/'], { encoding: 'utf8' }).split('\n').filter(f => f.endsWith('.hlsl')).sort();
const strip = s => s.replace(/^﻿/, '');
const old = [...looks.map(git), git('shader/jam-glow.hlsl')].map(strip).join('\n');
const defs = `#define FIXED_PRESET ${id}.0\r\n` + (Number.isInteger(glow.liveVariant()) ? `#define LAB_VARIANT ${glow.liveVariant()}\r\n` : '');
const sides = { [rev]: defs + old, work: defs + glow.shaderSource() };
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const med = a => { const b = [...a].sort((x, y) => x - y); return b.length % 2 ? b[b.length >> 1] : (b[b.length / 2 - 1] + b[b.length / 2]) / 2; };

const before = { preset: glow.livePreset(), variant: glow.liveVariant(), eco: glow.liveEco() };
const got = { [rev]: [], work: [] };
let skipped = 0;
try {
  for (let r = 0; r < rounds; r++) for (const k of Object.keys(sides)) {
    glow.loadLive(sides[k]); sleep(1500);
    // a side that never loaded reads ~3% and would score as a huge win: drop the whole round (opencode)
    if (!settle()) { if (k === 'work') got[rev].pop(); skipped++; console.log(`round ${r + 1}: ${k} never settled, round skipped`); break; }
    got[k].push(wtShare(secs));
  }
} finally { glow.reloadGlow(before.preset ?? undefined, before.variant ?? undefined, before.eco); }
if (skipped) console.log(`${skipped} round(s) skipped`);
for (const k of Object.keys(got)) console.log(`${look} ${k.padEnd(5)} median ${med(got[k]).toFixed(1)} %  (${got[k].map(v => v.toFixed(0)).join(' ')})`);
