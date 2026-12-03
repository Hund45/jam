'use strict';
// File claims (lib/claims.cjs) and Claude's pre-edit hook (lib/claimhook.cjs), in a temp session folder.
const test = require('node:test');
const assert = require('assert');
const fs = require('fs'), path = require('path'), os = require('os');
const { spawnSync } = require('child_process');
const claims = require('../lib/claims.cjs');
const { decide } = require('../lib/claimhook.cjs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-claims-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
let n = 0;
function session(board = '') {
  const dir = path.join(TMP, 'sess' + (++n)), work = path.join(TMP, 'work' + n);
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(dir, 'board.md'), board);
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ members: ['claude', 'codex', 'copilot'] }));
  return { dir, work, f: name => path.join(work, name) };
}
const members = ['claude', 'codex', 'copilot'];

test('the board owner holds its files until its task is done; AFTER tasks do not count', () => {
  const s = session();
  const board = '- codex: build A | files: lib/a.cjs | doing\n- copilot: AFTER claude, review | files: lib/r.cjs | doing\n';
  assert.deepStrictEqual(claims.holder(s.dir, { board, members, ai: 'claude', file: s.f('lib/a.cjs') }), { owner: 'codex', why: 'board' });
  assert.strictEqual(claims.holder(s.dir, { board, members, ai: 'codex', file: s.f('lib/a.cjs') }), null, 'the owner itself');
  assert.strictEqual(claims.holder(s.dir, { board, members, ai: 'claude', file: s.f('lib/r.cjs') }), null, 'waits AFTER claude');
  const done = board.replace('| doing', '| done');
  assert.strictEqual(claims.holder(s.dir, { board: done, members, ai: 'claude', file: s.f('lib/a.cjs') }), null, 'done frees it');
});

test('the first editor claims a file for its turn; stale claims expire; session files are free', () => {
  const s = session();
  claims.claim(s.dir, 'codex', 'x.js', s.work);
  assert.deepStrictEqual(claims.holder(s.dir, { ai: 'claude', file: s.f('x.js') }), { owner: 'codex', why: 'claim' });
  assert.strictEqual(claims.holder(s.dir, { ai: 'codex', file: s.f('x.js') }), null);
  claims.claim(s.dir, 'claude', 'x.js', s.work);                        // never taken over
  assert.strictEqual(claims.read(s.dir).claims[claims.keyOf(s.f('x.js'))].ai, 'codex');
  assert.strictEqual(claims.holder(s.dir, { ai: 'claude', file: s.f('x.js'), now: Date.now() + claims.STALE_MS + 1 }), null, 'stale');
  assert.strictEqual(claims.release(s.dir, 'codex'), 1);
  assert.strictEqual(claims.holder(s.dir, { ai: 'claude', file: s.f('x.js') }), null);
  claims.claim(s.dir, 'codex', path.join(s.dir, 'board.md'));
  assert.strictEqual(claims.holder(s.dir, { ai: 'claude', file: path.join(s.dir, 'board.md') }), null, 'board and live notes are shared');
});

test('claimhook: refuses an edit to a held file with a reason, claims free ones, off outside a jam', () => {
  const s = session('- codex: build A | files: a.js | doing\n');
  const env = { JAM_SESSION: s.dir, JAM_AI: 'claude' };
  const why = decide({ tool_name: 'Edit', tool_input: { file_path: s.f('a.js') }, cwd: s.work }, env);
  assert.ok(why && why.includes('codex') && why.includes('a.js') && /wait|hand/.test(why));
  assert.strictEqual(decide({ tool_name: 'Write', tool_input: { file_path: s.f('b.js') }, cwd: s.work }, env), null);
  assert.strictEqual(claims.read(s.dir).claims[claims.keyOf(s.f('b.js'))].ai, 'claude', 'claimed for claude');
  assert.strictEqual(decide({ tool_input: { file_path: s.f('a.js') } }, {}), null, 'outside a jam');
  assert.strictEqual(decide({ tool_input: { file_path: s.f('a.js') }, cwd: s.work }, { ...env, JAM_CLAIMS: 'off' }), null);
  // as a real hook process: exit 2 and the reason on stderr
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'lib', 'claimhook.cjs')], {
    input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: s.f('a.js') }, cwd: s.work }), env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.strictEqual(r.status, 2);
  assert.ok(r.stderr.includes('codex'));
});

