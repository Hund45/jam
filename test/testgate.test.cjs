'use strict';
// Test gate per project + pre-push hook (lib/testgate.cjs, 2026-12-04).
const test = require('node:test');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const T = require('../lib/testgate.cjs');
const R = require('../lib/review.cjs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-gate-'));
function dir(name, files = {}) {
  const d = path.join(TMP, name);
  fs.mkdirSync(d, { recursive: true });
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(d, f), typeof c === 'string' ? c : JSON.stringify(c));
  return d;
}
const git = (d, ...a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
function repo(name, files) {
  const d = dir(name, files);
  git(d, 'init', '-q', '-b', 'main'); git(d, 'config', 'user.email', 't@t'); git(d, 'config', 'user.name', 't');
  git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'init');
  return d;
}

test('plan: .jam.json wins, none and slow are explicit, npm is the fallback, the rest is unknown with a hint', () => {
  assert.deepStrictEqual(T.plan(dir('cfg', { '.jam.json': { test: 'node -e 1' }, 'package.json': { scripts: { test: 'x' } } })),
    { cmd: 'node -e 1', slow: false, timeout: 180000, source: 'config', hint: '' });
  const slow = T.plan(dir('slow', { '.jam.json': { test: 'Build.bat X', slow: true } }));
  assert.strictEqual(slow.slow, true); assert.strictEqual(slow.timeout, 1800000);
  assert.strictEqual(T.plan(dir('tout', { '.jam.json': { test: 'x', timeout: 5 } })).timeout, 5000);
  assert.strictEqual(T.plan(dir('none', { '.jam.json': { test: 'none' }, 'package.json': { scripts: { test: 'x' } } })).source, 'none');
  assert.strictEqual(T.plan(dir('npm', { 'package.json': { scripts: { test: 'node --test' } } })).cmd, 'npm test');
  assert.strictEqual(T.plan(dir('bad', { '.jam.json': '{ broken', 'package.json': { scripts: { test: 'node --test' } } })).cmd, 'npm test');
  const ue = T.plan(dir('ue', { 'MyGame.uproject': '{}' }));
  assert.strictEqual(ue.source, 'unknown'); assert.match(ue.hint, /Build\.bat .*MyGameEditor Win64 Development .*slow: true/);
  assert.match(T.plan(dir('td', { 'sketch.toe': '' })).hint, /^none/);
  assert.strictEqual(T.plan(dir('rust', { 'Cargo.toml': '' })).hint, 'cargo test');
  assert.strictEqual(T.plan(dir('empty')).hint, '');
  assert.strictEqual(T.plan('').source, 'none');
});

test('after-commit run: uses the configured command, skips slow ones', async () => {
  assert.strictEqual(R.testCommand(dir('cfg2', { '.jam.json': { test: 'node -e "process.exit(0)"' } })), 'node -e "process.exit(0)"');
  assert.strictEqual(R.testCommand(dir('slow2', { '.jam.json': { test: 'node -e 1', slow: true } })), '');
  assert.strictEqual(await R.runTests(dir('slow3', { '.jam.json': { test: 'node -e 1', slow: true } })), null);
  const r = await R.runTests(dir('fail2', { '.jam.json': { test: 'node -e "console.log(\'not ok 1 - x\'); process.exit(1)"' } }));
  assert.strictEqual(r.ok, false); assert.match(r.tail, /not ok 1/);
});

test('askText names the config file and the guess', () => {
  const d = dir('ask', { 'G.uproject': '{}' });
  const t = T.askText(d, T.plan(d));
  assert.match(t, /no test gate/); assert.match(t, /\.jam\.json/); assert.match(t, /GEditor/); assert.match(t, /"slow": true/);
});

test('hook: install, refuse a foreign hook, uninstall only its own', () => {
  const d = repo('hook', { 'a.txt': 'a' });
  assert.strictEqual(T.hookState(d).state, 'off');
  assert.strictEqual(T.install(d), '');
  assert.strictEqual(T.hookState(d).state, 'on');
  assert.match(fs.readFileSync(T.hookFile(d), 'utf8'), /prepush\.cjs/);
  assert.strictEqual(T.uninstall(d), ''); assert.strictEqual(T.hookState(d).state, 'off');
  fs.writeFileSync(T.hookFile(d), '#!/bin/sh\nexit 0\n');
  assert.match(T.install(d), /not jam's/); assert.match(T.uninstall(d), /not jam's/);
  assert.ok(fs.existsSync(T.hookFile(d)));
  assert.strictEqual(T.hookState(dir('nogit')).state, 'no-git');
});

