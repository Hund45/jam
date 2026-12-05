'use strict';
// Automatic review (MISSION.md: cooperative). When the lead's turn ends with new commits in the jam's project, one
// other seat reviews exactly that batch: never the author, in turn among the seats with usage left, the diff only,
// no edits. Its findings go into the live notes as issue lines, which the author answers ("fixed →" / "rejected →").
// JAM_AUTOREVIEW=off turns it off.
const { execFileSync } = require('child_process');

// Verification, not only opinion (2026-12-03): before the review, jam runs the project's own tests itself: the
// command from the project's .jam.json, else a real package.json "test" script (lib/testgate.cjs). Slow commands
// (an Unreal build) run only in the pre-push hook. JAM_AUTOTEST=off skips.
const gate = require('./testgate.cjs');
function testCommand(root) {
  if (!root || process.env.JAM_AUTOTEST === 'off') return '';
  const p = gate.plan(root);
  return p.slow ? '' : p.cmd;
}
// { cmd, ok, tail } or null when there is nothing to run. Never throws; a timeout counts as a failure.
function runTests(root, { timeout } = {}) {
  const cmd = testCommand(root);
  return cmd ? gate.run(root, cmd, timeout || gate.plan(root).timeout || 180000) : Promise.resolve(null);
}
// Baseline (2026-12-05): which failures are new since the last recorded run of this project. base = { failing: [] }
// from an earlier run (round start or the last review). Without a usable base (none, or names unreadable) every
// failure counts as new, as before.
function newFailures(tests, base) {
  if (!tests || tests.ok) return { fresh: [], old: [], known: false };
  const now = tests.failing || [];
  if (!base || !now.length) return { fresh: now, old: [], known: false };
  const was = new Set(base.failing || []);
  return { fresh: now.filter(n => !was.has(n)), old: now.filter(n => was.has(n)), known: true };
}
// The reviewer says what it actually ran on a "checked:" line; a review without one only read the diff.
const checkedLine = text => (/^[#>*\s-]*(?:\*\*)?checked:(?:\*\*)?\s*(.+)$/im.exec(String(text || '')) || [])[1]?.trim() || '';

const git = (root, ...a) => { try { return execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim(); } catch { return ''; } };
const head = root => (root ? git(root, 'rev-parse', 'HEAD') : '');
// Files the commits from..to changed (repo-relative), for matching them to their board task.
function changedFiles(root, from, to) {
  if (!root || !from || !to || from === to) return [];
  return git(root, 'diff', '--name-only', `${from}..${to}`).split('\n').map(s => s.trim()).filter(Boolean);
}
// Commits from..to, oldest first: [{ sha, subject }]
function commits(root, from, to) {
  if (!root || !from || !to || from === to) return [];
  return git(root, 'log', '--reverse', '--format=%h %s', `${from}..${to}`).split('\n').filter(Boolean)
    .map(l => ({ sha: l.slice(0, l.indexOf(' ')), subject: l.slice(l.indexOf(' ') + 1) }));
}
// Model family from a seat name and its model id: a review by another family catches what the author's family misses.
function familyOf(ai, model = '') {
  const m = String(model || '').toLowerCase();
  for (const [re, f] of [[/claude|opus|sonnet|haiku|fable|anthropic/, 'anthropic'], [/gpt|codex|openai|\bo\d/, 'openai'],
    [/gemini|google/, 'google'], [/deepseek/, 'deepseek'], [/qwen/, 'qwen'], [/kimi|moonshot/, 'moonshot'], [/glm|zhipu/, 'zhipu'],
    [/grok|xai/, 'xai'], [/mistral|devstral|codestral/, 'mistral'], [/llama|meta/, 'meta']]) if (re.test(m)) return f;
  return { claude: 'anthropic', codex: 'openai', gemini: 'google' }[ai] || ai;
}
// The next reviewer: not the author, has usage (avail). Among those, pay-per-turn seats (costly, e.g. copilot) only if
// nobody else is left, and another model family than the author's first. In turn: the one after the last pick (rot).
// skip: seats with a poor track record (lib/record.cjs); used only while someone else can review.
// level: member -> model level (3 strong .. 1 light, 0 unrated). The strongest model other than the author reviews
// (2026-12-04, the user: "the 2nd strongest model should do the review"); family and rotation only break ties.
function pickReviewer(members, author, avail, rot = null, { family = {}, costly = [], skip = [], level = {} } = {}) {
  let cand = members.filter(m => m !== author && avail.includes(m));
  if (!cand.length) return { ai: null, rot };
  const trusted = cand.filter(m => !skip.includes(m));
  if (trusted.length) cand = trusted;
  const cheap = cand.filter(m => !costly.includes(m));
  if (cheap.length) cand = cheap;
  const top = Math.max(...cand.map(m => level[m] || 0));
  if (top > 0) cand = cand.filter(m => (level[m] || 0) === top);
  const other = cand.filter(m => family[m] && family[author] && family[m] !== family[author]);
  if (other.length) cand = other;
  const last = members.indexOf(rot);
  const ai = cand.find(m => members.indexOf(m) > last) || cand[0];
  return { ai, rot: ai };
}
function reviewText({ author, reviewer, root, from, to, list, tests = null, goal = null }) {
  const shown = list.slice(0, 8).map(c => `${c.sha} ${c.subject}`).join('; ') + (list.length > 8 ? `; +${list.length - 8} more` : '');
  const t = tests ? ` jam ran \`${tests.cmd}\` after these commits: ${tests.ok ? 'it passes' : tests.preexisting ? 'it fails, but only in tests that already failed before this batch (not this author\'s doing)' : 'it FAILS'} (${tests.tail}).` : '';
  // Two separate questions (mattpocock/skills code-review): does it do what the task asked, and is it sound.
  const g = goal ? `The board task: "${goal.task}", done when: "${goal.doneWhen}". Check that first: each done-when point the diff does not meet is an issue line; then look for other problems. ` : '';
  const gEnd = goal ? ', a line "done when: met" or "done when: not met (<what is missing>)",' : '';
  return `[jam] review: ${author} committed ${list.length} commit${list.length > 1 ? 's' : ''} in ${root} (${shown}).${t} ` +
    `${g}${reviewer}: review only this diff: git -C "${root}" diff ${from}..${to} . Look for real problems (bugs, broken cases, missing tests, ` +
    `personal data). Do not stop at reading: check at least one change by running it (the code path with a small script or command in a temp ` +
    `folder, an edge case, the failing test). Write each problem as an issue line in the live notes for ${author}; no edits to the project, no commits. ` +
    `End with a line "checked: <what you ran and what it showed>"${gEnd} and a done: line. If it is fine, say so there, not in an issue line (issue lines are for problems only).`;
}
// Did the checked: line run anything? "compared both path definitions" is reading (2026-12-03, first live review).
// Running = a concrete command (runner name, quoted command), or a run verb that does not describe reading
// ("tested by reading the diff" is reading: copilot review). Anything else counts as reading the diff.
function ranSomething(checked) {
  const s = String(checked || '');
  // Reading words win, even next to a command name ("read the script in the diff": copilot review). A heuristic for
  // one dim note, not a gate: a run described with reading words is shown as read-only, which costs nothing.
  if (/\b(read|reading|compared|comparing|looked|looking|inspected|inspecting|by eye)\b/i.test(s)) return false;
  if (/\b(npm|node|npx|pytest|python|pwsh|powershell|bash|git -C|probe|script)\b|`[^`]+`/i.test(s)) return true;
  return /\b(ran|run|running|executed|exec|invoked|reproduced|tried|tested)\b/i.test(s);
}
module.exports = { head, commits, changedFiles, newFailures, familyOf, pickReviewer, reviewText, testCommand, runTests, checkedLine, ranSomething };
