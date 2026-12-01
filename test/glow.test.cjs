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
  if (eol === '\r\n') assert.ok(!/[^\r]\n/.test(s), 'line endings stay CRLF');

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
