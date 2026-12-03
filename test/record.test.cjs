'use strict';
// Track record (lib/record.cjs): issues per model across sessions, and the reviewer skip it feeds (lib/review.cjs).
const test = require('node:test');
const assert = require('assert');
const fs = require('fs'), path = require('path'), os = require('os');
const R = require('../lib/record.cjs');
const { pickReviewer } = require('../lib/review.cjs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-record-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
function session(name, models, lines) {
  const d = path.join(TMP, name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify({ models }));
  fs.writeFileSync(path.join(d, 'live.md'), lines.join('\n') + '\n');
}

test('issues count per model across sessions, through each session\'s seat -> model map', () => {
  session('a', { copilot: 'gpt-6-luna', opencode: 'opencode/deepseek-v4.1-flash-free' }, [
    '10:00:00 copilot issue → claude: one [x]',
    '10:00:01 copilot issue → claude: two [x]',
    '10:00:02 opencode issue -> claude: three [x]',
    '10:01:00 claude fixed → copilot: ok',
    '10:01:01 claude rejected → copilot: no',
    '10:01:02 claude fixed → opencode: ok',
  ]);
  session('b', { copilot: 'GPT-6 Luna (low)' }, [   // same model, other spelling: one key
    '11:00:00 copilot issue → claude: four [x]',
    '11:01:00 claude rejected → copilot: no',
  ]);
  session('no-meta-models', {}, ['12:00:00 codex issue → claude: five [x]']);
  fs.mkdirSync(path.join(TMP, 'empty'));                          // no files: skipped
  const rec = R.scan(TMP);
  assert.deepStrictEqual(rec['gpt-6-luna'], { raised: 3, fixed: 1, rejected: 2, sessions: 2 });
  assert.deepStrictEqual(rec['opencode/deepseek-v4.1-flash-free'], { raised: 1, fixed: 1, rejected: 0, sessions: 1 });
  assert.strictEqual(rec['codex (model unknown)'].raised, 1);
  const rep = R.report(rec);
  assert.strictEqual(rep.find(r => r.model === 'gpt-6-luna').real, 33);
  assert.ok(rep.every(r => r.enough === false), '3 answered or fewer: too early to tell');
});

test('poor = enough answered issues and mostly rejected; only then a seat is skipped', () => {
  const rec = { 'm-bad': { raised: 6, fixed: 1, rejected: 5, sessions: 2 }, 'm-good': { raised: 6, fixed: 5, rejected: 1, sessions: 2 }, 'm-new': { raised: 2, fixed: 0, rejected: 2, sessions: 1 } };
  assert.ok(R.poor(rec['m-bad']) && !R.poor(rec['m-good']) && !R.poor(rec['m-new']), 'two rejections are not a record yet');
  assert.deepStrictEqual(R.poorSeats({ copilot: 'm-bad', opencode: 'm-good', codex: 'm-new', gemini: '' }, rec), ['copilot']);
  assert.strictEqual(R.poor(undefined), false);
});

test('pickReviewer skips a poor seat while another can review, and still falls back to it', () => {
  const ms = ['claude', 'copilot', 'opencode'];
  assert.strictEqual(pickReviewer(ms, 'claude', ['copilot', 'opencode'], 'opencode', { skip: ['copilot'] }).ai, 'opencode', 'rotation would give copilot');
  assert.strictEqual(pickReviewer(ms, 'claude', ['copilot'], null, { skip: ['copilot'] }).ai, 'copilot', 'better a weak review than none');
  assert.strictEqual(pickReviewer(ms, 'claude', ['copilot', 'opencode'], 'opencode').ai, 'copilot', 'no skip: rotation as before');
});
