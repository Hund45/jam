'use strict';
// Test gate per project (2026-12-04, the user: "make the test general, or set it up when the user starts x in Unreal").
// One setting in the project's own .jam.json, so every AI in every jam uses the same check:
//   { "test": "npm test" }                                   fast: jam runs it after each commit (before the review)
//   { "test": "Build.bat MyGameEditor Win64 Development", "slow": true, "timeout": 1800 }
//                                                            slow: only the pre-push hook runs it (an Unreal build)
//   { "test": "none" }                                       nothing to test (a TouchDesigner sketch); jam stops asking
// Without .jam.json: a real package.json "test" script means `npm test` (as before). Anything else is unknown: jam
// tells the lead once to propose a command to the user (hint: a guess from the project's files) and save it.
// JAM_AUTOTEST=off skips the after-commit run; JAM_PUSHGUARD=off skips the hook's checks.
const fs = require('fs');
const path = require('path');
const { exec, execFileSync } = require('child_process');

const CONFIG = '.jam.json';
const MARK = '# jam pre-push hook';

function readConfig(root) {
  try { const j = JSON.parse(fs.readFileSync(path.join(root, CONFIG), 'utf8').replace(/^﻿/, '')); return j && typeof j === 'object' ? j : null; }
  catch { return null; }
}
const has = (root, re) => { try { return fs.readdirSync(root).some(f => re.test(f)); } catch { return false; } };
// A guess for the lead's proposal: never run without the user's ok, because a wrong guess fails every commit.
function hint(root) {
  if (has(root, /\.uproject$/i)) {
    const name = (fs.readdirSync(root).find(f => /\.uproject$/i.test(f)) || 'Project.uproject').replace(/\.uproject$/i, '');
    return `Build.bat (in the UE install, Build/BatchFiles) ${name}Editor Win64 Development -Project="${path.join(root, name + '.uproject')}" -WaitMutex (slow: true)`;
  }
  if (has(root, /^Cargo\.toml$/)) return 'cargo test';
  if (has(root, /^go\.mod$/)) return 'go test ./...';
  if (has(root, /^(pyproject\.toml|pytest\.ini|setup\.cfg|tox\.ini)$/)) return 'python -m pytest -q';
  if (has(root, /\.(toe|tox)$/i)) return 'none (TouchDesigner has no test runner)';
  return '';
}
// { cmd, slow, timeout (ms), source: config | npm | none | unknown, hint }
function plan(root) {
  if (!root) return { cmd: '', slow: false, timeout: 0, source: 'none', hint: '' };
  const c = readConfig(root);
  if (c && typeof c.test === 'string' && c.test.trim()) {
    const t = c.test.trim();
    if (/^none$/i.test(t)) return { cmd: '', slow: false, timeout: 0, source: 'none', hint: '' };
    const slow = c.slow === true;
    const sec = Number(c.timeout) > 0 ? Number(c.timeout) : slow ? 1800 : 180;
    return { cmd: t, slow, timeout: sec * 1000, source: 'config', hint: '' };
  }
  try {
    const t = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts?.test;
    if (t && !/no test specified/i.test(t)) return { cmd: 'npm test', slow: false, timeout: 180000, source: 'npm', hint: '' };
  } catch {}
  return { cmd: '', slow: false, timeout: 0, source: 'unknown', hint: hint(root) };
}
// { cmd, ok, tail } . Never throws; a timeout counts as a failure.
function run(root, cmd, timeout = 180000) {
  return new Promise(resolve => exec(cmd, { cwd: root, timeout, windowsHide: true, maxBuffer: 8 << 20 }, (err, out, errOut) => {
    const lines = String(out || '').concat(String(errOut || '')).split(/\r?\n/).filter(l => l.trim());
    const tail = lines.filter(l => /^# (pass|fail)|^not ok|Error|fail/i.test(l)).slice(-6).join(' | ') || lines.slice(-3).join(' | ');
    resolve({ cmd, ok: !err, tail: tail.slice(0, 400) + (err && err.killed ? ' (timed out)' : ''), failing: err ? failingTests(lines) : [] });
  }));
}
// Names of failing tests in node:test output (TAP "not ok 3 - name", spec "✖ name (1.2ms)"), for the baseline: jam
// blames a batch only for tests that did not fail before it (2026-12-05). Empty when none can be read (a crash).
function failingTests(lines) {
  const out = new Set();
  for (const l of [].concat(lines)) {
    const m = /^\s*not ok \d+ - (.+?)(?:\s+#.*)?$/.exec(l) || /^\s*✖ (.+?)(?: \(\d[\d.]*m?s\))?$/.exec(l);
    if (m && !/^failing tests:?$/i.test(m[1].trim())) out.add(m[1].trim());
  }
  return [...out];
}
// The lead's one-time note when a project with new commits has no test gate yet.
function askText(root, p) {
  return `--- no test gate: ${root} has no test command, so jam cannot check commits there. Propose one to the user` +
    (p.hint ? ` (guess from its files: ${p.hint})` : '') + `; on their ok write ${path.join(root, CONFIG)} as {"test": "<command>"} ` +
    `(add "slow": true for builds over a minute: those run only before a push), or {"test": "none"} if there is nothing to test ---\n`;
}

// ---- the pre-push hook: same rules for every AI, because every AI pushes through git ----------------------------
const gitOut = (root, ...a) => { try { return execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim(); } catch { return ''; } };
function hookFile(root) {
  const p = gitOut(root, 'rev-parse', '--git-path', 'hooks/pre-push');      // honours core.hooksPath
  return p ? path.resolve(root, p) : '';
}
function hookState(root) {
  const f = hookFile(root);
  if (!f) return { state: 'no-git', file: '' };
  if (!fs.existsSync(f)) return { state: 'off', file: f };
  return { state: fs.readFileSync(f, 'utf8').includes(MARK) ? 'on' : 'foreign', file: f };
}
// Git for Windows runs hooks with its own sh; node is found on PATH, the script path is absolute.
// If jam was moved or removed, the hook lets the push through instead of failing every push in the project.
function hookScript(script = path.join(__dirname, 'prepush.cjs')) {
  const p = script.replace(/\\/g, '/');
  return `#!/bin/sh\n${MARK} (jam /hooks on; remove with /hooks off)\n[ -f "${p}" ] || exit 0\nexec node "${p}" "$@"\n`;
}
function install(root) {
  const h = hookState(root);
  if (h.state === 'no-git') return `${root} is not a git project`;
  if (h.state === 'foreign') return `${h.file} already exists and is not jam's; left it alone (merge it by hand)`;
  fs.mkdirSync(path.dirname(h.file), { recursive: true });
  fs.writeFileSync(h.file, hookScript(), { mode: 0o755 });
  return '';
}
function uninstall(root) {
  const h = hookState(root);
  if (h.state === 'on') fs.unlinkSync(h.file);
  return h.state === 'foreign' ? `${h.file} is not jam's; left it alone` : '';
}
// The user's choice, kept in the project's .jam.json (other keys stay). on: drop the opt-out.
function setHooks(root, on) {
  const c = readConfig(root) || {};
  if (on) delete c.hooks; else c.hooks = false;
  fs.writeFileSync(path.join(root, CONFIG), JSON.stringify(c, null, 2) + '\n');
}
// On by default (2026-12-04, the user: "shouldn't it be default") where it helps and nobody said no: a git project
// with a remote and a fast test command. Slow ones (a build before every push, the user's own too) wait for /hooks on.
// Returns the test command when it installed the hook, '' when it did nothing.
function autoHook(root) {
  if (!root || readConfig(root)?.hooks === false) return '';
  const p = plan(root);
  if (!p.cmd || p.slow || hookState(root).state !== 'off' || !gitOut(root, 'remote')) return '';
  return install(root) ? '' : p.cmd;
}
// What the hook decides: '' = push allowed, else why not. Open issues only inside a jam (JAM_LIVE / JAM_AI are set
// for every seat); tests always, slow ones too. Unknown or none: allowed, with a note.
async function prepush(root, env = process.env, log = () => {}) {
  if (env.JAM_PUSHGUARD === 'off') return '';
  const held = require('./guard.cjs').pushBlock('git push', env);
  if (held) return held;
  const p = plan(root);
  if (!p.cmd) { log(p.source === 'none' ? 'jam: no tests for this project (.jam.json says none)' : `jam: no test gate set for this project (${CONFIG})`); return ''; }
  log(`jam: running ${p.cmd} before the push${p.slow ? ' (slow)' : ''}`);
  const r = await run(root, p.cmd, p.timeout);
  return r.ok ? '' : `${p.cmd} fails: ${r.tail}`;
}

module.exports = { CONFIG, MARK, readConfig, hint, plan, run, failingTests, askText, hookFile, hookState, hookScript, install, uninstall, setHooks, autoHook, prepush };
