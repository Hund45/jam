'use strict';
// Participation (MISSION.md): what each seat's corrections changed.
const test = require('node:test');
const assert = require('assert');
const live = require('../lib/live.cjs');

test('issueScore: issues per raising seat, and their fixed / rejected answers', () => {
  const notes = [
    '10:00:00 codex issue → claude: race in claims [lib/claims.cjs]',
    '10:00:30 codex working: reviewing',
    '10:01:00 claude fixed → codex: lock file (abc123)',
    '10:02:00 opencode issue -> claude: tokens always 0',
    '10:03:00 claude rejected -> opencode: already counted',
    '10:04:00 opencode issue → claude: another one',
    'not a live line: codex issue → claude: ignored',
  ].join('\n');
  assert.deepStrictEqual(live.issueScore(notes), {
    codex: { raised: 1, fixed: 1, rejected: 0 },
    opencode: { raised: 2, fixed: 0, rejected: 1 },
  });
});

const review = require('../lib/review.cjs');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

test('pickReviewer: never the author, only seats with usage, in turn', () => {
  const m = ['claude', 'codex', 'opencode', 'copilot'];
  assert.deepStrictEqual(review.pickReviewer(m, 'claude', ['codex', 'opencode']), { ai: 'codex', rot: 'codex' });
  assert.deepStrictEqual(review.pickReviewer(m, 'claude', ['codex', 'opencode'], 'codex'), { ai: 'opencode', rot: 'opencode' });
  assert.deepStrictEqual(review.pickReviewer(m, 'claude', ['codex', 'opencode'], 'opencode'), { ai: 'codex', rot: 'codex' });
  assert.deepStrictEqual(review.pickReviewer(m, 'claude', ['codex', 'opencode'], 3), { ai: 'codex', rot: 'codex' });   // old numeric rot
  assert.strictEqual(review.pickReviewer(m, 'claude', ['claude']).ai, null);
  assert.strictEqual(review.pickReviewer(['claude'], 'claude', ['claude']).ai, null);
});

test('commits: the batch between two HEADs, oldest first; reviewText names the diff', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-rev-'));
  const g = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { stdio: 'pipe' });
  g('init', '-q');
  fs.writeFileSync(path.join(dir, 'a.txt'), '1'); g('add', '.'); g('commit', '-qm', 'first');
  const from = review.head(dir);
  assert.deepStrictEqual(review.commits(dir, from, from), []);
  fs.writeFileSync(path.join(dir, 'a.txt'), '2'); g('commit', '-qam', 'second');
  fs.writeFileSync(path.join(dir, 'a.txt'), '3'); g('commit', '-qam', 'third');
  const to = review.head(dir), list = review.commits(dir, from, to);
  assert.deepStrictEqual(list.map(c => c.subject), ['second', 'third']);
  const t = review.reviewText({ author: 'claude', reviewer: 'codex', root: dir, from, to, list });
  assert.ok(t.includes(`diff ${from}..${to}`) && t.includes('codex') && t.includes('no edits'));
  assert.strictEqual(review.head(''), '');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('isPass: only an exact "pass" is dropped; anything more is a real answer and is kept', () => {
  for (const t of ['pass', 'Pass.', '**pass**', '`pass`', '  PASS\n']) assert.ok(live.isPass(t), t);
  for (const t of ['', 'pass — nothing to add', 'pass. but the claim lock can still double-claim', 'Pass the lock path through env instead.', 'Passing tests: 47/47', 'pass\nbut one thing: the lock leaks', 'I would pass on this, but the claims race is real and needs a lock file before we ship it.', 'bypass'])
    assert.ok(!live.isPass(t), t);
});

test('answering: copilot only when named, tasked on the board, lead, or on go', () => {
  const m = ['claude', 'opencode', 'copilot'];
  assert.deepStrictEqual(live.answering(m, { text: 'what do you think?', lead: 'claude' }), ['claude', 'opencode']);
  assert.deepStrictEqual(live.answering(m, { text: 'Copilot, can you check this?', lead: 'claude' }), m);
  assert.deepStrictEqual(live.answering(m, { text: 'status?', lead: 'claude', board: '- copilot: test the picker | files: x | doing' }), m);
  assert.deepStrictEqual(live.answering(m, { text: 'status?', lead: 'claude', board: '- copilot: test the picker | files: x | done' }), ['claude', 'opencode']);
  assert.deepStrictEqual(live.answering(m, { text: 'go', lead: 'claude', go: true }), m);
  assert.deepStrictEqual(live.answering(m, { text: 'hi', lead: 'copilot' }), m);
  assert.deepStrictEqual(live.answering(['copilot'], { text: 'hi' }), ['copilot']);
  assert.deepStrictEqual(live.answering(m, { text: 'hi', namedOnly: [] }), m);
});

