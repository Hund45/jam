// The shader is global: a jam that closes with vibe on must put the off shader back unless another running jam still
// has vibe on (2026-12-05: a closed jam left the live shader in every new tab, 70% GPU). No settings files here, so
// offGlow writes nothing; this checks only who decides.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-vibehold-'));
process.env.JAM_HOME = tmp;
process.env.LOCALAPPDATA = tmp;                       // no Windows Terminal settings: offGlow changes nothing
const glow = require('../lib/glow.cjs');
const dir = path.join(tmp, 'vibe-on');

assert.strictEqual(glow.othersVibing(), 0, 'nothing held yet');
glow.vibeHeld(true);
assert.ok(fs.existsSync(path.join(dir, String(process.pid))), 'vibe on writes this pid');
assert.strictEqual(glow.othersVibing(), 0, 'its own file does not count');

// a dead jam's file is cleared, a live one counts
const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
fs.writeFileSync(path.join(dir, dead), '');
assert.strictEqual(glow.othersVibing(), 0, 'dead pid does not hold the shader');
assert.ok(!fs.existsSync(path.join(dir, dead)), 'dead pid file removed');

fs.writeFileSync(path.join(dir, String(process.ppid)), '');   // the test runner: alive
assert.strictEqual(glow.othersVibing(), 1, 'a live jam with vibe on counts');
assert.deepStrictEqual(glow.releaseGlow(), ['another jam still has vibe on: shader left running'], 'shader stays for the other jam');
assert.ok(!fs.existsSync(path.join(dir, String(process.pid))), 'release drops this pid');

fs.rmSync(path.join(dir, String(process.ppid)));
assert.deepStrictEqual(glow.releaseGlow(), [], 'last one out: off shader goes in (no settings files here)');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('vibehold ok');
