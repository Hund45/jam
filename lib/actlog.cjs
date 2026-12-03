// /log: a live feed of what every AI does (commands, tool calls, results, thinking, tokens), shown in a Windows
// Terminal split pane next to jam. jam only appends lines to <session>/actions.ndjson; the pane is a separate
// process (this file run with node), so jam's own screen is never redrawn for it (full repaints made typing lag).
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = 'actions.ndjson';
const one = (s, n = 160) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const firstLines = (s, k = 3, n = 140) => String(s ?? '').split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim()).slice(0, k).map(l => one(l, n));
const unwrap = c => { const m = /-Command\s+"([\s\S]*)"\s*$/.exec(c || '') || /-Command\s+'([\s\S]*)'\s*$/.exec(c || ''); return m ? m[1].replace(/\\"/g, '"').replace(/''/g, "'") : c; };
const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => x?.text || '').join('\n') : '';

// One raw JSON event from a CLI -> log entries { k, text, lines?, err? }.
// k: think · tool · out · say · note. Claude's own thinking text is not in its stream (empty, signed), so it shows as a pulse.
function describe(ai, e, st = {}) {
  const out = [];
  if (ai === 'claude') {
    if (e.type === 'assistant') for (const c of e.message?.content || []) {
      if (c.type === 'thinking') out.push({ k: 'think', text: one(c.thinking, 400) });
      if (c.type === 'text' && c.text.trim()) out.push({ k: 'say', text: one(c.text, 200) });
      if (c.type === 'tool_use') {
        const i = c.input || {};
        const arg = i.command || i.file_path || i.pattern || i.url || i.query || i.prompt || i.description || '';
        out.push({ k: 'tool', tool: c.name, text: one(arg, 400), note: i.command && i.description ? one(i.description, 90) : '' });
      }
    }
    if (e.type === 'user') for (const c of e.message?.content || []) if (c.type === 'tool_result') {
      const t = textOf(c.content);
      out.push({ k: 'out', err: !!c.is_error, lines: firstLines(t), size: t.length });
    }
  } else if (ai === 'codex') {
    const it = e.item;
    if (it && e.type === 'item.completed') {
      if (it.type === 'reasoning' && it.text) out.push({ k: 'think', text: one(it.text, 400) });
      if (it.type === 'command_execution') {
        out.push({ k: 'tool', tool: 'shell', text: one(unwrap(it.command), 400) });
        out.push({ k: 'out', err: it.exit_code != null && it.exit_code !== 0, code: it.exit_code, lines: firstLines(it.aggregated_output), size: String(it.aggregated_output || '').length });
      }
      if (it.type === 'file_change') for (const c of it.changes || []) out.push({ k: 'tool', tool: 'edit', text: `${c.kind || 'update'} ${one(c.path)}` });
      if (it.type === 'mcp_tool_call') out.push({ k: 'tool', tool: 'mcp', text: `${it.server}.${it.tool}` });
      if (it.type === 'web_search') out.push({ k: 'tool', tool: 'search', text: one(it.query) });
      if (it.type === 'agent_message' && it.text) out.push({ k: 'say', text: one(it.text, 200) });
    }
  } else if (ai === 'gemini') {
    const s = e.step_update;
    if (s && s.step_type === 'tool' && s.state === 'ACTIVE' && !(st.toolSeen ||= new Set()).has(s.step_index)) {
      st.toolSeen.add(s.step_index);
      const p = s.tool_info?.parameters || {};
      out.push({ k: 'tool', tool: s.tool_name, text: one(p.CommandLine || p.Path || p.AbsolutePath || p.Query || Object.values(p)[0] || '', 400) });
    }
    if (s && s.step_type === 'tool' && (s.state === 'DONE' || s.state === 'ERROR')) {
      const ti = s.tool_info || {};
      out.push({ k: 'out', err: s.state === 'ERROR', lines: firstLines(ti.error?.message || ti.output), secs: s.duration_seconds });
    }
    if (s && /think|plan/i.test(s.step_type || '') && (s.text_delta || s.thinking)) out.push({ k: 'think', text: one(s.text_delta || s.thinking, 400) });
  } else if (ai === 'opencode') {
    const p = e.part || {};
    if (e.type === 'text' && p.text && p.text.trim()) out.push({ k: 'say', text: one(p.text, 200) });
    if (e.type === 'tool_use') {
      const i = (p.state && p.state.input) || {};
      out.push({ k: 'tool', tool: p.tool || 'tool', text: one(i.filePath || i.path || i.file_path || i.command || i.pattern || i.url || '', 400) });   // full paths: file claims use them
      if (p.state && p.state.status !== 'running') out.push({ k: 'out', err: p.state.status === 'error', lines: firstLines(p.state.output || p.state.error), size: String(p.state.output || '').length });
    }
  } else if (ai === 'copilot') {
    if (e.type === 'assistant.message_delta' && e.data?.deltaContent) out.push({ k: 'say', text: one(e.data.deltaContent, 200) });
    if (e.type === 'tool.execution_start') out.push({ k: 'tool', tool: e.data?.toolName || e.data?.name || 'tool', text: one(e.data?.title || e.data?.command || e.data?.path || '', 400) });
    if (e.type === 'tool.execution_complete') out.push({ k: 'out', err: !!e.data?.error, lines: firstLines(e.data?.output), size: String(e.data?.output || '').length });
  }
  return out;
}

// jam side: append-only writer (never throws, never blocks the turn).
function writer(dir) {
  const f = path.join(dir, FILE);
  return (ai, entry) => { try { fs.appendFileSync(f, JSON.stringify({ t: Date.now(), ai, ...entry }) + '\n'); } catch {} };
}

// ---- the pane ---------------------------------------------------------------------------------------------
const C = { claude: [217, 119, 87], codex: [120, 200, 255], gemini: [140, 180, 255], copilot: [126, 87, 194], opencode: [236, 178, 72], user: [170, 150, 255] };
const fg = (c, s) => `\x1b[38;2;${c[0]};${c[1]};${c[2]}m${s}\x1b[0m`;
const dim = s => `\x1b[2m${s}\x1b[22m`;
const ICON = { user: '»', think: '◌', tool: '▶', out: '└', say: '❝', start: '┏', end: '┗', note: '·' };
const hhmmss = t => new Date(t).toTimeString().slice(0, 8);
const bar = (n, max, w = 14) => { const f = Math.max(0, Math.min(w, Math.round(w * n / Math.max(1, max)))); return '█'.repeat(f) + '░'.repeat(w - f); };
const fmtK = n => n >= 1000 ? (n / 1000).toFixed(n >= 1e4 ? 0 : 1) + 'k' : String(n);

function format(ev, width = 80, colors = C) {
  const col = colors[ev.ai] || [200, 200, 200];
  const head = `${dim(hhmmss(ev.t))} ${fg(col, (ev.ai || '').padEnd(6))} ${fg(col, ICON[ev.k] || '·')} `;
  const room = Math.max(20, width - 18);
  const clip = s => (s.length > room ? s.slice(0, room - 1) + '…' : s);
  const pad = ' '.repeat(17);
  switch (ev.k) {
    case 'start': return `\n${head}${fg(col, '\x1b[1mturn')}${dim(' · ' + clip(ev.text || ''))}`;
    case 'think': return ev.text ? `${head}${dim('\x1b[3m' + clip(ev.text) + '\x1b[23m')}` : `${head}${dim('thinking…')}`;
    case 'tool': return `${head}${fg(col, (ev.tool || 'tool').toLowerCase())} ${clip(ev.text || '')}${ev.note ? '\n' + pad + dim('  ' + clip(ev.note)) : ''}`;
    case 'out': {
      const mark = ev.err ? fg([255, 110, 110], ev.code != null ? `✗ exit ${ev.code}` : '✗ error') : fg([120, 220, 140], '✓');
      const meta = [ev.size != null ? `${fmtK(ev.size)} chars` : '', ev.secs != null ? `${ev.secs.toFixed(1)}s` : ''].filter(Boolean).join(' · ');
      const body = (ev.lines || []).map(l => pad + dim('  ' + clip(l))).join('\n');
      return `${dim(pad.slice(0, -1))}${fg(col, '└')} ${mark}${meta ? dim(' ' + meta) : ''}${body ? '\n' + body : ''}`;
    }
    case 'say': return `${head}${clip(ev.text || '')}`;
    case 'user': return `
${head}[1m${clip(ev.text || '')}[22m`;
    case 'end': {
      const u = ev.usage || {}, secs = (ev.ms || 0) / 1000;
      const ok = ev.ok === false ? fg([255, 110, 110], ev.cancelled ? 'stopped' : 'failed') : fg([120, 220, 140], 'done');
      return `${head}${ok} ${dim(`${secs.toFixed(1)}s`)}  ${fg(col, bar(secs, 120))}  ${dim(`in ${fmtK(u.in || 0)} · out ${fmtK(u.out || 0)} · ${ev.calls || 0} calls`)}`;
    }
    default: return `${head}${dim(clip(ev.text || ''))}`;
  }
}

// Follows the file from its end (plus the last few entries for context). Stops when <file>.stop appears or jam exits.
function view(file, { jamPid, backlog = 30 } = {}) {
  const stopF = file + '.stop', pidF = file + '.view';
  try { fs.unlinkSync(stopF); } catch {}
  fs.writeFileSync(pidF, String(process.pid));
  let colors = C; try { colors = { ...C, ...JSON.parse(fs.readFileSync(file + '.colors', 'utf8')) }; } catch {}
  process.stdout.write('\x1b]0;jam log\x07' + dim('jam log · /log in jam closes this pane\n'));
  let pos = 0, rest = '';
  try {
    const all = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    for (const l of all.slice(-backlog)) try { process.stdout.write(format(JSON.parse(l), process.stdout.columns || 80, colors) + '\n'); } catch {}
    pos = fs.statSync(file).size;
  } catch {}
  const quit = () => { try { if (fs.readFileSync(pidF, 'utf8') === String(process.pid)) fs.unlinkSync(pidF); } catch {} try { fs.unlinkSync(stopF); } catch {} process.exit(0); };
  setInterval(() => {
    if (fs.existsSync(stopF)) return quit();
    try { const n = new Date(); fs.utimesSync(pidF, n, n); } catch {}   // heartbeat: /log trusts a pane only while this is fresh
    if (jamPid) { try { process.kill(jamPid, 0); } catch { return quit(); } }
    let size; try { size = fs.statSync(file).size; } catch { return; }
    if (size < pos) pos = 0;
    if (size === pos) return;
    const fd = fs.openSync(file, 'r'), b = Buffer.alloc(size - pos);
    fs.readSync(fd, b, 0, b.length, pos); fs.closeSync(fd); pos = size;
    const lines = (rest + b.toString('utf8')).split('\n'); rest = lines.pop();
    for (const l of lines) if (l.trim()) try { process.stdout.write(format(JSON.parse(l), process.stdout.columns || 80, colors) + '\n'); } catch {}
  }, 120);
  process.on('SIGINT', quit);
  // The pane is read-only: when a click (or anything) focuses it, hand focus straight back to jam on its left, so
  // the cursor stays in jam's prompt. Focus reporting (CSI ?1004h) makes the terminal send ESC[I on focus-in.
  if (process.stdin.isTTY) {
    const { execFile } = require('child_process');
    let last = 0;
    const back = () => { if (Date.now() - last < 300) return; last = Date.now(); execFile('wt.exe', ['-w', '0', 'move-focus', 'left'], { windowsHide: true }, () => {}); };
    try { process.stdin.setRawMode(true); } catch {}
    process.stdout.write('[?1004h[?25l');                  // focus events on, no blinking cursor in the log
    process.stdin.on('data', d => { const k = d.toString(); if (k.includes('[I') || !k.startsWith('[')) back(); });
    process.stdin.resume();
    process.on('exit', () => { try { process.stdout.write('[?1004l[?25h'); } catch {} });
  }
}

// jam side: /log opens the pane, or closes it when one is open. Returns a short status text.
function toggle(dir, { colors } = {}) {
  const file = path.join(dir, FILE), pidF = file + '.view';
  let pid = 0; try { pid = +fs.readFileSync(pidF, 'utf8'); } catch {}
  // A pid file left by a crashed pane (its pid maybe reused by another process) has a stale heartbeat: ignore it.
  let fresh = false; try { fresh = Date.now() - fs.statSync(pidF).mtimeMs < 2000; } catch {}
  if (pid && fresh) { try { process.kill(pid, 0); fs.writeFileSync(file + '.stop', '1'); return 'log pane closing'; } catch {} }
  if (pid) try { fs.unlinkSync(pidF); } catch {}
  if (!fs.existsSync(file)) fs.writeFileSync(file, '');
  if (!process.env.WT_SESSION) return `no Windows Terminal here: follow ${file} instead`;
  const { spawn } = require('child_process');
  try { fs.writeFileSync(file + '.colors', JSON.stringify(colors || {})); } catch {}   // a wt pane does not inherit jam's env
  const p = spawn('wt.exe', ['-w', '0', 'split-pane', '-V', '--size', '0.4', '--title', 'jam log', '--suppressApplicationTitle',
    process.execPath, __filename, file, String(process.pid)], { windowsHide: true, detached: false, stdio: 'ignore' });
  p.on('error', () => {});
  p.unref();
  return 'log pane opening on the right · /log again closes it';
}

module.exports = { describe, writer, format, toggle, view, FILE };

if (require.main === module) view(process.argv[2], { jamPid: +process.argv[3] || 0 });
