'use strict';
// Automatic review (MISSION.md: cooperative). When the lead's turn ends with new commits in the jam's project, one
// other seat reviews exactly that batch: never the author, in turn among the seats with usage left, the diff only,
// no edits. Its findings go into the live notes as issue lines, which the author answers ("fixed →" / "rejected →").
// JAM_AUTOREVIEW=off turns it off.
const { execFileSync } = require('child_process');

const git = (root, ...a) => { try { return execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim(); } catch { return ''; } };
const head = root => (root ? git(root, 'rev-parse', 'HEAD') : '');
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
function pickReviewer(members, author, avail, rot = null, { family = {}, costly = [], skip = [] } = {}) {
  let cand = members.filter(m => m !== author && avail.includes(m));
  if (!cand.length) return { ai: null, rot };
  const trusted = cand.filter(m => !skip.includes(m));
  if (trusted.length) cand = trusted;
  const cheap = cand.filter(m => !costly.includes(m));
  if (cheap.length) cand = cheap;
  const other = cand.filter(m => family[m] && family[author] && family[m] !== family[author]);
  if (other.length) cand = other;
  const last = members.indexOf(rot);
  const ai = cand.find(m => members.indexOf(m) > last) || cand[0];
  return { ai, rot: ai };
}
function reviewText({ author, reviewer, root, from, to, list }) {
  const shown = list.slice(0, 8).map(c => `${c.sha} ${c.subject}`).join('; ') + (list.length > 8 ? `; +${list.length - 8} more` : '');
  return `[jam] review: ${author} committed ${list.length} commit${list.length > 1 ? 's' : ''} in ${root} (${shown}). ` +
    `${reviewer}: review only this diff: git -C "${root}" diff ${from}..${to} . Look for real problems (bugs, broken cases, missing tests, ` +
    `personal data). Write each one as an issue line in the live notes for ${author}; no edits, no commits. If it is fine, say so in one line and in a done: line, not an issue line (issue lines are for problems only).`;
}
module.exports = { head, commits, familyOf, pickReviewer, reviewText };