test('prepush: open issues inside a jam stop it, failing tests stop it, unknown passes', async () => {
  const live = path.join(TMP, 'live.md');
  fs.writeFileSync(live, '10:00:00 codex issue → claude: broken thing [x]\n');
  const ok = dir('pp-ok', { '.jam.json': { test: 'node -e "process.exit(0)"' } });
  assert.match(await T.prepush(ok, { JAM_LIVE: live, JAM_AI: 'claude' }), /unanswered issues for claude/);
  assert.strictEqual(await T.prepush(ok, { JAM_LIVE: live, JAM_AI: 'codex' }), '');     // the issue is for claude
  assert.strictEqual(await T.prepush(ok, {}), '');                                       // outside a jam: tests only
  const bad = dir('pp-bad', { '.jam.json': { test: 'node -e "process.exit(1)"', slow: true } });
  assert.match(await T.prepush(bad, {}), /fails/);                                       // slow ones run here
  assert.strictEqual(await T.prepush(bad, { JAM_PUSHGUARD: 'off' }), '');
  assert.strictEqual(await T.prepush(dir('pp-none'), {}), '');
});

test('end to end: a real git push is stopped by the hook while the tests fail, and goes through once they pass', () => {
  const remote = path.join(TMP, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  const d = repo('e2e', { '.jam.json': { test: 'node -e "process.exit(require(\'fs\').existsSync(\'ok\') ? 0 : 1)"' } });
  git(d, 'remote', 'add', 'origin', remote);
  assert.strictEqual(T.install(d), '');
  const env = { ...process.env }; delete env.JAM_LIVE; delete env.JAM_AI; delete env.JAM_PUSHGUARD;
  const push = () => spawnSync('git', ['-C', d, 'push', '-q', 'origin', 'main'], { encoding: 'utf8', env });
  const r1 = push();
  assert.notStrictEqual(r1.status, 0); assert.match(r1.stderr, /jam pre-push: push stopped/);
  fs.writeFileSync(path.join(d, 'ok'), '');
  const r2 = push();
  assert.strictEqual(r2.status, 0, r2.stderr);
});

test('autoHook: on by default with a remote and a fast test; not for slow, none, no remote, or after /hooks off', () => {
  const remote = path.join(TMP, 'auto-remote.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  const withRemote = (name, files) => { const d = repo(name, files); git(d, 'remote', 'add', 'origin', remote); return d; };
  const fast = withRemote('auto-fast', { '.jam.json': { test: 'node -e 1' } });
  assert.strictEqual(T.autoHook(fast), 'node -e 1'); assert.strictEqual(T.hookState(fast).state, 'on');
  assert.strictEqual(T.autoHook(fast), '');                                              // already on: nothing to do
  assert.strictEqual(T.autoHook(repo('auto-local', { '.jam.json': { test: 'node -e 1' } })), '');   // never pushes
  assert.strictEqual(T.autoHook(withRemote('auto-slow', { '.jam.json': { test: 'node -e 1', slow: true } })), '');
  assert.strictEqual(T.autoHook(withRemote('auto-none', { '.jam.json': { test: 'none' } })), '');
  const off = withRemote('auto-off', { '.jam.json': { test: 'node -e 1', slow: false } });
  T.setHooks(off, false);
  assert.deepStrictEqual(T.readConfig(off), { test: 'node -e 1', slow: false, hooks: false });   // other keys kept
  assert.strictEqual(T.autoHook(off), ''); assert.strictEqual(T.hookState(off).state, 'off');
  T.setHooks(off, true);
  assert.strictEqual(T.readConfig(off).hooks, undefined);
  assert.strictEqual(T.autoHook(off), 'node -e 1');
});

test('the hook lets a push through when jam is gone', () => {
  const remote = path.join(TMP, 'gone-remote.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  const d = repo('gone', { '.jam.json': { test: 'node -e "process.exit(1)"' } });
  git(d, 'remote', 'add', 'origin', remote);
  fs.writeFileSync(T.hookFile(d), T.hookScript(path.join(TMP, 'moved-away', 'prepush.cjs')));
  const env = { ...process.env }; delete env.JAM_LIVE; delete env.JAM_AI; delete env.JAM_PUSHGUARD;
  const r = spawnSync('git', ['-C', d, 'push', '-q', 'origin', 'main'], { encoding: 'utf8', env });
  assert.strictEqual(r.status, 0, r.stderr);
});
