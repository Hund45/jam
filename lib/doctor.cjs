// jam --doctor: checks what jam needs on this machine and says how to fix what is missing. Exit code 0 = ready.
'use strict';
const fs = require('fs');
const path = require('path');

async function doctor() {
  const ok = s => console.log('  \u2713 ' + s), bad = s => console.log('  \u2717 ' + s), note = s => console.log('    ' + s);
  let fails = 0, ais = 0;
  console.log('jam doctor\n');
  if (process.platform === 'win32') ok('Windows'); else { bad('Windows needed (audio capture and the terminal glow are Windows-only)'); fails++; }
  const major = +process.versions.node.split('.')[0];
  if (major >= 18) ok('Node ' + process.versions.node); else { bad('Node ' + process.versions.node + ': need 18 or newer (https://nodejs.org)'); fails++; }

  const { findBin } = require('./adapters.cjs');
  const how = {
    claude: 'Claude Code: npm i -g @anthropic-ai/claude-code, then run claude once to log in',
    codex: 'Codex CLI: npm i -g @openai/codex, then run codex once to log in',
    agy: 'Gemini via agy (experimental): install agy and log in',
    copilot: 'GitHub Copilot CLI: install it, then run copilot once to log in',
    opencode: 'OpenCode (opencode.ai): install it and sign in; free models: opencode models',
  };
  for (const ai of ['claude', 'codex', 'agy', 'copilot', 'opencode']) {
    const p = findBin(ai);
    if (p) { ok(ai + ': ' + p); ais++; } else { bad(ai + ': not found (optional, but at least one AI is needed)'); note(how[ai] + '; or set JAM_' + (ai === 'agy' ? 'GEMINI' : ai.toUpperCase()) + '_BIN to its .exe'); }
  }
  if (!ais) fails++;

  const { settingsFiles, GUID } = require('./glow.cjs');
  const files = settingsFiles();
  if (!files.length) { bad('Windows Terminal not found (needed for the /vibe glow; jam itself runs in any terminal)'); note('install it from the Microsoft Store or winget install Microsoft.WindowsTerminal'); }
  else {
    ok('Windows Terminal settings: ' + files[0]);
    const has = files.some(f => { try { return fs.readFileSync(f, 'utf8').includes(GUID); } catch { return false; } });
    if (has) {
      ok('jam profile with the glow shader installed');
      // a moved or deleted jam folder leaves Terminal pointing at a missing shader (an error in every such tab)
      const paths = files.flatMap(f => { try { return [...fs.readFileSync(f, 'utf8').matchAll(/"experimental\.pixelShaderPath"\s*:\s*"([^"]*)"/g)].map(m => JSON.parse('"' + m[1] + '"')); } catch { return []; } });
      const gone = paths.filter(p => /jam-glow/i.test(p) && !fs.existsSync(p));
      if (gone.length) { bad('shader file missing: ' + gone[0]); note('the jam folder moved? run jam --setup-glow again from the new place'); fails++; }
      // the jam tab's start folder: Windows Terminal can't open the tab there once it's deleted
      const starts = files.flatMap(f => { try { const s = fs.readFileSync(f, 'utf8'), i = s.indexOf(GUID); const m = i >= 0 && /"startingDirectory"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(s.slice(i, s.indexOf('}', s.indexOf('}', i) + 1))); return m ? [JSON.parse('"' + m[1] + '"')] : []; } catch { return []; } });
      const dir = (starts[0] || '').replace(/%([^%]+)%/g, (_, v) => process.env[v] || _);
      if (dir && !fs.existsSync(dir)) { bad('jam tab start folder missing: ' + dir); note('create it, or run jam --setup-glow (optionally --start-dir <folder>) again'); fails++; }
      else if (dir) ok('jam tab starts in ' + dir);
    } else { bad('jam profile not installed yet (only needed for the glow)'); note('run: jam --setup-glow   then open a new tab with the "jam" profile'); }
  }

  const { listDevices } = require('./audio.cjs');
  const devs = await Promise.race([listDevices(), new Promise(r => setTimeout(() => r(null), 30000))]);
  if (!devs) bad('audio check timed out (first run compiles the capture helper; try again)');
  else {
    const cap = devs.filter(d => d.capture).map(d => d.capture);
    ok('audio: ' + (cap.length ? 'capture devices: ' + cap.join(', ') : 'no capture devices') + '; /vibe falls back to what the speakers play');
    note('pick one with /vibe device <part of its name>');
  }
  const mem = path.join(require('os').homedir(), 'memory', 'usage.cjs');
  if (fs.existsSync(mem)) ok('usage tracker found (' + mem + ')'); else note('(no usage tracker: optional, jam just never skips an AI for usage)');
  console.log(fails ? '\n' + fails + ' problem(s) above.' : '\nready: run jam');
  return fails ? 1 : 0;
}

module.exports = { doctor };
