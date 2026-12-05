// setup → rerun → remove on a throwaway Windows Terminal settings file must leave it exactly as it was
// (comments, CRLF and all), keep one jam profile on reruns, and keep a custom start folder.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const SAMPLE = `{
    // my comment
    "profiles":
    {
        "defaults":
        {
            "font": { "face": "Cascadia Mono" }
        },
        "list":
        [
            {
                "guid": "{61c54bbd-c2c6-5271-96e7-009a87ff44bf}",
                "name": "Windows PowerShell"
            }
        ]
    }
}
`;

for (const eol of ['\n', '\r\n']) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-glow-'));
  const dir = path.join(tmp, 'Packages', 'Microsoft.WindowsTerminal_test', 'LocalState');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'settings.json'), orig = SAMPLE.replace(/\n/g, eol);
  fs.writeFileSync(f, orig);
  process.env.LOCALAPPDATA = tmp;
  delete require.cache[require.resolve('../lib/glow.cjs')];
  const glow = require('../lib/glow.cjs');
  const start = path.join(tmp, 'start');

  glow.setupGlow({ startDir: start });
  glow.setupGlow({ allTabs: true });                                   // rerun without --start-dir
  const s = fs.readFileSync(f, 'utf8');
  assert.strictEqual(s.split('"name": "jam"').length - 1, 1, 'one jam profile after a rerun');
  assert.ok(s.includes(JSON.stringify(start).slice(1, -1)), 'custom start folder kept');
  assert.ok(fs.existsSync(start), 'start folder created');
  assert.ok(/"defaults"[\s\S]*pixelShaderPath[\s\S]*"list"/.test(s), '--all-tabs puts the shader in the defaults');
  const idlePaths = fs.readFileSync(f, 'utf8').match(/"experimental\.pixelShaderPath":\s*"[^"]+"/g) || [];
  assert.ok(idlePaths.length >= 2, 'setup leaves both jam shader paths on the idle copy');
  assert.ok(idlePaths.every(p => p.includes('jam-glow.live-')), 'setup does not point a new tab at the full shader');
  if (eol === '\r\n') assert.ok(!/[^\r]\n/.test(s), 'line endings stay CRLF');

  // /vibe off (opencode review): every jam shader path (defaults AND the jam profile) moves to the off copy; the JSON
  // still parses; a second call flips to the other copy. offGlow writes the real live copies, so keep and restore them.
  {
    const live = ['a', 'b'].map(n => path.join(path.dirname(glow.SHADER), `jam-glow.live-${n}.hlsl`));
    const saved = live.map(p => fs.existsSync(p) ? { data: fs.readFileSync(p), st: fs.statSync(p) } : null);
    try {
      const ecoCopy = glow.reloadGlow(undefined, undefined, true).join('\n').match(/jam-glow\.live-([ab])\.hlsl/);
      assert.ok(ecoCopy, 'eco reload writes a live shader');
      const ecoPath = live[ecoCopy[1] === 'a' ? 0 : 1];
      assert.match(fs.readFileSync(ecoPath, 'utf8'), /^#define JAM_CLOCK 1\r?$/m, 'eco live shader uses jam clock');
      const smoothCopy = glow.reloadGlow(undefined, undefined, false).join('\n').match(/jam-glow\.live-([ab])\.hlsl/);
      assert.ok(smoothCopy, 'reload writes a live shader');
      // smooth is gone (2026-12-05): no live copy may read the terminal's Time, it redraws every tab at the monitor rate
      assert.match(fs.readFileSync(live[smoothCopy[1] === 'a' ? 0 : 1], 'utf8'), /^#define JAM_CLOCK 1\r?$/m, 'eco=false still gets jam clock');

      glow.offGlow();
      const s1 = fs.readFileSync(f, 'utf8');
      const paths = s1.match(/"experimental\.pixelShaderPath":\s*"[^"]+"/g) || [];
      assert.strictEqual(paths.length, 2, 'defaults and jam profile');
      const copy1 = /live-([ab])\.hlsl/.exec(paths[0])[1];
      assert.ok(paths.every(p => p.includes(`jam-glow.live-${copy1}.hlsl`)), 'both point at the off copy');
      JSON.parse(s1.replace(/^\s*\/\/.*$/gm, ''));
      assert.ok(!/Time\s*[^;]*[*+]/.test(fs.readFileSync(live[copy1 === 'a' ? 0 : 1], 'utf8').split('main(')[1]), 'off shader does not use Time');
      glow.offGlow();
      assert.ok(fs.readFileSync(f, 'utf8').includes(`jam-glow.live-${copy1 === 'a' ? 'b' : 'a'}.hlsl`), 'second call flips the copy');
    } finally {
      live.forEach((p, i) => { if (saved[i]) { fs.writeFileSync(p, saved[i].data); fs.utimesSync(p, saved[i].st.atime, saved[i].st.mtime); } else fs.rmSync(p, { force: true }); });
    }
  }

  glow.removeGlow();
  assert.strictEqual(fs.readFileSync(f, 'utf8'), orig, 'remove restores the file exactly');
  assert.ok(/no jam settings/.test(glow.removeGlow()[0]), 'second remove is a no-op');
  fs.rmSync(tmp, { recursive: true, force: true });
}
// Shift+Enter binding in Windows Terminal settings (new id-based and old inline format)
{
  const B = require('../lib/glow.cjs')._test.bindsShiftEnter;
  assert.ok(B('"actions": [{ "command": { "action": "sendInput", "input": "\\u001b\\r" }, "id": "User.ShiftEnterNewline" }], "keybindings": [{ "id": "User.ShiftEnterNewline", "keys": "shift+enter" }]'), 'new format');
  assert.ok(B('{ "command": { "action": "sendInput", "input": "\\u001b\\n" }, "keys": "shift+enter" }'), 'old inline format');
  assert.ok(!B('"keybindings": [{ "id": "Terminal.CopyToClipboard", "keys": "ctrl+c" }]'), 'no binding');
  assert.ok(!B('{ "command": { "action": "sendInput", "input": "\\u001b\\r" }, "keys": "ctrl+enter" }'), 'bound to another key');
  assert.ok(!B('"actions": [{ "command": { "action": "sendInput", "input": "\\u001b\\r" }, "id": "User.Other" }], "keybindings": [{ "id": "User.Mine", "keys": "shift+enter" }]'), 'shift+enter and an unrelated sendInput (Codex review)');
  assert.ok(!B('"keybindings": [{ "id": "Terminal.FindText", "keys": "shift+enter" }], "x": { "command": { "action": "sendInput", "input": "\\u001b\\r" } }'), 'shift+enter bound to something else');
}
console.log('glow ok');
