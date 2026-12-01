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
const framingLine = file => `\nLive notes: ${file} gets one line per step of every AI in this jam (time, who, working/done, what, files). On a long task, read its last ~20 lines between your steps and build on work the others have finished instead of redoing it; you may add your own line there ("HH:MM:SS <you> done: <what> [files]").`;

// The file an activity line ("edit  lib/a.cjs", agy "write_file  x.js") writes to, or null.
const WRITE = /^(write|edit|multiedit|notebookedit|write_file|write_to_file|edit_file|replace|replace_file_content|multi_replace_file_content|create_file)\s+(.+)$/i;
function writtenFile(text) {
  const w = WRITE.exec(String(text).trim());
  return w ? w[2].replace(/…$/, '').trim() : null;
}

// Reset after a turn whose uncached input passed `uncached`, or whose total input passed `total`.
const FRESH_AFTER = { codex: { uncached: 100000, total: 1500000 }, gemini: { uncached: 150000, total: 1500000 } };
function freshReason(ai, u, limits = FRESH_AFTER) {
  const lim = limits[ai];
  if (!u || !lim) return null;
  const fresh = Math.max(0, u.in - (u.cached || 0));
  if (fresh >= lim.uncached) return { why: 'uncached', fresh, total: u.in };
  if (u.in >= lim.total) return { why: 'total', fresh, total: u.in };
  return null;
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
function boardForPrompt(text, keepAgreed = 10, maxWork = 50) {
  const lines = String(text || '').replace(/^﻿/, '').trim().split('\n');
  const agreed = lines.filter(l => AGREED.test(l)).slice(-keepAgreed);
  const work = lines.filter(l => !AGREED.test(l) && !AGREED_HEAD.test(l)).slice(-maxWork);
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
function waits(board, members) {
  const m = new Map();
  for (const l of String(board || '').split('\n')) {
    const w = /^\s*-\s*\[?\s*(\w+)\s*\]?\s*:\s*(?:only\s+)?(?:after|once|when)\s+([^|]*)/i.exec(l);
    if (!w || /\|\s*done\s*$/i.test(l) || !members.includes(w[1].toLowerCase())) continue;
    const head = w[2].split(/\b(?:is|are|have|has)\s+(?:both\s+|all\s+)?(?:done|finished)|[,.;:]/i)[0];
    const deps = members.filter(a => a !== w[1].toLowerCase() && new RegExp(`\\b${a}\\b`, 'i').test(head));
    if (deps.length) m.set(w[1].toLowerCase(), deps);
  }
  return m;
}
// ends: ai -> time its last go turn ended (ok). Returns the AIs to start again: all their deps ended after they did.
function readyToResume(waitMap, ends, busy = () => false) {
  const out = [];
  for (const [ai, deps] of waitMap) {
    if (busy(ai) || !ends[ai] || !deps.every(d => ends[d])) continue;
    if (Math.max(...deps.map(d => ends[d])) > ends[ai]) out.push({ ai, deps });
  }
  return out;
}

// Actions that must happen once go to the lead (decided 2026-12-01): two AIs both read live.md, saw nobody
// committing yet, and both started to commit. A fixed owner can't race; a claim in live.md can.
function leadOnlyLine(ai, lead) {
  if (!lead) return '';
  return `\nActions that must happen only once (git commit, push, tag, pull request, release, deploy, sending a message or email): only the lead does them, also when the user's message goes to everyone. ${ai === lead ? 'You are the lead, so they are yours.' : `The lead is ${lead}: leave them to ${lead} unless the user names you for it.`}`;
}

module.exports = { leadOnlyLine, waits, readyToResume, boardForPrompt, splitSteps, liveFile, line, append, read, framingLine, writtenFile, FRESH_AFTER, freshReason, agreedPrompt, parseAgreed, addAgreed };
