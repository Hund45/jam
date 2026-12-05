// No jam shader may read Windows Terminal's Time. A shader that reads it makes the terminal redraw at the monitor
// rate in EVERY tab it is loaded in, including tabs that show nothing: 70% GPU on a 2070 Super in a plain tab,
// 2026-12-05. The looks animate from jam's clock cells instead (JAM_CLOCK). When the Windows SDK's fxc is installed,
// compile the full shader and check the compiler marks Time unused; otherwise only check the source.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const { shaderSource } = require('../lib/glow.cjs');

const src = shaderSource();
assert.match(src, /#ifndef JAM_CLOCK\r?\n#define JAM_CLOCK 1\r?\n#endif/, 'jam clock is always on in the shader');

function findFxc() {
  const root = 'C:/Program Files (x86)/Windows Kits/10/bin';
  try {
    for (const v of fs.readdirSync(root).filter(d => /^10\./.test(d)).sort().reverse()) {
      const f = path.join(root, v, 'x64', 'fxc.exe');
      if (fs.existsSync(f)) return f;
    }
  } catch {}
  return null;
}
const fxc = process.platform === 'win32' && findFxc();
if (!fxc) { console.log('notime: fxc not found, source check only'); return; }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-notime-'));
for (const [name, body] of [['all', src], ['bloom', '#define FIXED_PRESET 2.0\r\n' + src]]) {
  const hl = path.join(tmp, name + '.hlsl'), asm = path.join(tmp, name + '.asm');
  fs.writeFileSync(hl, body);
  const r = spawnSync(fxc, ['/nologo', '/T', 'ps_4_0', '/E', 'main', '/O3', '/Fc', asm, hl], { encoding: 'utf8', windowsHide: true, timeout: 240000 });
  assert.strictEqual(r.status, 0, `${name} compiles: ${r.stderr}`);
  const line = fs.readFileSync(asm, 'utf8').split(/\r?\n/).find(l => /^\/\/\s+float\s+Time;/.test(l));
  assert.ok(line && /\[unused\]/.test(line), `${name}: the terminal's Time must be unused (${line && line.trim()})`);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log('notime ok');
