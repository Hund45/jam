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
// Read-modify-write of claims.json under a lock file: two AIs' first edits of one file at the same moment must not
// both win. A lock older than STALE_LOCK_MS is from a killed process and is taken over. The wait outlasts that, so a
// busy lock only fails when a live process holds it that long; then this throws instead of running unlocked, and it
// never removes a lock it did not take (2026-12-03 review: the old code ran fn() anyway after 2 s and its finally
// deleted the live holder's lock).
const STALE_LOCK_MS = 5000, LOCK_WAIT_MS = 6000;
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function locked(dir, fn, { wait = LOCK_WAIT_MS, stale = STALE_LOCK_MS } = {}) {
  const lock = path.join(dir, FILE + '.lock');
  let mine = false;
  for (const end = Date.now() + wait; !mine && Date.now() < end;) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); mine = true; }
    catch { try { if (Date.now() - fs.statSync(lock).mtimeMs > stale) fs.unlinkSync(lock); } catch {} sleep(20); }
  }
  if (!mine) throw new Error(`jam: ${FILE} is locked by another process`);
  try { return fn(); } finally { try { fs.unlinkSync(lock); } catch {} }
}
// `ai` edits `file`: it claims it. Returns false when another AI holds it already (it may have won a race).
function claim(dir, ai, file, cwd, now = Date.now()) {
  const abs = absOf(file, cwd);
  if (exempt(dir, abs)) return true;
  return locked(dir, () => {
    const st = read(dir), k = keyOf(abs), c = st.claims[k];
    if (c && c.ai !== ai && now - c.at < STALE_MS) return false;     // someone else's: never take it over silently
    st.claims[k] = { ai, file: abs, at: now };
    write(dir, st);
    return true;
  });
}
function release(dir, ai) {
  return locked(dir, () => {
    const st = read(dir);
    let n = 0;
    for (const [k, c] of Object.entries(st.claims)) if (c.ai === ai) { delete st.claims[k]; n++; }
    if (n) write(dir, st);
    return n;
  });
}
// The message an AI gets when its edit is refused.
const refusal = (h, file) => `jam: ${path.basename(file)} is being edited by ${h.owner} (${h.why === 'board' ? 'the board gives it to their open task' : 'they edited it this turn'}). ` +
  `Do not edit it now: wait until ${h.owner} is done (its board line ends "| done"), hand the change to ${h.owner} (a line in the live notes or on the board), or ask the user. Other files are fine.`;

function hashOf(abs) { try { return crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex'); } catch { return 'missing'; } }

// At the end of `ai`'s turn: files others edited that changed since without a tracked edit, then record the files
// `ai` wrote (their content now is the one it left). busy: AIs still working (their files may change mid-turn).
// Returns [{ file, owner }] to report.
function afterTurn(dir, ai, written = [], opts = {}) { return locked(dir, () => afterTurnLocked(dir, ai, written, opts)); }
// rebaseline: git moved HEAD during this turn (commit, rebase, pull, checkout): files git rewrote are not lost
// changes, so every stored hash is refreshed without a report (2026-12-03: a rebase raised 7 false warnings).
function afterTurnLocked(dir, ai, written, { cwd, busy = [], rebaseline = false } = {}) {
  const st = read(dir), out = [];
  if (rebaseline) for (const s of Object.values(st.seen)) s.hash = hashOf(s.file);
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

module.exports = { FILE, STALE_MS, read, holder, claim, release, refusal, afterTurn, hashOf, keyOf, locked };
