// jam glow: the Windows Terminal side. A "jam" profile runs shader/jam-glow.hlsl over the whole terminal; jam then
// draws a hidden data row (see the shader header) instead of the block meter. `jam --setup-glow` adds the profile
// (backup first); glowActive() tells whether this jam runs inside it (Windows Terminal sets WT_PROFILE_ID).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const GUID = '{31d8a48d-0c04-4308-91e4-c4874259c683}';
const SHADER = path.join(__dirname, '..', 'shader', 'jam-glow.hlsl');
const GLYPHS = path.join(__dirname, '..', 'shader', 'matrix-glyphs.png');   // the shader's `image` (matrix preset)

// Glow is on when jam runs in Windows Terminal and the shader is set for this tab: the jam profile, or (since
// 2026-11-30) the profile defaults, so `jam` in any tab glows. The shader is harmless elsewhere: no data row, no glow.
function glowActive() {
  if ((process.env.WT_PROFILE_ID || '').toLowerCase() === GUID) return true;
  if (!process.env.WT_SESSION) return false;
  const dir = path.dirname(SHADER).replace(/\\/g, '/').toLowerCase() + '/jam-glow';
  return settingsFiles().some(f => {
    try {
      const s = fs.readFileSync(f, 'utf8');
      const d = /"defaults"\s*:\s*\{([^{}]*)\}/.exec(s);
      const m = d && /"experimental\.pixelShaderPath"\s*:\s*"([^"]*)"/.exec(d[1]);
      return !!m && JSON.parse(`"${m[1]}"`).replace(/\\/g, '/').toLowerCase().startsWith(dir);   // jam-glow.hlsl or a live copy
    } catch { return false; }
  });
}