test('pickReviewer: costly seats only as a last resort, another model family first', () => {
  const m = ['claude', 'copilot', 'opencode', 'gemini'];
  const family = { claude: 'anthropic', copilot: 'anthropic', opencode: 'deepseek', gemini: 'google' };
  assert.strictEqual(review.pickReviewer(m, 'claude', ['copilot', 'opencode'], null, { costly: ['copilot'] }).ai, 'opencode');
  assert.strictEqual(review.pickReviewer(m, 'claude', ['copilot'], null, { costly: ['copilot'] }).ai, 'copilot');
  assert.strictEqual(review.pickReviewer(['claude', 'codex2', 'opencode'], 'claude', ['codex2', 'opencode'], null, { family: { claude: 'anthropic', codex2: 'anthropic', opencode: 'deepseek' } }).ai, 'opencode');
  assert.strictEqual(review.pickReviewer(m, 'claude', ['opencode', 'gemini'], 'opencode', { family }).ai, 'gemini');
  assert.strictEqual(review.familyOf('copilot', 'gpt-6-luna'), 'openai');
  assert.strictEqual(review.familyOf('copilot', 'claude-sonnet-5-5'), 'anthropic');
  assert.strictEqual(review.familyOf('opencode', 'opencode/deepseek-v4.1-flash-free'), 'deepseek');
  assert.strictEqual(review.familyOf('claude', ''), 'anthropic');
});

test('openIssues: issues for a seat minus its fixed / rejected answers, per raiser', () => {
  const notes = [
    '10:00:00 codex issue → claude: a', '10:00:01 codex issue → claude: b', '10:00:02 opencode issue -> claude: c',
    '10:00:03 claude fixed → codex: a', '10:00:04 claude rejected -> opencode: c', '10:00:05 codex issue → all: d',
    '10:00:06 claude issue → codex: e',
  ].join('\n');
  assert.deepStrictEqual(live.openIssues(notes, 'claude'), { codex: 1 });
  assert.deepStrictEqual(live.openIssues(notes, 'codex'), { claude: 1 });
  assert.deepStrictEqual(live.openIssues(notes, 'opencode'), {});
});

test('push guard: git push refused while issues for the pusher are open', () => {
  const guard = require('../lib/guard.cjs');
  const f = path.join(os.tmpdir(), `jam-live-${process.pid}.md`);
  fs.writeFileSync(f, '10:00:00 opencode issue -> claude: lock leaks\n');
  const env = { JAM_LIVE: f, JAM_AI: 'claude' };
  assert.ok(guard.isPush('git push origin main') && guard.isPush('cd x && git -C y push') && !guard.isPush('git status'));
  assert.match(guard.pushBlock('git push', env), /1 from opencode/);
  assert.strictEqual(guard.pushBlock('git commit -m push', env), '');
  assert.strictEqual(guard.pushBlock('git push', { ...env, JAM_PUSHGUARD: 'off' }), '');
  assert.strictEqual(guard.pushBlock('git push', { ...env, JAM_AI: 'opencode' }), '');
  fs.appendFileSync(f, '10:01:00 claude fixed -> opencode: lock released\n');
  assert.strictEqual(guard.pushBlock('git push', env), '');
  fs.rmSync(f, { force: true });
  assert.match(guard.pushBlock('git push', env), /could not be read/);            // jam running, notes unreadable: refuse
  assert.strictEqual(guard.pushBlock('git push', { JAM_AI: 'claude' }), '');       // no jam: no guard
});

test('resetBackend: only seats with a shared background process are reset', () => {
  const { resetBackend } = require('../lib/adapters.cjs');
  for (const ai of ['claude', 'codex', 'copilot', 'gemini']) assert.strictEqual(resetBackend(ai), '');
});

test('pickReviewer: the strongest model other than the author reviews; usage still comes first', () => {
  const m = ['claude', 'opencode', 'codex'], level = { claude: 3, opencode: 2, codex: 1 };
  assert.strictEqual(review.pickReviewer(m, 'claude', ['codex', 'opencode'], 'opencode', { level }).ai, 'opencode', 'not rotated away');
  assert.strictEqual(review.pickReviewer(m, 'claude', ['codex'], null, { level }).ai, 'codex', 'opencode out of usage');
  assert.strictEqual(review.pickReviewer(m, 'opencode', ['claude', 'codex'], null, { level }).ai, 'claude');
});
