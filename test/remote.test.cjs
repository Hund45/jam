'use strict';
// jam remote is opt-in: the repo only carries it; remote/install.cjs copies it into JAM_HOME and removes it again.
const test = require('node:test');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');

const INSTALL = path.join(__dirname, '..', 'remote', 'install.cjs');
const run = (env, ...a) => execFileSync(process.execPath, [INSTALL, ...a], { env: { ...process.env, ...env }, encoding: 'utf8' });

test('remote: install copies extension + hub, --startup writes the login entry, --uninstall removes all', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jamremote-')), appdata = path.join(home, 'appdata');
  const env = { JAM_HOME: path.join(home, '.jam'), APPDATA: appdata };
  run(env, '--startup');
  for (const f of ['extensions/remote.cjs', 'hub/hub.cjs', 'hub/page.html']) assert.ok(fs.existsSync(path.join(env.JAM_HOME, f)), f);
  const vbs = path.join(appdata, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'jam-hub.vbs');
  assert.match(fs.readFileSync(vbs, 'utf8'), /hub\.cjs""", 0, False/);
  run(env, '--uninstall');
  assert.ok(!fs.existsSync(path.join(env.JAM_HOME, 'extensions', 'remote.cjs')));
  assert.ok(!fs.existsSync(path.join(env.JAM_HOME, 'hub')));
  assert.ok(!fs.existsSync(vbs));
});

test('remote: nothing of it is active without the installer (jam loads only ~/.jam/extensions)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'bin', 'jam.cjs'), 'utf8');
  assert.ok(!/remote[\/](remote|hub)\.cjs/.test(src), 'jam must not load the repo copy');
  const ext = require(path.join(__dirname, '..', 'remote', 'remote.cjs'));
  assert.strictEqual(typeof ext, 'function');
});