// Puts the shader (and its glyph image) into profiles.defaults (every tab). Text edit; null if not possible.
function withDefaultShader(s) {
  const r = withDefault(s, 'experimental.pixelShaderPath', SHADER);
  return r && (withDefault(r, 'experimental.pixelShaderImagePath', GLYPHS) || r);
}
function withDefault(s, name, value) {
  const key = JSON.stringify(name), val = JSON.stringify(value);
  const prop = /"defaults"\s*:/g;
  let m, open = -1;
  while ((m = prop.exec(s))) {
    let i = prop.lastIndex;
    while (/\s/.test(s[i] || '')) i++;
    if (s[i] === '{') { open = i; break; }
  }
  if (open < 0) return null;
  // Find this object's closing brace while ignoring braces inside strings and JSONC comments.
  let depth = 0, quote = false, escape = false, lineComment = false, blockComment = false, close = -1;
  for (let i = open; i < s.length; i++) {
    const c = s[i], n = s[i + 1];
    if (lineComment) { if (c === '\n') lineComment = false; continue; }
    if (blockComment) { if (c === '*' && n === '/') { blockComment = false; i++; } continue; }
    if (quote) { if (escape) escape = false; else if (c === '\\') escape = true; else if (c === '"') quote = false; continue; }
    if (c === '/' && n === '/') { lineComment = true; i++; continue; }
    if (c === '/' && n === '*') { blockComment = true; i++; continue; }
    if (c === '"') { quote = true; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { close = i; break; }
  }
  if (close < 0) return null;
  const inner = s.slice(open + 1, close);
  const existing = new RegExp(key.replace(/\./g, '\\.') + '\\s*:\\s*"(?:\\\\.|[^"\\\\])*"');
  if (existing.test(inner)) return s.slice(0, open + 1) + inner.replace(existing, `${key}: ${val}`) + s.slice(close);
  const hasProps = inner.trim().length > 0;
  return s.slice(0, open + 1) + `${s.includes('\r\n') ? '\r\n' : '\n'}        ${key}: ${val}${hasProps ? ',' : ''}` + inner + s.slice(close);
}

function settingsFiles() {
  const la = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const pk = path.join(la, 'Packages');
  const out = [];
  try {
    for (const d of fs.readdirSync(pk)) if (/^Microsoft\.WindowsTerminal/i.test(d)) out.push(path.join(pk, d, 'LocalState', 'settings.json'));
  } catch {}
  out.push(path.join(la, 'Microsoft', 'Windows Terminal', 'settings.json'));   // unpackaged install
  return out.filter(f => fs.existsSync(f));
}

// Adds (or updates) the jam profile in every Windows Terminal settings file found. Text edit, not JSON rewrite,
// so the user's comments and formatting survive. Returns a list of human-readable lines.
function setupGlow({ allTabs = false, startDir = '' } = {}) {
  const files = settingsFiles();
  if (!files.length) return ['Windows Terminal settings not found; is Windows Terminal installed?'];
  // a rerun without --start-dir keeps the folder chosen last time
  if (!startDir) for (const f of files) {
    try {
      const s = fs.readFileSync(f, 'utf8'), p = profileSpan(s);
      const m = p && /"startingDirectory"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(s.slice(p[0], p[1]));
      const d = m && JSON.parse(`"${m[1]}"`);
      if (d && !/^%USERPROFILE%[\\/]jam-projects$/i.test(d)) { startDir = d; break; }
    } catch {}
  }
  // the jam tab starts in its own folder (created here), so the AIs work there and not in the whole user folder
  fs.mkdirSync(startDir ? startDir.replace(/%([^%]+)%/g, (_, v) => process.env[v] || _) : path.join(os.homedir(), 'jam-projects'), { recursive: true });
  const node = process.execPath, jam = path.join(__dirname, '..', 'bin', 'jam.cjs');
  const fields = {
    name: 'jam', guid: GUID,
    commandline: `"${node}" "${jam}"`,
    startingDirectory: startDir || path.join('%USERPROFILE%', 'jam-projects'),   // the AIs have full access in it: not the whole user folder
    tabTitle: 'jam',
    'experimental.pixelShaderPath': SHADER,
    'experimental.pixelShaderImagePath': GLYPHS,
    hidden: false,
  };
  const body = Object.entries(fields).map(([k, v]) => `                ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
  const block = `            {\n${body}\n            }`;
  const lines = [];
  for (const f of files) {
    let s = fs.readFileSync(f, 'utf8');
    const backup = `${f}.bak-jam-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
    fs.copyFileSync(f, backup);
    const p = profileSpan(s);
    if (p === false) { lines.push(`${f}: could not locate the jam profile, left unchanged`); continue; }
    const eol = s.includes('\r\n') ? '\r\n' : '\n', blk = block.replace(/\n/g, eol);   // keep the file's line endings
    if (p) s = s.slice(0, p[0]) + blk + s.slice(p[1]);               // rerun: replace our profile, never add a second
    else {
      const m = /"list"\s*:\s*\[/.exec(s);
      if (!m) { lines.push(`${f}: no profiles list found, left unchanged`); continue; }
      s = s.slice(0, m.index + m[0].length) + eol + blk + ',' + s.slice(m.index + m[0].length);
    }
    // Every tab only on request (--all-tabs): each tab then compiles and runs the shader, even without jam.
    const all = allTabs ? withDefaultShader(s) : null;
    if (all) s = all;
    fs.writeFileSync(f, s);
    lines.push(`${f}: jam profile ready${all ? ', glow shader on for every tab' : ''} (backup: ${path.basename(backup)})`);
  }
  // New terminals start idle: the off shader has no Time dependency and redraws only on terminal changes.
  // /vibe on reloads the live preset only when the user explicitly enables it.
  try { offGlow(); lines.push('shader idle until /vibe on (no GPU animation in new tabs)'); } catch (e) { lines.push('could not install idle shader: ' + e.message); }
  lines.push(allTabs ? 'Open a new tab, type jam, then /vibe on with music playing.' : 'Open a new tab with the "jam" profile (it starts jam), then /vibe on with music playing. (jam --setup-glow --all-tabs: glow in every tab)');
  return lines;
}

// The jam profile object as [start of its line, after its closing brace]; null = not there, false = not locatable.
// The object's braces are the ones alone at the start of their line; the GUID itself contains { } too.
function profileSpan(s) {
  const at = s.indexOf(`"guid": "${GUID}"`);
  if (at < 0) return null;
  const lineStart = i => s.lastIndexOf('\n', i - 1) + 1;
  let a = at; while (a > 0 && !(s[a] === '{' && !s.slice(lineStart(a), a).trim())) a--;
  let b = at; while (b < s.length && !(s[b] === '}' && !s.slice(lineStart(b), b).trim())) b++;
  return a <= 0 || b >= s.length ? false : [lineStart(a), b + 1];
}

// Cuts s[a, b) out of a JSON list/object and the comma that separated it from its neighbour.
function cut(s, a, b) {
  let j = b; while (/\s/.test(s[j] || '')) j++;
  if (s[j] === ',') {                                                // it had a follower: take the comma after it
    let k = j + 1; while (s[k] === ' ' || s[k] === '\t') k++;
    if (s[k] === '\r') k++;
    if (s[k] === '\n' && (a === 0 || s[a - 1] === '\n')) k++;       // and its now-empty line
    return s.slice(0, a) + s.slice(k);
  }
  let i = a; while (i > 0 && /\s/.test(s[i - 1])) i--;
  if (s[i - 1] === ',') return s.slice(0, i - 1) + s.slice(b);       // it was last: take the comma before it
  return s.slice(0, a) + s.slice(b);
}

// jam --remove-glow: takes the jam profile and any jam shader in the profile defaults (--all-tabs) back out of
// every Windows Terminal settings file. Other profiles and settings stay as they are. Backup first.
function removeGlow() {
  const files = settingsFiles();
  if (!files.length) return ['Windows Terminal settings not found; nothing to remove.'];
  const lines = [];
  for (const f of files) {
    let s = fs.readFileSync(f, 'utf8');
    const before = s;
    const p = profileSpan(s);
    if (p === false) { lines.push(`${f}: could not locate the jam profile, left unchanged`); continue; }
    if (p) s = cut(s, p[0], p[1]);
    // shader settings that point at jam's files (only the defaults can hold them once the profile is gone)
    const ours = /"experimental\.pixelShader(?:Image)?Path"\s*:\s*"(?:\\.|[^"\\])*(?:jam-glow[^"]*\.hlsl|matrix-glyphs\.png)"/;
    for (let m; (m = ours.exec(s));) {
      const a = s.lastIndexOf('\n', m.index) + 1;
      s = cut(s, s.slice(a, m.index).trim() ? m.index : a, m.index + m[0].length);
    }
    if (s === before) { lines.push(`${f}: no jam settings found`); continue; }
    const backup = `${f}.bak-jam-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
    fs.copyFileSync(f, backup);
    fs.writeFileSync(f, s);
    lines.push(`${f}: jam profile and shader removed (backup: ${path.basename(backup)})`);
  }
  lines.push('Done. Your jam-projects folder and jam sessions (~/.jam) are left alone; delete them yourself if you want.');
  return lines;
}

// Windows Terminal only re-reads a shader when its path changes, not when the file changes. reloadGlow() copies
// jam-glow.hlsl to jam-glow.live-a.hlsl / -b.hlsl (alternating) and points the defaults there, so every save shows.
// The copy has the preset fixed (#define FIXED_PRESET): Terminal compiles the shader for every new tab, and with
// one preset the compiler drops the other 20 (~0.3 s instead of ~10 s per tab). No preset given = keep the current.
// The newest live copy's LAB_VARIANT (plasmalab's colour experiment), or null.
function liveVariant() {
  let best = null, t = 0;
  for (const n of ['a', 'b']) {
    const f = path.join(path.dirname(SHADER), `jam-glow.live-${n}.hlsl`);
    try { const st = fs.statSync(f); if (st.mtimeMs <= t) continue; const m = /^#define LAB_VARIANT (\d+)/m.exec(fs.readFileSync(f, 'utf8')); t = st.mtimeMs; best = m ? +m[1] : null; } catch {}
  }
  return best;
}
function livePreset() {
  let best = null, t = 0;
  for (const n of ['a', 'b']) {
    const f = path.join(path.dirname(SHADER), `jam-glow.live-${n}.hlsl`);
    try {
      const st = fs.statSync(f);
      if (st.mtimeMs <= t) continue;
      const m = /^#define FIXED_PRESET (\d+)/.exec(fs.readFileSync(f, 'utf8'));
      t = st.mtimeMs; best = m ? +m[1] : null;
    } catch {}
  }
  return best;
}
// Looks that come under another license live in shader/looks/*.hlsl (each with its own header) and are joined in
// front of jam-glow.hlsl only here, on the user's machine, so the files in the repo keep their own licenses.
const LOOKS = path.join(path.dirname(SHADER), 'looks');
function lookFiles() { try { return fs.readdirSync(LOOKS).filter(f => f.endsWith('.hlsl')).sort().map(f => path.join(LOOKS, f)); } catch { return []; } }
function shaderSource() { return [...lookFiles().map(f => fs.readFileSync(f, 'utf8')), fs.readFileSync(SHADER, 'utf8')].map(s => s.replace(/^﻿/, '')).join('\n'); }   // a BOM mid-file breaks the compiler
// eco (/vibe eco): the looks animate from jam's clock cells instead of the terminal's Time (JAM_CLOCK in the copy).
function liveEco() {
  let best = false, t = 0;
  for (const n of ['a', 'b']) {
    const f = path.join(path.dirname(SHADER), `jam-glow.live-${n}.hlsl`);
    try { const st = fs.statSync(f); if (st.mtimeMs <= t) continue; t = st.mtimeMs; best = /^#define JAM_CLOCK\b/m.test(fs.readFileSync(f, 'utf8')); } catch {}
  }
  return best;
}
// variant: plasmalab's colour experiment (LAB_VARIANT); eco: JAM_CLOCK; none given = keep the live one.
function reloadGlow(preset, variant, eco) {
  if (!Number.isInteger(preset)) preset = livePreset();
  if (!Number.isInteger(variant)) variant = liveVariant();
  eco = true;                                                        // smooth (the terminal's Time) is gone: see jam-glow.hlsl
  const defs = (Number.isInteger(preset) ? `#define FIXED_PRESET ${preset}.0\r\n` : '') + (Number.isInteger(variant) ? `#define LAB_VARIANT ${variant}\r\n` : '') + (eco ? '#define JAM_CLOCK 1\r\n' : '');
  return loadLive(defs + shaderSource(), true).map(l => l.endsWith('.hlsl') ? `shader reloaded (${l})` : l);
}

// /vibe off: the full shader reads Time, so Windows Terminal redraws it at the monitor rate even when it draws
// nothing (a 2070 Super at 40-90%, 2026-12-04). Off loads this one instead: no Time, so the terminal only redraws on
// change; it still paints jam's data cells with the background. /vibe on goes back via reloadGlow (no FIXED_PRESET
// in this copy, so livePreset() differs and jam reloads).
const OFF_SHADER = `Texture2D shaderTexture : register(t0);
SamplerState samplerState;
cbuffer PixelShaderSettings { float Time; float Scale; float2 Resolution; float4 Background; };
bool isTag(float c) { uint g = (uint)round(c * 255.0); return (g & 15u) == 3u; }
float4 main(float4 pos : SV_POSITION, float2 tex : TEXCOORD) : SV_TARGET {
  float4 col = shaderTexture.Sample(samplerState, tex);
  if (isTag(col.g) && col.b > 236.5 / 255.0) col.rgb = Background.rgb;   // jam's hidden data and marker cells
  return col;
}
`;
// Writes body into the next live copy and points every jam shader path at it (profile defaults AND the jam profile).
// add: also add the path to the profile defaults when no jam shader is in the file yet (reloadGlow), else skip it.
function loadLive(body, add = false) {
  const lines = [];
  for (const f of settingsFiles()) {
    const s = fs.readFileSync(f, 'utf8');
    const next = /jam-glow\.live-a\.hlsl/i.test(s) ? 'b' : 'a';
    const copy = path.join(path.dirname(SHADER), `jam-glow.live-${next}.hlsl`);
    const esc = JSON.stringify(path.dirname(SHADER)).slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const any = new RegExp(`"${esc}\\\\\\\\jam-glow(?:\\.live-[ab])?\\.hlsl"`, 'g');
    const has = any.test(s);
    if (!has && !add) continue;                                      // no jam shader in this file: nothing to switch
    fs.writeFileSync(copy, body);
    const r = has ? s.replace(any, JSON.stringify(copy)) : withDefault(s, 'experimental.pixelShaderPath', copy);
    if (!r) { lines.push(`${f}: no profile defaults found`); continue; }
    fs.writeFileSync(f, r);
    lines.push(path.basename(copy));
  }
  return lines;
}
function offGlow() { return loadLive(OFF_SHADER).map(l => l.endsWith('.hlsl') ? `shader off (${l})` : l); }

// The shader path is global (profile defaults): a jam that closes with vibe on left the live shader in every new
// tab, a plain PowerShell tab included (70% GPU on a 2070 Super, 2026-12-05). Each jam with vibe on keeps a file
// ~/.jam/vibe-on/<pid>; the last one to stop (/vibe off, /quit, tab closed) puts the off shader back.
const VIBE_DIR = path.join(process.env.JAM_HOME || path.join(os.homedir(), '.jam'), 'vibe-on');
function vibeHeld(on) {
  const f = path.join(VIBE_DIR, String(process.pid));
  try { if (on) { fs.mkdirSync(VIBE_DIR, { recursive: true }); fs.writeFileSync(f, ''); } else fs.rmSync(f, { force: true }); } catch {}
  if (on && !watcher) try {   // a killed jam runs no exit handler: a detached watchdog unloads the shader then
    watcher = require('child_process').spawn(process.execPath, [path.join(__dirname, 'glowwatch.cjs'), String(process.pid)], { detached: true, stdio: 'ignore', windowsHide: true, env: process.env });
    watcher.unref();
    watcher.on('exit', () => { watcher = null; });
  } catch {}
}
let watcher = null;
// Other running jams with vibe on (files of dead processes are removed).
function othersVibing() {
  let n = 0;
  try {
    for (const p of fs.readdirSync(VIBE_DIR)) {
      if (p === String(process.pid)) continue;
      try { process.kill(+p, 0); n++; } catch (e) { if (e.code === 'EPERM') n++; else try { fs.rmSync(path.join(VIBE_DIR, p), { force: true }); } catch {} }
    }
  } catch {}
  return n;
}
// This jam stops glowing: the off shader goes in unless another jam still has vibe on. Sync (runs in exit handlers).
function releaseGlow() {
  vibeHeld(false);
  if (othersVibing()) return ['another jam still has vibe on: shader left running'];
  return offGlow();
}

// True when jam-glow.hlsl changed since Windows Terminal last loaded a live copy (or none is in use yet).
function glowStale() {
  const t = f => { try { return fs.statSync(path.join(path.dirname(SHADER), f)).mtimeMs; } catch { return 0; } };
  const newest = Math.max(t('jam-glow.hlsl'), ...lookFiles().map(f => t(path.relative(path.dirname(SHADER), f))));
  return newest > Math.max(t('jam-glow.live-a.hlsl'), t('jam-glow.live-b.hlsl'));
}

// Does Shift+Enter make a new line in this terminal? Windows Terminal only sends something other than a plain Enter
// when settings.json binds shift+enter to sendInput ESC+CR/LF (Claude Code's /terminal-setup adds exactly that).
// Otherwise Ctrl+Enter (LF) is the key that works. (2026-12-01: the desktop has the binding, the laptop did not.)
// The binding must be linked to the sendInput (Codex review): inline ({ command: sendInput, keys: shift+enter }) or by
// id (keybindings: { id, keys } -> actions: { command: sendInput, id }). Objects nested one level deep are enough.
function bindsShiftEnter(s) {
  const objs = String(s).match(/\{(?:[^{}]|\{[^{}]*\})*\}/g) || [];
  const sends = o => /"sendInput"/i.test(o) && /"input"\s*:\s*"\\u001b\\[rn]"/i.test(o);
  const idOf = o => (/"id"\s*:\s*"([^"]+)"/.exec(o) || [])[1];
  return objs.filter(o => /"keys"\s*:\s*"shift\+enter"/i.test(o)).some(k => sends(k) || (idOf(k) && objs.some(a => a !== k && idOf(a) === idOf(k) && sends(a))));
}
function shiftEnterWorks() {
  if (!process.env.WT_SESSION) return false;
  return settingsFiles().some(f => { try { return bindsShiftEnter(fs.readFileSync(f, 'utf8')); } catch { return false; } });
}

// The glow looks; index = shader preset id (null = removed look, ids stay stable).
const PRESETS = [null, null, 'bloom', 'ripple', null, 'matrix', null, null, 'warp', null, 'shrooms', 'grid', 'dmt', 'acid', 'cubes', 'ayahuasca', 'wave', 'bounce', 'jelly', 'mescaline', 'glitch', 'eq', 'neon', 'ring', 'alien', 'plasma', 'plasmalab', 'alienlab', 'bloomlab'];
// Letters to change to turn a into b (typo check for /vibe <look>).
function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

module.exports = { PRESETS, editDistance, shiftEnterWorks, shaderSource, liveVariant, glowStale, reloadGlow, offGlow, releaseGlow, vibeHeld, othersVibing, VIBE_DIR, loadLive, liveEco, livePreset, GUID, SHADER, glowActive, setupGlow, removeGlow, settingsFiles, _test: { profileSpan, cut, bindsShiftEnter } };
