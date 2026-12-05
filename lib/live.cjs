// Shared state between AIs during a turn, plus the reset bookkeeping that keeps agreed points across fresh sessions.
//  - live.md (session folder): one line per event, "HH:MM:SS ai working|done|failed: summary [files]". jam writes
//    when a turn starts, on each status line, and when it ends; the AIs read it between steps and may add lines.
//  - Fresh sessions: a resumed Codex/agy session re-reads its whole history every turn. Cached re-reads are cheap, so
//    the reset looks at uncached input per turn, with a total cap as a backstop.
//  - On a reset one AI call lists what was agreed; those points go onto the board as "- agreed: ..." lines.
'use strict';
const fs = require('fs');
const path = require('path');

const liveFile = dir => path.join(dir, 'live.md');
const oneLine = (s, max = 160) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t; };
const hhmmss = d => [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');

function line({ ai, state = 'working', summary = '', files = [], at = new Date() }) {
  const fs_ = [...new Set(files)].filter(Boolean);
  return `${hhmmss(at)} ${ai} ${state}: ${oneLine(summary) || '-'}${fs_.length ? ` [${fs_.join(', ')}]` : ''}`;
}
// A BOM on creation: Windows PowerShell 5.1 reads BOM-less files as ANSI (I’m -> Iâ€™m), and agy reads through it.
function append(dir, ev) {
  try { const f = liveFile(dir); fs.appendFileSync(f, (fs.existsSync(f) ? '' : '﻿') + line(ev) + '\n'); } catch {}
}
function read(dir, n = 30) {
  try { return fs.readFileSync(liveFile(dir), 'utf8').replace(/^﻿/, '').split('\n').filter(Boolean).slice(-n); } catch { return []; }
}
const framingLine = file => `\nLive notes: ${file} gets one line per step of every AI in this jam (time, who, working/done, what, files). On a long task, read its last ~20 lines between your steps and build on work the others have finished instead of redoing it; you may add your own line there ("HH:MM:SS <you> done: <what> [files]"). If you find a real problem in finished work of another AI, add a line at once: "HH:MM:SS <you> issue → <that ai>: <the problem> [file]" (checked problems only; no style remarks, nothing about files still being edited); it reaches that AI mid-task or in its next turn. To object to work another AI is doing or about to start (e.g. after "go unless objections"), write the issue line too: a chat reply reaches it only after its turn. When you handle an issue raised for you, answer it there in one line: "HH:MM:SS <you> fixed → <who raised it>: <what>" or "HH:MM:SS <you> rejected → <who raised it>: <why>".`;

// The file an activity line ("edit  lib/a.cjs", agy "write_file  x.js") writes to, or null.
const WRITE = /^(write|edit|multiedit|notebookedit|write_file|write_to_file|edit_file|replace|replace_file_content|multi_replace_file_content|create_file)\s+(.+)$/i;
function writtenFile(text) {
  const w = WRITE.exec(String(text).trim());
  return w ? w[2].replace(/…$/, '').trim() : null;
}

// Reset after a turn whose uncached input passed `uncached`, or whose total input passed `total`.
// 2026-12-01 data: resumed Codex/agy sessions cache less and less of a growing history (codex 57k -> 101k new per
// turn, back to 22k after a reset; gemini 26k -> 64k), so a fresh session pays off after a few turns: 60k.
const FRESH_AFTER = { codex: { uncached: 60000, total: 1500000 }, gemini: { uncached: 60000, total: 1500000 } };
function freshReason(ai, u, limits = FRESH_AFTER) {
  const lim = limits[ai];
  if (!u || !lim) return null;
  const fresh = Math.max(0, u.in - (u.cached || 0));
  if (fresh >= lim.uncached) return { why: 'uncached', fresh, total: u.in };
  if (u.in >= lim.total) return { why: 'total', fresh, total: u.in };
  return null;
}

// Context-based fresh sessions (2026-12-04, measured on jam 2026-12-03-121155): claude's 801 model calls re-read a
// median 188k context each (31k -> 366k between auto-compactions) = 153M cached re-reads, 60x its new input. Starting
// fresh once ONE call reads CTX_OFFER keeps the average near half that. jam only suggests it (/fresh <ai>), at the end
// of a turn, when nothing of the seat is open; after a "no" it asks again only CTX_STEP later.
const CTX_OFFER = 150000, CTX_STEP = 50000;
function offerFresh(ctx, offeredAt) {
  if (!(ctx >= CTX_OFFER)) return false;
  return !offeredAt || ctx >= offeredAt + CTX_STEP;
}
// Past CTX_AUTO per call jam resets the seat by itself at the end of a turn (same blockers as the offer): catches
// seats the user forgets about. Below it the user decides, since a fresh session drops older detail and read files.
const CTX_AUTO = 300000;
// A seat that just finished a board task starts fresh above this (2026-12-05: the 300k reset never fired in chains,
// a go round blocked it; a finished task is the natural boundary). Below the smallest window in use (200K), so no
// CLI compacts first. JAM_TASK_FRESH overrides.
const CTX_TASK = Number(process.env.JAM_TASK_FRESH) || 150000;
const autoFresh = ctx => ctx >= CTX_AUTO;
// What keeps a seat from a fresh start right now (null = nothing): its own task is open, someone waits on it, issues
// raised for it are unanswered, or a go round is running.
function freshBlocker({ board, members, ai, openIssues = 0, goRound = false }) {
  if (goRound) return 'a go round is running';
  const lines = String(board || '').split('\n');
  const esc = ai.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (lines.some(l => new RegExp(`^\\s*-\\s*${esc}\\s*:.*\\|\\s*(doing|todo)\\s*$`, 'i').test(l))) return 'its board task is open';
  for (const [a, deps] of waits(board, members)) if (a !== ai && deps.includes(ai) && !doneOnBoard(board, members).has(ai)) return `${a} waits on it`;
  if (openIssues > 0) return `${openIssues} issue${openIssues > 1 ? 's' : ''} for it unanswered`;
  return null;
}
// After a long idle the provider's prompt cache is gone and the next call re-reads the whole context at full price
// (copilot 2026-12-04 10:53: ~960k uncached after a night; its cache lives 1800 s, from its session log). Then a
// fresh session is cheaper, and nothing is lost when no blocker is set. Only seats whose cache life is known.
const IDLE_FRESH = { claude: { ttlMs: 3600e3, ctx: 60000 }, copilot: { ttlMs: 1800e3, ctx: 60000 } };
function idleFresh(ai, lastEnd, ctx, now = Date.now(), limits = IDLE_FRESH) {
  const lim = limits[ai];
  return !!(lim && lastEnd && ctx >= lim.ctx && now - lastEnd > lim.ttlMs);
}
// The seat's working state carried into its fresh session: files it wrote last turn + its "done:" line (else the
// first line of its answer). Files written without a done: line = probably unfinished; neither = a chat answer, whose
// first line says nothing about state (the recent messages carry the answer itself).
function stateLine({ files = [], text = '' } = {}) {
  const lines = String(text).split('\n').map(l => l.replace(/^[#>*\s-]+/, '').replace(/\*\*/g, '').trim());
  const done = (lines.map(l => /^done:\s*(.+)$/i.exec(l)).filter(Boolean).pop() || [])[1];
  const incomplete = files.length > 0 && !done;
  if (!done && !files.length) return { text: 'no open work (last turn: chat answer)', incomplete: false };
  const gist = (done || lines.find(Boolean) || '').slice(0, 300);
  const f = files.length ? ` · files: ${files.slice(0, 8).join(', ')}${files.length > 8 ? ` +${files.length - 8}` : ''}` : '';
  return { text: `${incomplete ? 'INCOMPLETE: ' : ''}${gist}${f}`, incomplete };
}
// Short rules: the full jam framing goes out on a session's first turn, when it changed, every RULES_EVERY turns,
// and after the seat's context shrank by half (its CLI compacted; the summary may have dropped the rules).
const RULES_EVERY = 12;
function needFullRules({ sessionId, key, sentKey, sinceFull = 0, ctx = 0, prevCtx = 0 }) {
  if (!sessionId || key !== sentKey || sinceFull >= RULES_EVERY) return true;
  return prevCtx > 0 && ctx > 0 && ctx < prevCtx / 2;
}
const hashText = s => { let h = 5381; const t = String(s); for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + ':' + t.length; };

// A board task that already reviews the author's work (another seat, "review", AFTER the author, todo or doing): the
// after-commit review would be a second one (2026-12-04: codex reviewed a336023 twice, ~43k new tokens). hold does
// not count: it may never start, and the commit must not stay unreviewed.
function boardReviewer(board, author, members = []) {
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const l of String(board || '').split('\n')) {
    const m = /^\s*-\s*([\w.-]+):\s*(.*)\|\s*(todo|doing)\s*$/i.exec(l);
    if (!m || m[1] === author || !members.includes(m[1])) continue;
    if (/\breview/i.test(m[2]) && new RegExp(`\\bAFTER\\b[^|]*\\b${esc(author)}\\b`, 'i').test(m[2])) return m[1];
  }
  return null;
}

// The yardstick for a review (2026-12-04, from mattpocock/skills' to-tickets / code-review spec axis): a board task
// may say when it counts as done, "- claude: build X | files: a | done when: npm test passes and /hooks shows on | doing".
// The author's task the review covers: its last "doing" line with a done-when, else its last "done" one. null if none.
// changed (files the commits touched): only a line whose files: overlap them counts. 2026-12-05: jam-code commits were
// reviewed against the Unreal weapon task, the author's last done line in board order; no goal beats a wrong one.
// repo: the reviewed repo's folder name. Boards write "files: jam lib/live.cjs" (repo, then paths); that leading "jam"
// is not a file and must not match bin/jam.cjs (claude2 review of a04de74: old jam tasks matched almost every commit).
const touches = (line, changed, repo = '') => {
  const f = /files?\s*:\s*([^|]+)/i.exec(line);
  if (!f) return false;
  return f[1].split(/[,\s]+/).filter(x => x && (!repo || x.toLowerCase() !== repo)).some(x => {
    const dir = /[\\/]\*+$/.test(x) ? x.replace(/[\\/]\*+$/, '') : null;
    // dir/*: whole path segments ("test/*" is not "contest/x"); a bare asset name ("BP_Foo", as Unreal tasks write
    // them) matches the file's name without extension (claude2 review of 0261f56)
    const bare = !/[\\/.]/.test(x), stem = c => (segs(c).pop() || '').replace(/\.[^.]+$/, '');
    return changed.some(c => dir ? ('/' + segs(c).join('/')).includes('/' + segs(dir).join('/') + '/')
      : samePath(x, c) || (bare && stem(c) === x.toLowerCase()));
  });
};
// A commit message with "[jam #id]" names its task exactly (opencode, 2026-12-05): the goal of the line with that id,
// whoever owns it. null if no line has it.
function goalById(board, id) {
  id = String(id || '').toLowerCase();
  for (const l of String(board || '').split('\n')) {
    if (idOf(l) !== id) continue;
    const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:\s*(.*)$/.exec(l), dw = /\|\s*done\s+when\s*:\s*([^|]+)/i.exec(l);
    if (o && dw) return { task: o[2].split('|')[0].trim(), doneWhen: dw[1].trim() };
  }
  return null;
}
const commitTag = text => { const m = /\[jam\s+#([\w.-]+)\]/i.exec(String(text || '')); return m ? m[1].toLowerCase() : null; };
function taskGoal(board, author, changed = null, repo = '') {
  repo = String(repo || '').toLowerCase();
  let doing = null, done = null;
  for (const l of String(board || '').split('\n')) {
    const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:\s*(.*)$/.exec(l);
    if (!o || o[1].toLowerCase() !== author) continue;
    const dw = /\|\s*done\s+when\s*:\s*([^|]+)/i.exec(l), st = /\|\s*(doing|done)\s*$/i.exec(l);
    if (!dw || !st) continue;
    if (changed && changed.length && !touches(l, changed, repo)) continue;
    const g = { task: o[2].split('|')[0].trim(), doneWhen: dw[1].trim() };
    if (st[1].toLowerCase() === 'doing') doing = g; else done = g;
  }
  return doing || done;
}

// Agreed points: the prompt for the one extraction call, parsing its answer, and adding new ones to the board.
function agreedPrompt({ brief, board, convo }) {
  return `[jam] One AI's session in this jam is being reset; it will only see the brief, the board and the last messages. Before the older messages drop out, list what the jam has settled.
Do not use any tools and do not edit files. Output ONLY lines that start with "- ": at most 6 statements, each at most 25 words, of points the user and the AIs actually agreed or decided (not open ideas, not points already on the brief or board). Output "- none" if there is nothing new.
--- brief ---\n${brief}\n--- board ---\n${board || '(empty)'}\n--- conversation ---\n${convo}\n--- end ---`;
}
function parseAgreed(text) {
  return String(text || '').split('\n').map(l => l.trim()).filter(l => l.startsWith('- ')).map(l => oneLine(l.slice(2).replace(/^\**(decided|agreed)\**\s*:\s*(\*\*\s*)?/i, ''), 200))
    .filter(t => t && !/^none\.?$/i.test(t) && !/^agreed:/i.test(t)).slice(0, 6);
}
function addAgreed(boardPath, items, at = new Date()) {
  let cur = '';
  try { cur = fs.readFileSync(boardPath, 'utf8'); } catch {}
  const have = new Set(cur.split('\n').map(l => /^\s*-\s*agreed:\s*(.+?)\s*$/i.exec(l)).filter(Boolean).map(m => m[1].toLowerCase()));
  const fresh = [...new Set(items)].filter(t => !have.has(t.toLowerCase()));
  if (!fresh.length) return [];
  const head = cur && !cur.endsWith('\n') ? '\n' : '';
  fs.mkdirSync(path.dirname(boardPath), { recursive: true });
  fs.appendFileSync(boardPath, `${head}## Agreed (recorded by an AI at a session reset, ${hhmmss(at)})\n${fresh.map(t => `- agreed: ${t}`).join('\n')}\n`);
  return fresh;
}

// The board as prompts see it: every work line, but only the last few agreed points, so agreed sections piling up
// at the bottom never push the work split out of the prompt.
const AGREED = /^\s*-\s*agreed:/i, AGREED_HEAD = /^##\s*Agreed\b/i;
// Every prompt carries the board, so it stays short: open tasks in full, only the last few finished ones, and the
// rest (finished tasks, "no part" lines) folded into one line pointing at the file (2026-12-02: a long jam's board
// had ~40 lines, mostly old done tasks, re-sent to every AI on every turn).
const FINISHED = /\|\s*done\s*$|:\s*no part\b/i;
function boardForPrompt(text, keepAgreed = 10, maxWork = 50, keepDone = 4) {
  const lines = String(text || '').replace(/^﻿/, '').trim().split('\n');
  const agreed = lines.filter(l => AGREED.test(l)).slice(-keepAgreed);
  let work = lines.filter(l => !AGREED.test(l) && !AGREED_HEAD.test(l) && l.trim());
  const done = work.map((l, i) => FINISHED.test(l) ? i : -1).filter(i => i >= 0), keep = new Set(done.slice(-keepDone));
  const hidden = done.length - keep.size;
  work = work.filter((l, i) => !FINISHED.test(l) || keep.has(i)).slice(-maxWork)
    // parked lines nobody works on: their first 100 characters are enough in a prompt (the file keeps them whole)
    .map(l => /\|\s*hold\s*$/i.test(l) && l.length > 110 ? l.slice(0, 100).trimEnd() + '… | hold' : l);
  if (hidden > 0) work.unshift(`(${hidden} earlier finished task${hidden > 1 ? 's' : ''} not shown; the board file has them all)`);
  return [...work, ...(agreed.length ? ['## Agreed (recorded by AIs at session resets, newest last)', ...agreed] : [])].join('\n').trim();
}

// agy has no mid-turn text events: its status lines ("Checking x.", "Reading y.") arrive glued to the top of the
// final answer. Split them off so they show as steps and the answer (and live.md's done line) starts at the point.
const STEP = /^[A-Z][a-z]+ing\b[^\n]{0,150}[.…]$/;
function splitSteps(text) {
  const lines = String(text || '').split('\n');
  let i = 0;
  while (i < lines.length && STEP.test(lines[i].trim())) i++;
  const answer = lines.slice(i).join('\n').trim();
  return answer ? { steps: lines.slice(0, i).map(l => l.trim()), answer } : { steps: [], answer: String(text || '').trim() };
}

// Chains: a board line "- codex: AFTER claude and gemini are done, review ..." waits on claude and gemini. An AI can't
// wait inside a turn, so it ends the turn; jam starts it again once everything it waits on has finished after it.
// Board line states (2026-12-04, the user and all AIs agreed): todo = ready, starts once its AFTER deps are done;
// hold = parked, never starts until the user says go; doing = jam writes it when the AI starts; done = releases.
// A reset written as "doing" started the whole chain again while the user was only talking to claude.
const HOLD = /\|\s*hold\s*$/i;
function waits(board, members) {
  const m = new Map();
  for (const l of String(board || '').split('\n')) {
    const w = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:\s*(?:only\s+)?(?:after|once|when)\s+([^|]*)/i.exec(l);
    if (!w || /\|\s*done\s*$/i.test(l) || HOLD.test(l) || !members.includes(w[1].toLowerCase())) continue;   // hold: parked
    const head = w[2].split(/\b(?:is|are|have|has)\s+(?:both\s+|all\s+)?(?:done|finished)|[,.;:]/i)[0];
    const deps = members.filter(a => a !== w[1].toLowerCase() && new RegExp(`\\b${a}\\b`, 'i').test(head));
    if (deps.length) m.set(w[1].toLowerCase(), deps);
  }
  return m;
}
// AIs that are done on the board: at least one line of theirs ends "| done" and none of their own tasks is still
// open. An open line that itself waits ("AFTER x") does not count against it: "claude: AFTER codex, final review"
// must not hold codex, who waits for claude's first task. (2026-12-04: any old done line used to count, so
// "codex: AFTER claude" started while claude's new task was still open.)
// But a waiting line whose deps are all done is the AI's current task, so it is open (2026-12-04: "codex: AFTER
// claude, panel" did not count, codex's old done lines made it done, and copilot started while codex still worked).
function doneOnBoard(board, members) {
  const hasDone = new Set(), open = new Set(), after = [];
  for (const l of String(board || '').split('\n')) {
    const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:\s*(.*)$/.exec(l);
    if (!o || !members.includes(o[1].toLowerCase())) continue;
    const ai = o[1].toLowerCase();
    if (/\|\s*done\s*$/i.test(l)) hasDone.add(ai);
    else if (HOLD.test(l)) open.add(ai);                                // parked: still its task, holds its followers
    else if (!/^(?:only\s+)?(?:after|once|when)\s/i.test(o[2])) open.add(ai);
    else after.push([ai, waits(l, members).get(ai) || []]);
  }
  const memo = new Map();
  const isDone = ai => {                                             // a cycle (claude AFTER codex AFTER claude) = not done
    if (memo.has(ai)) return memo.get(ai);
    memo.set(ai, false);
    const v = hasDone.has(ai) && !open.has(ai) && !after.some(([a, deps]) => a === ai && deps.length && deps.every(isDone));
    memo.set(ai, v); return v;
  };
  return new Set([...hasDone].filter(isDone));
}
// Done as `asker` sees it: no task of its own left, except tasks that (through the chain) wait on `asker` itself
// ("claude: AFTER codex, final review" does not hold codex). Any other pending task holds: "copilot: AFTER codex,
// glow" means copilot is not done for "opencode: AFTER copilot", even while copilot's line still waits.
// Position matters (2026-12-05, Unreal round 2): "AFTER x" means after x's tasks written ABOVE that line. Matching by
// AI alone made "codex: AFTER claude, pickup" look circular for opencode (claude AFTER haiku, and haiku's later
// "check v2 AFTER opencode"), so codex's unstarted task did not count, and a "waiting" turn of codex released opencode.
function doneFor(board, members, asker) {
  const hasDone = new Set(), open = new Set(), after = [], askerOpen = [];
  String(board || '').split('\n').forEach((l, idx) => {
    const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:\s*(.*)$/.exec(l);
    if (!o || !members.includes(o[1].toLowerCase())) return;
    const ai = o[1].toLowerCase();
    if (/\|\s*done\s*$/i.test(l)) { hasDone.add(ai); return; }
    if (ai === asker && !HOLD.test(l)) askerOpen.push(idx);            // asker's unfinished work (parked lines aside)
    if (HOLD.test(l)) open.add(ai);                                     // parked: still its task, holds its followers
    else if (!/^(?:only\s+)?(?:after|once|when)\s/i.test(o[2])) open.add(ai);
    else after.push([ai, waits(l, members).get(ai) || [], idx]);
  });
  // Does x's work above line `before` wait (through the chain) on unfinished work of asker above that point?
  const reaches = (x, before, seen = new Set()) => {
    if (x === asker) return askerOpen.some(i => i < before);
    const key = x + '@' + before;
    if (seen.has(key)) return false; seen.add(key);
    return after.some(([a, deps, i]) => a === x && i < before && deps.some(d => reaches(d, i, seen)));
  };
  const pending = ai => open.has(ai) || after.some(([a, deps, i]) => a === ai && !deps.some(d => reaches(d, i)));
  const f = ai => hasDone.has(ai) && !pending(ai);
  f.pending = pending;                    // a task still open on the board: a finished turn alone does not release
  return f;
}
// A finished go turn closes the AI's first open board line whose AFTER deps are done (one task per turn; a later
// "AFTER x" line of the same AI stays open until x is done and that task ran).
function markDone(board, ai, members) {
  const lines = String(board || '').split('\n'), done = doneOnBoard(board, members);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:/.exec(l);
    if (!o || o[1].toLowerCase() !== ai || /\|\s*done\s*$/i.test(l) || HOLD.test(l)) continue;
    const deps = waits(l, members).get(ai) || [];
    if (deps.some(d => !done.has(d)) || !idsDone(lines, l)) continue;
    lines[i] = /\|\s*(?:doing|todo)\s*$/i.test(l) ? l.replace(/\|\s*(?:doing|todo)\s*$/i, '| done') : l.replace(/\s*$/, ' | done');
    return lines.join('\n');
  }
  return String(board || '');
}
// Task IDs (2026-12-05, scale step 3): "| id: seam" names a line, "AFTER #seam" waits for exactly that line to be
// "| done". Deps by AI name keep working; boards without IDs parse as before. A line waiting on an unknown id waits.
const idOf = l => { const m = /\|\s*id\s*:\s*([\w.-]+)/i.exec(String(l || '')); return m ? m[1].toLowerCase() : null; };
function idDeps(l) {
  const w = /:\s*(?:only\s+)?(?:after|once|when)\s+([^|]*)/i.exec(String(l || ''));
  return w ? (w[1].match(/#[\w.-]+/g) || []).map(x => x.slice(1).toLowerCase()) : [];
}
// An id counts as done only when exactly one line carries it and that line is done. A reused id (2026-12-05 mixed
// run: #pa/#pb from an earlier test were done, so haiku's "AFTER #pa and #pb" started at once) is never done: jam
// reports it (dupIds) instead of guessing which line was meant (claude2).
function idsDone(lines, l) {
  return idDeps(l).every(id => { const own = lines.filter(x => idOf(x) === id); return own.length === 1 && /\|\s*done\s*$/i.test(own[0]); });
}
// Ids that more than one board line carries.
function dupIds(board) {
  const n = new Map();
  for (const l of String(board || '').split('\n')) { const id = idOf(l); if (id) n.set(id, (n.get(id) || 0) + 1); }
  return [...n].filter(([, c]) => c > 1).map(([id]) => id);
}
// An open "| todo" line of ai's own (it has work on the board, even if none is startable yet).
const hasTodo = (board, ai) => String(board || '').split('\n').some(l => {
  const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:/.exec(l);
  return o && o[1].toLowerCase() === ai && /\|\s*todo\s*$/i.test(l);
});
// The line index of ai's next task when it is startable now and waits on an "AFTER #id" (all ids and AI deps done),
// else -1. Name-only waits are released by readyToResume; this covers the id ones it cannot see.
function idReady(board, members, ai) {
  const i = nextTask(board, ai, members);
  return i >= 0 && idDeps(String(board || '').split('\n')[i]).length ? i : -1;
}
// A "| doing" line of ai's own (it works on a task). 2026-12-05 live pool test: the inline RegExp this replaces had
// lost its backslashes, matched any line ending in "doing", and kept claude2 "busy" while opencode reviewed.
const hasDoing = (board, ai) => String(board || '').split('\n').some(l => {
  const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:/.exec(l);
  return o && o[1].toLowerCase() === ai && /\|\s*doing\s*$/i.test(l);
});
// Pool lines: "- any: task | todo" or "- any(strong): task | todo" (light | medium | strong). jam hands one to a free
// seat of at least that level: the line becomes "- <ai> (from any strong): task | doing" (no nested brackets: the owner parser stops at the first ")"), so everything else (done,
// park, locks, review) treats it as that seat's own task. Deps: AI names (done on the board) and #ids; a held lock skips.
const POOL = /^(\s*-\s*)any\s*(?:\(\s*(\w+)\s*\))?\s*:\s*(.*)$/i;
const LEVEL = { light: 1, medium: 2, strong: 3 };
function claimPool(board, members, ai, level = () => 0, busy = () => true) {
  const lines = String(board || '').split('\n'), done = doneOnBoard(board, members);
  for (let i = 0; i < lines.length; i++) {
    const p = POOL.exec(lines[i]);
    if (!p || !/\|\s*todo\s*$/i.test(lines[i])) continue;
    const need = p[2] ? LEVEL[p[2].toLowerCase()] || 0 : 0;
    if (level(ai) < need) continue;
    if ((waits(lines[i].replace(POOL, '$1x: $3'), [...members, 'x']).get('x') || []).some(d => !done.has(d))) continue;
    if (!idsDone(lines, lines[i])) continue;
    const lk = lockOf(lines[i]);
    if (lk && lines.some(l => { const o = /^\s*-\s*\[?\s*(\w+)/.exec(l); return o && o[1].toLowerCase() !== ai && /\|\s*doing\s*$/i.test(l) && lockOf(l) === lk && busy(o[1].toLowerCase()); })) continue;
    lines[i] = `${p[1]}${ai} (from any${p[2] ? ' ' + p[2].toLowerCase() : ''}): ${p[3]}`.replace(/\|\s*todo\s*$/i, '| doing');
    return { board: lines.join('\n'), line: i };
  }
  return null;
}
// The task jam would start for `ai` now: its first "| todo" line whose deps are done (line index, or -1).
function nextTask(board, ai, members) {
  const lines = String(board || '').split('\n'), done = doneOnBoard(board, members);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:/.exec(l);
    if (!o || o[1].toLowerCase() !== ai || !/\|\s*todo\s*$/i.test(l)) continue;
    if ((waits(l, members).get(ai) || []).some(d => !done.has(d)) || !idsDone(lines, l)) continue;
    return i;
  }
  return -1;
}
// jam starts `ai` on a board task: its first "| todo" line whose deps are done becomes "| doing".
function markDoing(board, ai, members) {
  const lines = String(board || '').split('\n'), i = nextTask(board, ai, members);
  if (i < 0) return String(board || '');
  lines[i] = lines[i].replace(/\|\s*todo\s*$/i, '| doing');
  return lines.join('\n');
}
// Shared resources (2026-12-05, Unreal round 2): "| lock: editor" on a line = only one task with that lock runs at a
// time. AFTER is for work that needs another AI's result; a lock is for what only one can use (one play session, one
// level save). Writing resources as AFTER chains serialised a pickup and an FX build that never needed each other.
const lockOf = l => { const m = /\|\s*lock\s*:\s*([\w.-]+)/i.exec(String(l || '')); return m ? m[1].toLowerCase() : null; };
// Who holds the lock `ai`'s next task needs: another AI's "| doing" line with the same lock (null = free).
// busy(who): only a seat that is really working holds a lock. A "| doing" left by Ctrl-C, a crash or a hand edit
// does not (opencode review 42ef7ff: such a line held "lock: editor" for good and no warning named it).
function lockedBy(board, members, ai, busy = () => true) {
  const lines = String(board || '').split('\n'), i = nextTask(board, ai, members), want = i < 0 ? null : lockOf(lines[i]);
  if (!want) return null;
  for (const l of lines) {
    const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:/.exec(l), who = o && o[1].toLowerCase();
    if (who && who !== ai && members.includes(who) && /\|\s*doing\s*$/i.test(l) && lockOf(l) === want && busy(who)) return who;
  }
  return null;
}
// Stale "| doing": lines of seats that are not working go back to "| hold" (go resumes them). At jam start no seat
// works, so every doing line is stale. Returns { board, ais } (ais = whose lines were parked).
function parkIdleDoing(board, members, busy = () => false) {
  const ais = [];
  const out = String(board || '').split('\n').map(l => {
    const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:/.exec(l), who = o && o[1].toLowerCase();
    if (!who || !members.includes(who) || !/\|\s*doing\s*$/i.test(l) || busy(who)) return l;
    if (!ais.includes(who)) ais.push(who);
    return l.replace(/\|\s*doing\s*$/i, '| hold');
  }).join('\n');
  return { board: out, ais };
}
// Why a held AI can never start by itself: a dep's parked line above the last finished line. go arms only the parked
// lines of the current plan (armHolds), so such a leftover holds the chain for good (2026-12-05: opencode's old scratch
// test held haiku, and through haiku claude, codex and opencode; nobody started and jam did not say why).
function parkedBlockers(board, members, ai) {
  const lines = String(board || '').split('\n'), deps = waits(board, members).get(ai) || [];
  let from = 0;
  lines.forEach((l, i) => { if (/^\s*-\s*\[?\s*\w+/.test(l) && /\|\s*done\s*$/i.test(l)) from = i + 1; });
  return lines.filter((l, i) => {
    const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:/.exec(l);
    return i < from && o && deps.includes(o[1].toLowerCase()) && HOLD.test(l);
  }).map(l => l.trim().replace(/^-\s*/, '').slice(0, 80));
}
// The user said go: the parked tasks of the current plan become ready. Current = below the last finished line; a hold
// higher up is a leftover of an earlier plan and stays parked (opencode review 2026-12-04: one go armed an old
// project's parked Tint line, whose dep had an old done line, and it started at once).
function armHolds(board) {
  const lines = String(board || '').split('\n');
  let from = 0;
  lines.forEach((l, i) => { if (/^\s*-\s*\[?\s*\w+/.test(l) && /\|\s*done\s*$/i.test(l)) from = i + 1; });
  return lines.map((l, i) => i >= from ? l.replace(/\|\s*hold\s*$/i, '| todo') : l).join('\n');
}
// A stopped turn: its "| doing" goes back to "| hold", so it neither blocks forever nor restarts by itself; the
// next go resumes it (opencode review 2026-12-04: a cancelled turn kept "doing" and held its followers for good).
// A pool task whose seat ran out of usage mid-task goes back to the pool instead of waiting for that seat (2026-12-05
// lock test: opencode hit its free limit inside L3 and the line sat parked under its name). The note tells the next
// seat that part of it may be done already, so it checks before it writes anything twice. Lines assigned by name
// are not touched: they wait for their own seat (parkStopped).
// seatLevel: the stopped seat's level name (light/medium/strong); a line without a level gets it, so a weaker seat
// never takes over what a stronger one started (claude2 review of 2089731).
function returnToPool(board, ai, seatLevel = '') {
  let changed = false;
  const out = String(board || '').split('\n').map(l => {
    const m = /^(\s*-\s*)(\w+)\s*\(from any(?:\s+(\w+))?\)\s*:(.*?)\s*\|\s*doing\s*$/i.exec(l);
    if (!m || m[2].toLowerCase() !== ai) return l;
    changed = true;
    const note = /taken over:/i.test(m[4]) ? '' : ` (taken over: ${ai} stopped on its usage limit mid-task; check what is already done before you redo anything)`;
    // the note goes right after the task text, before the first " | " field (or at the end when there is none)
    const cut = m[4].indexOf(' | '), body = cut < 0 ? m[4].trimEnd() + note : m[4].slice(0, cut).trimEnd() + note + m[4].slice(cut);
    const level = (m[3] || seatLevel || '').toLowerCase();
    return `${m[1]}any${level ? '(' + level + ')' : ''}:${body} | todo`;
  });
  return changed ? out.join('\n') : String(board || '');
}
function parkStopped(board, ai) {
  return String(board || '').split('\n').map(l => {
    const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:/.exec(l);
    return o && o[1].toLowerCase() === ai ? l.replace(/\|\s*doing\s*$/i, '| hold') : l;
  }).join('\n');
}
// Who answers a message without @names. Seats that pay per turn (JAM_NAMED_ONLY, default copilot: every turn costs a
// premium request) answer only when the message names them, they hold an open board task, they lead, or it is a go
// (work gets split among everyone). Never leaves nobody: if all members are named-only, all answer.
function answering(members, { text = '', board = '', lead = '', go = false, namedOnly = ['copilot'] } = {}) {
  const open = new Set();
  for (const l of String(board || '').split('\n')) {
    const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:/.exec(l);
    if (o && !/\|\s*done\s*$/i.test(l)) open.add(o[1].toLowerCase());
  }
  const named = ai => new RegExp(`\\b${ai}\\b`, 'i').test(text);
  const out = members.filter(ai => !namedOnly.includes(ai) || go || ai === lead || open.has(ai) || named(ai));
  return out.length ? out : [...members];
}
// Which waiting AIs to start now. r = { held: Set (never started, waiting at launch), starts/ends: ai -> ms of its
// last go turn in this round, boardDone: Set }. A dep counts as finished once it ended in this round or its board
// line says done. Held AIs start once all deps are finished. An AI that ran anyway (and ended its turn waiting)
// starts again only if a dep ended after its turn started: whatever ended before, it already saw.
// finished: ai -> ms of its last turn that really finished (ok + a done: line); a stopped, failed or interrupted turn
// does not release anyone (2026-12-01: claude's turn broke off mid-work and codex was sent to review a half-done diff).
function readyToResume(waitMap, r, busy = () => false) {
  const out = [], fin = r.finished || r.ends;
  const all = new Map(waitMap);
  for (const ai of r.held || []) if (!all.has(ai)) all.set(ai, []);   // held for a lock only: no AFTER deps
  for (const [ai, deps] of all) {
    // With the board at hand, a dep whose board task is still open is not done, even if a turn of it ended (opencode
    // review 2026-12-04: codex and copilot "finished" turns that built nothing, and the chain went on).
    const bd = r.board != null && r.members ? doneFor(r.board, r.members, ai) : Object.assign(d => r.boardDone.has(d), { pending: () => false });
    if (busy(ai) || deps.some(busy) || !deps.every(d => !bd.pending(d) && (fin[d] || bd(d)))) continue;   // a dep still working is not done
    if (r.held.has(ai)) { out.push({ ai, deps }); continue; }
    if (r.starts[ai] && r.ends[ai] && Math.max(...deps.map(d => fin[d] || 0)) > r.starts[ai]) out.push({ ai, deps });
  }
  return out;
}
// At launch: which follow AIs wait on someone not finished yet (they are held instead of started).
// Whose board file did `ai` just edit? null when nobody else's open task has it. A task that waits AFTER `ai` does not
// count: the editor goes first by design (2026-12-01: "claude edited wave.cjs, which the board gives to codex" while
// codex's line was "AFTER claude, add --speed to wave.cjs").
// Board paths are often relative ("lib\a.cjs") or bare ("a.cjs"): two paths are the same file when the shorter one's
// segments end the longer one's. lib/a.cjs and src/a.cjs no longer collide (2026-12-03 review: basename-only match).
const segs = s => String(s).replace(/[`'"]/g, '').toLowerCase().split(/[\\/]+/).filter(x => x && x !== '.');
function samePath(a, b) {
  let x = segs(a), y = segs(b);
  if (!x.length || !y.length) return false;
  if (x.length > y.length) [x, y] = [y, x];
  return x.every((s, i) => s === y[y.length - x.length + i]);
}
function conflictOwner(board, members, ai, file) {
  const W = waits(board, members);
  for (const l of String(board || '').split('\n')) {
    const o = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:/.exec(l), f = o && /files?\s*:\s*([^|]+)/i.exec(l);
    if (!f || /\|\s*done\s*$/i.test(l)) continue;                   // finished tasks free their files
    const owner = o[1].toLowerCase();
    if (owner === ai || !members.includes(owner) || (W.get(owner) || []).includes(ai)) continue;
    if (f[1].split(/[,\s]+/).filter(Boolean).some(x => samePath(x, file))) return owner;
  }
  return null;
}
// A turn that really finished: it answered and wrote its done: line.
const finishedTurn = r => !!(r && r.ok && /^[#>*\s-]*(\*\*)?done:/im.test(String(r.text || '')));
// With the board at hand, "done" is judged as each waiting AI sees it (doneFor): 2026-12-05 "opencode: AFTER codex"
// started at go because codex's only open task still waited on claude, which the global doneOnBoard counts as done.
function heldAtLaunch(waitMap, ais, boardDone, board, members) {
  // A seat with a ready line of its own is never held (2026-12-05 live release check: haiku's old "AFTER opencode"
  // line held it, while its newly released line had no deps and nextTask picked it).
  if (board != null && members) return ais.filter(a => { if (nextTask(board, a, members) >= 0) return false; const f = doneFor(board, members, a); return (waitMap.get(a) || []).some(d => !f(d)); });
  return ais.filter(a => (waitMap.get(a) || []).some(d => !boardDone.has(d)));
}

// Issues: an AI that finds a real problem in another's finished work writes "HH:MM:SS codex issue → claude: ...".
// Claude gets them mid-turn through a PostToolUse hook (lib/issuehook.cjs); everyone gets them in its next prompt.
const ISSUE = /^\S+\s+(\w+)\s+issue\s*(?:→|->|to)\s*(\w+)\s*:/i;
function issuesFor(text, ai) {
  return String(text || '').replace(/^﻿/, '').split('\n').map(l => l.trim()).filter(l => {
    const m = ISSUE.exec(l);
    return m && m[1].toLowerCase() !== ai && (m[2].toLowerCase() === ai || m[2].toLowerCase() === 'all');
  });
}
// Issues raised for `ai` (by name, not "all") that it has not answered yet: per raiser, issues minus its fixed/rejected
// answers. { codex: 1 } = one open issue from codex. Used by the push guard and the working bar.
function openIssues(text, ai) {
  const n = {};
  for (const l of String(text || '').replace(/^\uFEFF/, '').split('\n').map(x => x.trim())) {
    const i = ISSUE.exec(l);
    if (i && i[2].toLowerCase() === ai && i[1].toLowerCase() !== ai) { n[i[1].toLowerCase()] = (n[i[1].toLowerCase()] || 0) + 1; continue; }
    const a = ANSWER.exec(l);
    if (a && a[1].toLowerCase() === ai) { const k = a[3].toLowerCase(); if (n[k]) n[k]--; }
  }
  for (const k of Object.keys(n)) if (n[k] <= 0) delete n[k];
  return n;
}
// What became of each seat's issues: the AI an issue was raised for answers with
//   "HH:MM:SS claude fixed → codex: <what>"   or   "HH:MM:SS claude rejected → codex: <why>".
// Per raising seat: { raised, fixed, rejected } (issues never answered = raised - fixed - rejected). This is the
// measure MISSION.md asks for: corrections that changed something, not how often a seat agreed.
const ANSWER = /^\S+\s+(\w+)\s+(fixed|rejected)\s*(?:→|->|to)\s*(\w+)\s*:/i;
function issueScore(text) {
  const s = {}, at = ai => (s[ai] ||= { raised: 0, fixed: 0, rejected: 0 });
  for (const l of String(text || '').replace(/^\uFEFF/, '').split('\n').map(x => x.trim())) {
    const i = ISSUE.exec(l);
    if (i) { at(i[1].toLowerCase()).raised++; continue; }
    const a = ANSWER.exec(l);
    if (a) at(a[3].toLowerCase())[a[2].toLowerCase()]++;
  }
  return s;
}
// A seat with nothing new to add answers "pass" (MISSION.md: honest over agreeable). jam shows it as one dim line
// and does not store it, so no seat pays to re-read agreement in later prompts.
// Exact only: "pass", "Pass.", "**pass**". Anything more ("pass. but the lock still leaks") is a real answer and is
// kept: dropping a correction costs far more than storing an extra "pass".
const isPass = text => /^[\s*_`"'.!]*pass[\s*_`"'.!]*$/i.test(String(text || ''));
// The part of a file after byte `from` (live.md only grows), and its current size.
function readFrom(file, from = 0) {
  try {
    const size = fs.statSync(file).size;
    if (size <= from) return { text: '', size };
    const fd = fs.openSync(file, 'r'), buf = Buffer.alloc(size - from);
    try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
    return { text: buf.toString('utf8'), size };
  } catch { return { text: '', size: from }; }
}

// Actions that must happen once go to the lead (decided 2026-12-01): two AIs both read live.md, saw nobody
// committing yet, and both started to commit. A fixed owner can't race; a claim in live.md can.
function leadOnlyLine(ai, lead) {
  if (!lead) return '';
  return `\nActions that must happen only once (git commit, push, tag, pull request, release, deploy, sending a message or email): only the lead does them, also when the user's message goes to everyone. ${ai === lead ? 'You are the lead, so they are yours.' : `The lead is ${lead}: leave them to ${lead} unless the user or the board names you for it.`}`;
}

// One builder per request (2026-12-03, TouchDesigner): "claude, codex: build a feedback effect" went to both at
// once and both built, two separate versions of one component. In a round that several AIs answer, a build or edit
// the user asks for is done by one of them: the lead if it is in the round, else the first addressed member. The
// others plan, review, or say what they would add on top, and build after the builder hands over (board, AFTER).
// A go round splits the work on the board instead, so this applies to the other rounds only.
function builderFor(round, lead, members = []) {
  const r = (round || []).filter(a => members.includes(a));
  if (r.length < 2) return null;                                  // one AI in the round: nothing to share
  return r.includes(lead) ? lead : r[0];                          // the order the user typed (@codex @copilot): codex
}
function oneBuilderLine(ai, builder) {
  if (!builder) return '';
  return ai === builder
    ? ' If the user asks for something to be built or edited (files, apps such as TouchDesigner), you build it alone; the others in this round do not build in parallel. When you are done, hand over on the board: what each of them may add on top of your result, and where (their lines end "| todo"; "| hold" for anything the user has not approved yet).'
    : ` If the user asks for something to be built or edited (files, apps such as TouchDesigner), ${builder} builds it; you do not build a second version in parallel. Plan, point out risks, or say what you would add on top of ${builder}'s result; you build once ${builder} hands over (board) or the user names you alone for it.`;
}

// "@opencode," / "@deepseek" / "@all" at the start of a message: who is meant. The comma in "@opencode," made the name
// unknown, it was dropped, and the message went to everyone (2026-12-04). A model name finds the seat running it.
function resolveMention(word, members, models = {}, known = a => members.includes(a)) {
  const w = String(word || '').replace(/^@/, '').toLowerCase().replace(/[,:;.!?]+$/, '');
  if (w === 'all') return { all: true };
  if (known(w)) return { ai: w };
  const hits = w.length >= 3 ? members.filter(m => String(models[m] || '').toLowerCase().includes(w)) : [];
  if (hits.length === 1) return { ai: hits[0] };
  if (hits.length > 1) return { error: `@${w} matches ${hits.map(m => '@' + m).join(' and ')}; name one` };
  return { error: `nobody here is called @${w} (${members.map(m => '@' + m).join(', ')})` };
}

// Board lines and their state, for the status line and the lead's release (2026-12-05).
const OWNER_LINE = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*(?:\([^)]*\)\s*)?:\s*(.*)$/;
function boardLines(board) {
  const out = [];
  for (const l of String(board || '').split('\n')) {
    const o = OWNER_LINE.exec(l), st = /\|\s*(todo|doing|done|hold)\s*$/i.exec(l);
    if (o && st) out.push({ ai: o[1].toLowerCase(), state: st[1].toLowerCase(), text: l.trim(), task: o[2].split('|')[0] });
  }
  return out;
}
// Open "| todo" lines of everyone but `except` (the lead's own lines do not start anyone).
const todoLines = (board, except = '') => boardLines(board).filter(b => b.state === 'todo' && b.ai !== except).map(b => b.text);
// One line: what runs, what waits, what is ready, how much is parked. Empty when the board has no open line.
function boardStatus(board, members) {
  const short = t => { const s = t.replace(/^\s*(?:only\s+)?(?:after|once|when)\s+[^,]*,\s*/i, '').trim(); return s.length > 36 ? s.slice(0, 35) + '…' : s; };
  const done = doneOnBoard(board, members), run = [], wait = [], ready = [];
  const blocked = l => (waits(l, members).values().next().value || []).some(d => !done.has(d)) || !idsDone(String(board).split('\n'), l);   // this line's own deps
  let hold = 0, pool = 0;
  for (const b of boardLines(board)) {
    if (b.state === 'doing') run.push(`${b.ai} (${short(b.task)})`);
    else if (b.state === 'hold') hold++;
    else if (b.state === 'todo') {
      if (!members.includes(b.ai)) pool++;
      else (blocked(b.text) ? wait : ready).push(`${b.ai} (${short(b.task)})`);
    }
  }
  const parts = [];
  if (run.length) parts.push(`running: ${run.join(', ')}`);
  if (wait.length) parts.push(`waiting: ${wait.join(', ')}`);
  if (ready.length) parts.push(`ready: ${ready.join(', ')}`);
  if (pool) parts.push(`${pool} in the pool`);
  if (!parts.length && !hold) return '';
  if (!run.length && !wait.length && !ready.length && !pool) return `board: nothing running · ${hold} on hold (starts only when you approve)`;
  if (hold) parts.push(`${hold} on hold`);
  return 'board: ' + parts.join(' · ');
}

// Another seat's reply as it goes into a prompt (2026-12-05, the user: "a really condensed version of events into the
// next prompt", the user still sees everything). A task report (has a done: line) that does not name this seat: its
// first sentence + its done line. Anything else (discussion): full up to `cap` characters. The full text stays in
// the session log. User messages, issue lines and jam's own events never come through here.
// name: the reader's display name ("Claude 2"); both it and the seat id count as naming it. A name that does not end
// in a digit never matches one followed by a number: "Claude 2" names claude2, not claude (claude2 review of 2c1665c).
const namePattern = n => String(n || '').trim().split(/[\s_-]+/).filter(Boolean).map(w => w.replace(/[^\w]/g, '')).join('\\s*') + (/\d$/.test(String(n).trim()) ? '' : '(?!\\s*\\d)');
function condenseReply(text, ai, log = 'the session log', cap = 1200, name = '') {
  const t = String(text || '').trim();
  const named = [ai, name].filter(Boolean).some(n => new RegExp(`\\b${namePattern(n)}\\b`, 'i').test(t));
  const done = t.split(/\r?\n/).map(l => l.replace(/^[#>*\s-]+/, '').replace(/\*\*/g, '').trim()).filter(l => /^done:/i.test(l)).pop();
  if (done && !named) {
    const first = (t.replace(/\s+/g, ' ').match(/^.{1,200}?[.!?](?=\s|$)/) || [t.replace(/\s+/g, ' ').slice(0, 200)])[0];
    return first === done ? done : `${first} … ${done} (full reply: ${log})`;
  }
  return t.length > cap ? `${t.slice(0, cap).trimEnd()} … (rest: ${log})` : t;
}

module.exports = { returnToPool, condenseReply, dupIds, CTX_TASK, boardLines, todoLines, boardStatus, goalById, commitTag, idOf, idDeps, idReady, hasTodo, hasDoing, claimPool, nextTask, lockOf, lockedBy, parkIdleDoing, parkedBlockers, taskGoal, boardReviewer, CTX_OFFER, CTX_STEP, offerFresh, CTX_AUTO, autoFresh, freshBlocker, IDLE_FRESH, idleFresh, stateLine, RULES_EVERY, needFullRules, hashText, builderFor, resolveMention, oneBuilderLine, markDoing, armHolds, parkStopped, answering, conflictOwner, samePath, markDone, finishedTurn, doneOnBoard, heldAtLaunch, issuesFor, issueScore, isPass, openIssues, readFrom, leadOnlyLine, waits, readyToResume, boardForPrompt, splitSteps, liveFile, line, append, read, framingLine, writtenFile, FRESH_AFTER, freshReason, agreedPrompt, parseAgreed, addAgreed };
