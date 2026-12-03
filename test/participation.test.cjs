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
  assert.deepStrictEqual(review.pickReviewer(m, 'claude', ['codex', 'opencode']), { ai: 'codex', rot: 0 });
  assert.deepStrictEqual(review.pickReviewer(m, 'claude', ['codex', 'opencode'], 0), { ai: 'opencode', rot: 1 });
  assert.deepStrictEqual(review.pickReviewer(m, 'claude', ['codex', 'opencode'], 1), { ai: 'codex', rot: 0 });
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
