'use strict';
// Safe parallel editing. Two AIs editing one file at once lose work, so in a jam a file belongs to one AI at a time:
//  - the board gives it: "- codex: <task> | files: lib/a.cjs | doing" (until the task is "| done"; a task that waits
//    AFTER the editor does not count, see live.conflictOwner);
//  - or the first AI that edits it during a turn claims it until that turn ends (or 30 minutes after its last edit,
//    in case jam was killed).
// Claude is stopped before such an edit by a PreToolUse hook (lib/claimhook.cjs). Every AI's turn end also runs a
// lost-change check: a file an AI edited that changed afterwards without a tracked edit (a shell command, a build
// step, an AI without a hook, the user) is reported, so nobody silently builds on a version that is gone.
// State: <session>/claims.json { claims: { key: { ai, file, at } }, seen: { key: { ai, file, hash } } }.
// JAM_CLAIMS=off turns blocking off (the check still reports).
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const live = require('./live.cjs');

const FILE = 'claims.json';
const STALE_MS = 30 * 60000;
const keyOf = (file, cwd) => { const p = path.resolve(cwd || '.', String(file || '').trim()); return process.platform === 'win32' ? p.toLowerCase() : p; };
const absOf = (file, cwd) => path.resolve(cwd || '.', String(file || '').trim());

function read(dir) { try { const j = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')); return { claims: j.claims || {}, seen: j.seen || {} }; } catch { return { claims: {}, seen: {} }; } }
function write(dir, st) {
  const f = path.join(dir, FILE), tmp = `${f}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify(st, null, 1)); fs.renameSync(tmp, f); } catch { try { fs.unlinkSync(tmp); } catch {} }
}
// Files of the jam itself (board, live notes) are everybody's.
const exempt = (dir, abs) => { const d = keyOf(dir), k = keyOf(abs); return k === d || k.startsWith(d + path.sep); };

// Who holds `file` against `ai`: { owner, why: 'board' | 'claim' } or null.
function holder(dir, { board = '', members = [], ai, file, cwd, now = Date.now() }) {
  const abs = absOf(file, cwd);
  if (exempt(dir, abs)) return null;
  const b = live.conflictOwner(board, members, ai, path.basename(abs));
  if (b) return { owner: b, why: 'board' };
  const c = read(dir).claims[keyOf(abs)];
  if (c && c.ai !== ai && now - c.at < STALE_MS) return { owner: c.ai, why: 'claim' };
  return null;
}
// `ai` edits `file`: it claims it (unless the board gives it to someone: the board stays the owner of record).
function claim(dir, ai, file, cwd, now = Date.now()) {
  const abs = absOf(file, cwd);
  if (exempt(dir, abs)) return;
  const st = read(dir), k = keyOf(abs), c = st.claims[k];
  if (c && c.ai !== ai && now - c.at < STALE_MS) return;            // someone else's: never take it over silently
  st.claims[k] = { ai, file: abs, at: now };
  write(dir, st);
}
function release(dir, ai) {
  const st = read(dir);
  let n = 0;
  for (const [k, c] of Object.entries(st.claims)) if (c.ai === ai) { delete st.claims[k]; n++; }
  if (n) write(dir, st);
  return n;
}
// The message an AI gets when its edit is refused.
const refusal = (h, file) => `jam: ${path.basename(file)} is being edited by ${h.owner} (${h.why === 'board' ? 'the board gives it to their open task' : 'they edited it this turn'}). ` +
  `Do not edit it now: wait until ${h.owner} is done (its board line ends "| done"), hand the change to ${h.owner} (a line in the live notes or on the board), or ask the user. Other files are fine.`;

function hashOf(abs) { try { return crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex'); } catch { return 'missing'; } }

// At the end of `ai`'s turn: files others edited that changed since without a tracked edit, then record the files
// `ai` wrote (their content now is the one it left). busy: AIs still working (their files may change mid-turn).
// Returns [{ file, owner }] to report.
function afterTurn(dir, ai, written = [], { cwd, busy = [] } = {}) {
  const st = read(dir), out = [];
  const mine = new Set(written.map(f => keyOf(f, cwd)));
  for (const [k, s] of Object.entries(st.seen)) {
    if (s.ai === ai || busy.includes(s.ai) || mine.has(k)) continue;
    const h = hashOf(s.file);
    if (h !== s.hash) { out.push({ file: s.file, owner: s.ai }); s.hash = h; }
  }
  for (const f of written) {
    const abs = absOf(f, cwd);
    if (!exempt(dir, abs)) st.seen[keyOf(abs)] = { ai, file: abs, hash: hashOf(abs) };
  }
  for (const [k, c] of Object.entries(st.claims)) if (c.ai === ai) delete st.claims[k];   // its turn is over
  write(dir, st);
  return out;
}

module.exports = { FILE, STALE_MS, read, holder, claim, release, refusal, afterTurn, hashOf, keyOf };