test('lost-change check: a file changed after its editor left it is reported once; own edits and busy owners are not', () => {
  const s = session();
  const F = s.f('shared.js'), G = s.f('other.js');
  fs.writeFileSync(F, 'v1'); fs.writeFileSync(G, 'g1');
  assert.deepStrictEqual(claims.afterTurn(s.dir, 'codex', [F, G], { cwd: s.work }), []);
  assert.strictEqual(claims.read(s.dir).claims[claims.keyOf(F)], undefined, 'claims end with the turn');
  fs.writeFileSync(F, 'v2 by a shell command');
  assert.deepStrictEqual(claims.afterTurn(s.dir, 'claude', [], { cwd: s.work, busy: ['codex'] }), [], 'codex still working: its files may change');
  assert.deepStrictEqual(claims.afterTurn(s.dir, 'claude', [], { cwd: s.work }).map(c => [path.basename(c.file), c.owner]), [['shared.js', 'codex']]);
  assert.deepStrictEqual(claims.afterTurn(s.dir, 'claude', [], { cwd: s.work }), [], 'reported once');
  fs.writeFileSync(G, 'g2 by copilot');
  assert.deepStrictEqual(claims.afterTurn(s.dir, 'copilot', [G], { cwd: s.work }), [], 'a tracked edit is no lost change');
  assert.strictEqual(claims.read(s.dir).seen[claims.keyOf(G)].ai, 'copilot');
});

test('claim is decided under a lock: the second of two first editors loses, even from another process', () => {
  const s = session();
  assert.strictEqual(claims.claim(s.dir, 'codex', 'race.js', s.work), true);
  assert.strictEqual(claims.claim(s.dir, 'claude', 'race.js', s.work), false, 'already held');
  const env = { JAM_SESSION: s.dir, JAM_AI: 'claude' };
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'lib', 'claimhook.cjs')], {
    input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: s.f('race.js') }, cwd: s.work }), env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.strictEqual(r.status, 2);
  assert.ok(!require('fs').existsSync(require('path').join(s.dir, claims.FILE + '.lock')), 'lock released');
});

test('a busy lock fails instead of running unlocked, and never removes the live holder\'s lock (2026-12-03)', () => {
  const dir = path.join(TMP, 'lock'); fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, claims.FILE + '.lock');
  fs.writeFileSync(lock, '999');                                  // a live holder (fresh mtime)
  let ran = false;
  assert.throws(() => claims.locked(dir, () => { ran = true; }, { wait: 100, stale: 60000 }), /locked/);
  assert.strictEqual(ran, false, 'fn must not run without the lock');
  assert.ok(fs.existsSync(lock), 'the holder\'s lock stays');
  assert.strictEqual(claims.locked(dir, () => 7, { wait: 200, stale: 0 }), 7, 'a stale lock is taken over');
  assert.ok(!fs.existsSync(lock), 'own lock removed after');
});

test('rebaseline: when git moved HEAD in a turn, files git rewrote are not lost changes - not now, not later (2026-12-03)', () => {
  const s = session();
  const F = s.f('mine.js');
  fs.writeFileSync(F, 'v1');
  claims.afterTurn(s.dir, 'claude', [F], { cwd: s.work });
  fs.writeFileSync(F, 'v2 from a rebase');                        // claude's own rebase, no tracked edit
  assert.deepStrictEqual(claims.afterTurn(s.dir, 'claude', [], { cwd: s.work, rebaseline: true }), []);
  assert.deepStrictEqual(claims.afterTurn(s.dir, 'copilot', [], { cwd: s.work }), [], 'the next AI is not warned either');
  fs.writeFileSync(F, 'v3 by a shell command');
  assert.strictEqual(claims.afterTurn(s.dir, 'copilot', [], { cwd: s.work }).length, 1, 'later real changes are still caught');
});
