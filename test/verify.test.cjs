'use strict';
// Verification before opinion (lib/review.cjs, 2026-12-03): jam runs the project's tests after the lead's commits,
// a failure becomes an issue for the author (the push guard counts it), and the reviewer reports what it ran.
const test = require('node:test');
const assert = require('assert');
const fs = require('fs'), path = require('path'), os = require('os');
const R = require('../lib/review.cjs');
const L = require('../lib/live.cjs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-verify-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
function project(name, scripts) {
  const d = path.join(TMP, name);
  fs.mkdirSync(d, { recursive: true });
  if (scripts) fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name, scripts }));
  return d;
}

test('testCommand: only a real package.json test script counts', () => {
  assert.strictEqual(R.testCommand(project('real', { test: 'node -e "1"' })), 'npm test');
  assert.strictEqual(R.testCommand(project('placeholder', { test: 'echo "Error: no test specified" && exit 1' })), '');
  assert.strictEqual(R.testCommand(project('none')), '');
  assert.strictEqual(R.testCommand(''), '');
  process.env.JAM_AUTOTEST = 'off';
  assert.strictEqual(R.testCommand(path.join(TMP, 'real')), '');
  delete process.env.JAM_AUTOTEST;
});

test('runTests reports pass and fail with a short tail', async () => {
  const ok = await R.runTests(project('passes', { test: 'node -e "console.log(\'# pass 3\')"' }));
  assert.deepStrictEqual([ok.cmd, ok.ok], ['npm test', true]);
  assert.match(ok.tail, /# pass 3/);
  const bad = await R.runTests(project('fails', { test: 'node -e "console.log(\'not ok 1 - broke\'); process.exit(1)"' }));
  assert.strictEqual(bad.ok, false);
  assert.match(bad.tail, /not ok 1 - broke/);
  assert.strictEqual(await R.runTests(project('nothing')), null);
});

test('the review prompt carries the test result and asks for a checked: line', () => {
  const base = { author: 'claude', reviewer: 'copilot', root: 'C:/p', from: 'a'.repeat(40), to: 'b'.repeat(40), list: [{ sha: 'bbbbbbb', subject: 's' }] };
  assert.match(R.reviewText({ ...base, tests: { cmd: 'npm test', ok: false, tail: 'not ok 2' } }), /npm test.*it FAILS \(not ok 2\)/);
  assert.match(R.reviewText(base), /checked: <what you ran/);
  assert.ok(!/jam ran/.test(R.reviewText(base)), 'no tests: no claim about them');
});

test('checkedLine finds what the reviewer ran; a read-only review has none', () => {
  assert.strictEqual(R.checkedLine('looks fine\nchecked: ran npm test (60/60) and a temp script on a/b paths\ndone: reviewed'), 'ran npm test (60/60) and a temp script on a/b paths');
  assert.strictEqual(R.checkedLine('**checked:** node -e probe'), 'node -e probe', 'markdown bold around the label');
  assert.strictEqual(R.checkedLine('No issues found.\ndone: reviewed a9f19fc'), '');
});

test('ranSomething: a checked: line must name something that ran, not only reading', () => {
  for (const s of ['ran npm test (65/65)', 'node -e probe on a/b paths', 'executed `git check-ignore x`', 'tried the edge case with an empty home', 'npm test passes'])
    assert.ok(R.ranSomething(s), s);
  for (const s of ['compared both path definitions', 'read the diff carefully', 'looked at the regex', 'tested by reading the diff', 'read the script in the diff', 'looked at npm documentation', ''])
    assert.ok(!R.ranSomething(s), s);
});

test('a failing-tests line from jam is an open issue for the author until answered', () => {
  const t = '15:00:00 jam issue → claude: npm test fails after b6a6b81: not ok 2 [C:/p]\n';
  assert.deepStrictEqual(L.openIssues(t, 'claude'), { jam: 1 });
  assert.deepStrictEqual(L.openIssues(t + '15:05:00 claude fixed → jam: test fixed\n', 'claude'), {});
});
