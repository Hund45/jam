'use strict';
// The repo is public and meant as a template: no personal data in it. This test fails when a tracked (or new,
// not ignored) file contains
//  - a real home-folder path of any user (C:\Users\<name>, /c/Users/<name>, /home/<name>, /Users/<name>);
//    examples use made-up users (alice, bob) or placeholders (~, %USERPROFILE%, $HOME, <you>);
//  - this machine's user name or git e-mail;
//  - the folder name of a local repo that the user's own notes (NOW.md / PROJECT_STATE.md next to the handoff
//    file) point to, e.g. the name of a private side project.
// Everything personal is read at run time from this machine; none of it is written in this file.
const test = require('node:test');
const assert = require('assert');
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const { handoffFile } = require('../lib/handoff.cjs');

const ROOT = path.join(__dirname, '..');
const git = (...a) => { try { return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function repoFiles() {
  const list = (git('ls-files') + '\n' + git('ls-files', '--others', '--exclude-standard')).split('\n').filter(Boolean);
  const out = [];
  for (const f of new Set(list)) {
    let buf;
    try { buf = fs.readFileSync(path.join(ROOT, f)); } catch { continue; }
    if (buf.length > 2e6 || buf.includes(0)) continue;              // binary or huge
    out.push([f, buf.toString('utf8')]);
  }
  return out;
}

// Repo folders named in the user's notes: absolute paths, walked up to their git root (a path may point into one).
function noteRepoNames() {
  const now = handoffFile(process.env);
  const dir = now ? path.dirname(now) : path.join(os.homedir(), 'memory');
  const home = path.resolve(os.homedir()).toLowerCase();
  const names = new Map();                                           // name -> match case-insensitively
  for (const name of ['NOW.md', 'PROJECT_STATE.md']) {
    let text = '';
    try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
    for (const m of text.match(/[A-Za-z]:[\\/][^\s`'"()<>[\]*,;|]+/g) || []) {
      let p = path.resolve(m.replace(/[.:]+$/, ''));
      while (p.toLowerCase().startsWith(home) && p.toLowerCase() !== home) {
        if (fs.existsSync(path.join(p, '.git'))) { names.set(path.basename(p), true); break; }
        const up = path.dirname(p);
        if (up === p) break;
        p = up;
      }
    }
  }
  // Notes go stale when projects move, and many projects are not git repos: the folders next to this repo
  // (its projects folder) count too, matched with their exact case so a folder called "Notes" does not trip on
  // the word "notes".
  try {
    for (const d of fs.readdirSync(path.dirname(ROOT), { withFileTypes: true })) if (d.isDirectory() && !names.has(d.name)) names.set(d.name, false);
  } catch {}
  names.delete(path.basename(ROOT));                                 // this repo's own name is fine
  names.delete(path.basename(dir));                                  // the notes folder ("memory") is a generic word
  return [...names].filter(([n]) => n.length >= 4);
}

const FAKE = '(?!(?:alice|bob|you|user|name|me|public|default|example)\\b)';
const HOME_PATH = new RegExp(`(?:[A-Za-z]:(?:\\\\\\\\|\\\\|/)+Users(?:\\\\\\\\|\\\\|/)+|/(?:c|mnt/c)/Users/|/home/|(?<![\\w.])/Users/)${FAKE}[A-Za-z0-9_][A-Za-z0-9_.-]*`, 'gi');

test('no personal data in the repo', () => {
  const user = (() => { try { return os.userInfo().username; } catch { return ''; } })();
  const email = git('config', 'user.email');
  const words = [];
  if (user.length >= 3) words.push(['user name', new RegExp(`\\b${esc(user)}\\b`, 'i')]);
  if (email && !/noreply/i.test(email)) words.push(['git e-mail', new RegExp(esc(email), 'i')]);
  for (const [n, anyCase] of noteRepoNames()) {
    words.push([`local project "${n}"`, new RegExp(`(?<![\\w-])${esc(n)}(?![\\w-])`, anyCase ? 'i' : '')]);
  }

  const hits = [];
  for (const [f, text] of repoFiles()) {
    for (const [what, re] of words) if (re.test(f.replace(/[\/._-]+/g, " "))) hits.push(`${f}: file name has ${what}`);   // names, not just contents
    const lines = text.split(/\r?\n/);
    lines.forEach((l, i) => {
      for (const m of l.matchAll(HOME_PATH)) hits.push(`${f}:${i + 1}: home path ${m[0]}`);
      for (const [what, re] of words) if (re.test(l)) hits.push(`${f}:${i + 1}: ${what}`);
    });
  }
  assert.deepStrictEqual(hits, [], 'personal data in the repo (use ~, %USERPROFILE%, alice or a placeholder):\n' + hits.join('\n'));
});
