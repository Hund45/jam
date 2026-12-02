'use strict';
// Durable handoff. jam's board and live notes belong to one session; a shared notes file that several AIs read at
// the start of their work (a NOW.md with a "## Handoff log" section, e.g. ~/memory/NOW.md) outlives it. Inside a
// jam "update it at the end of your work" is easy to miss: a jam is many short turns with no clear end. So:
//  - the lead is reminded in its framing to add a line when it commits or pushes (handoffLine);
//  - on exit, if nobody touched the file during the session, jam writes one line itself from the tasks the board
//    marked done in this session (writeOnExit).
//  - on exit, after finished board tasks, the project's section in PROJECT_STATE.md (next to that file, if there is
//    one) gets one marked paragraph, replaced on later jams: what changed, what is next (stateOnExit).
// Nothing happens when the file is missing or has no Handoff log section. JAM_HANDOFF_FILE points elsewhere;
// JAM_HANDOFF_FILE=off turns it off.
const fs = require('fs'), path = require('path'), os = require('os');
const project = require('./project.cjs');

const HEADER = /^## Handoff log.*$/m;
function handoffFile(env = process.env, home = os.homedir()) {
  if (env.JAM_HANDOFF_FILE === 'off') return null;
  const f = env.JAM_HANDOFF_FILE || path.join(home, 'memory', 'NOW.md');
  try { return HEADER.test(fs.readFileSync(f, 'utf8')) ? f : null; } catch { return null; }
}
const mtime = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
// Board task lines that are done: "- claude: build X | files: a, b | done" (also "- codex (light model): ...").
const doneTasks = board => String(board || '').split(/\r?\n/).filter(l => /^- \S.*\|\s*done\s*$/.test(l)).map(l => l.trim());
// "- claude: build X | files: a | done" -> "claude: build X" (cut to n characters)
function shortTask(l, n = 110) {
  const t = l.replace(/^- /, '').replace(/\s*\|.*$/, '').replace(/ \(light model\)/, '').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}
// The new line goes right under the header (newest first); the rest of the file stays as it is.
function addLine(file, line) {
  const raw = fs.readFileSync(file, 'utf8'), nl = raw.includes('\r\n') ? '\r\n' : '\n';
  const m = HEADER.exec(raw);
  if (!m) return false;
  const at = m.index + m[0].length;
  fs.writeFileSync(file, raw.slice(0, at) + nl + line + raw.slice(at), 'utf8');
  return true;
}
// start = snapshot() when the session began; board = its text now. Returns the line written, or ''.
function snapshot(file, board) { return { file, mtime: file ? mtime(file) : 0, done: new Set(doneTasks(board)) }; }
function writeOnExit(start, board, { lead = 'jam', date = new Date().toISOString().slice(0, 10), cwd = '', project: proj = null } = {}) {
  if (!start || !start.file) return '';
  if (mtime(start.file) !== start.mtime) return '';                   // an AI already wrote its handoff
  const fresh = doneTasks(board).filter(l => !start.done.has(l));
  if (!fresh.length) return '';
  const name = proj?.name || (cwd ? path.basename(cwd) : '');      // the project, not the start folder
  const where = name ? ` in ${name}` : '';
  const line = `- ${date} ${lead} (jam auto${where}): ${fresh.slice(0, 6).map(l => shortTask(l)).join('; ')}${fresh.length > 6 ? `; +${fresh.length - 6} more` : ''}`;
  return addLine(start.file, line) ? line : '';
}
// Board task lines still open: "- codex: review X | files: a" (no "| done").
const openTasks = board => String(board || '').split(/\r?\n/).filter(l => /^- \S/.test(l) && !/\|\s*done\s*$/.test(l)).map(l => l.trim());
// The project's PROJECT_STATE.md paragraph after a jam with tasks finished in it. Returns the file written, or ''.
function stateOnExit(start, board, { project: proj = null, lead = 'jam', date = new Date().toISOString().slice(0, 10) } = {}) {
  if (!start || !start.file || !proj) return '';
  const file = project.stateFile(start.file);
  if (!file) return '';
  const fresh = doneTasks(board).filter(l => !start.done.has(l));
  if (!fresh.length) return '';
  const list = (ls, n) => ls.slice(0, n).map(l => shortTask(l, 90)).join('; ') + (ls.length > n ? `; +${ls.length - n} more` : '');
  const open = openTasks(board);
  const para = `${date} ${lead} (jam auto): done: ${list(fresh, 6)}.${open.length ? ` Next: ${list(open, 4)}.` : ''}`;
  return project.writeState(file, proj, para) ? file : '';
}
// For the lead's framing.
const handoffLine = file => file ? `\nWhen you commit or push, also add one line at the top of the Handoff log in ${file} (date, you, what changed, what is next): the board and live notes end with this session.` : '';

module.exports = { handoffFile, doneTasks, openTasks, shortTask, addLine, snapshot, writeOnExit, stateOnExit, handoffLine };
