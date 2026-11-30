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
  const want = SHADER.replace(/\\/g, '/').toLowerCase();
  return settingsFiles().some(f => {
    try {
      const s = fs.readFileSync(f, 'utf8');
      const d = /"defaults"\s*:\s*\{([^{}]*)\}/.exec(s);
      const m = d && /"experimental\.pixelShaderPath"\s*:\s*"([^"]*)"/.exec(d[1]);
      return !!m && JSON.parse(`"${m[1]}"`).replace(/\\/g, '/').toLowerCase() === want;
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
  return s.slice(0, open + 1) + `\n        ${key}: ${val}${hasProps ? ',' : ''}` + inner + s.slice(close);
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
function setupGlow() {
  const files = settingsFiles();
  if (!files.length) return ['Windows Terminal settings not found; is Windows Terminal installed?'];
  const node = process.execPath, jam = path.join(__dirname, '..', 'bin', 'jam.cjs');
  const fields = {
    name: 'jam', guid: GUID,
    commandline: `"${node}" "${jam}"`,
    startingDirectory: '%USERPROFILE%',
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
    const at = s.indexOf(`"guid": "${GUID}"`);
    if (at >= 0) {                                                   // replace our existing profile object
      // The object's braces are the ones alone at the start of their line; the GUID itself contains { } too.
      const lineStart = i => s.lastIndexOf('\n', i - 1) + 1;
      let a = at; while (a > 0 && !(s[a] === '{' && !s.slice(lineStart(a), a).trim())) a--;
      let b = at; while (b < s.length && !(s[b] === '}' && !s.slice(lineStart(b), b).trim())) b++;
      if (a <= 0 || b >= s.length) { lines.push(`${f}: could not locate the jam profile, left unchanged`); continue; }
      s = s.slice(0, lineStart(a)) + block + s.slice(b + 1);
    } else {
      const m = /"list"\s*:\s*\[/.exec(s);
      if (!m) { lines.push(`${f}: no profiles list found, left unchanged`); continue; }
      s = s.slice(0, m.index + m[0].length) + '\n' + block + ',' + s.slice(m.index + m[0].length);
    }
    const all = withDefaultShader(s);
    if (all) s = all;
    fs.writeFileSync(f, s);
    lines.push(`${f}: jam profile ready${all ? ', glow shader on for every tab' : ''} (backup: ${path.basename(backup)})`);
  }
  lines.push('Open a new tab, type jam, then /vibe with music playing.');
  return lines;
}

module.exports = { GUID, SHADER, glowActive, setupGlow, settingsFiles };
