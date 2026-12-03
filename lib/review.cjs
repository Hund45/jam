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
// The next reviewer: not the author, has usage (avail), in turn after the last one (rot = index of the last pick).
function pickReviewer(members, author, avail, rot = -1) {
  const cand = members.filter(m => m !== author && avail.includes(m));
  if (!cand.length) return { ai: null, rot };
  const i = (rot + 1) % cand.length;
  return { ai: cand[i], rot: i };
}
function reviewText({ author, reviewer, root, from, to, list }) {
  const shown = list.slice(0, 8).map(c => `${c.sha} ${c.subject}`).join('; ') + (list.length > 8 ? `; +${list.length - 8} more` : '');
  return `[jam] review: ${author} committed ${list.length} commit${list.length > 1 ? 's' : ''} in ${root} (${shown}). ` +
    `${reviewer}: review only this diff: git -C "${root}" diff ${from}..${to} . Look for real problems (bugs, broken cases, missing tests, ` +
    `personal data). Write each one as an issue line in the live notes for ${author}; no edits, no commits. If it is fine, say so in one line.`;
}
module.exports = { head, commits, pickReviewer, reviewText };
