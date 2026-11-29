// Terminal look & feel: truecolor accents, a calm equalizer per working AI, and the start picker.
// Calm by default: low, slow bars; motion only while something is actually happening. --plain turns it all off.
const readline = require('readline');

const out = process.stdout;
let plain = !out.isTTY || !!process.env.NO_COLOR;
const setPlain = v => { plain = plain || v; };

const rgb = ([r, g, b], s) => plain ? s : `\x1b[38;2;${r};${g};${b}m${s}\x1b[39m`;
const dim = s => plain ? s : `\x1b[2m${s}\x1b[22m`;
const bold = s => plain ? s : `\x1b[1m${s}\x1b[22m`;
const GREY = [128, 128, 128];
const SOFT = [200, 200, 200];

// Minimal markdown: **bold**, `code`, headings. Everything else is printed as-is.
const CODE = [150, 190, 220];
const inline = l => plain ? l.replace(/\*\*([^*]+)\*\*/g, '$1')
  : l.replace(/\*\*([^*]+)\*\*/g, (_, s) => bold(s)).replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, (_, p, s) => p + `\x1b[3m${s}\x1b[23m`)
    .replace(/`([^`]+)`/g, (_, s) => rgb(CODE, s));
const md = text => text.split('\n').map(inline).join('\n');

// Word-wrap one styled line to `width` visible columns; `first`/`rest` are the prefixes of the first and
// following lines (hanging indent for list items).
function wrap(line, width, first, rest) {
  const words = line.split(/(\s+)/).filter(w => w !== '');
  const outLines = []; let cur = first, len = visLen(first), empty = true;
  for (const w of words) {
    const wl = visLen(w);
    if (/^\s+$/.test(w)) { if (!empty) { cur += ' '; len += 1; } continue; }
    if (!empty && len + wl > width) { outLines.push(cur.replace(/\s+$/, '')); cur = rest; len = visLen(rest); }
    cur += w; len += wl; empty = false;
  }
  outLines.push(cur.replace(/\s+$/, ''));
  return outLines;
}

// Markdown-ish answer -> terminal lines: readable width, indented under the speaker, lists with hanging
// indent, code blocks kept verbatim, headings bold with air around them, blank lines collapsed.
function render(text, indent = '   ') {
  const width = Math.min((out.columns || 100) - 2, 104);
  const res = []; let inCode = false; let blank = true;
  const push = l => { if (l === '') { if (!blank) res.push(''); blank = true; } else { res.push(l); blank = false; } };
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    if (/^\s*```/.test(raw)) { inCode = !inCode; if (!inCode) push(''); else if (!blank) push(''); continue; }
    if (inCode) { res.push(indent + '  ' + rgb(CODE, raw)); blank = false; continue; }
    const l = raw.replace(/\s+$/, '');
    if (!l.trim()) { push(''); continue; }
    let m;
    if ((m = /^#{1,6}\s+(.*)/.exec(l))) { push(''); push(indent + bold(inline(m[1].replace(/\*\*/g, '')))); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { push(indent + dim('─'.repeat(Math.min(40, width - indent.length)))); continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) { if (!/^\s*\|[\s:|-]+\|\s*$/.test(l)) push(indent + inline(l.trim())); continue; }
    if ((m = /^(\s*)>\s?(.*)/.exec(l))) { wrap(dim(inline(m[2])), width, indent + dim('│ '), indent + dim('│ ')).forEach(push); continue; }
    if ((m = /^(\s*)([-*+]|\d+[.)])\s+(.*)/.exec(l))) {
      const depth = Math.min(3, Math.floor(m[1].replace(/\t/g, '  ').length / 2));
      const pad = indent + '  '.repeat(depth);
      const mark = /\d/.test(m[2]) ? m[2] : '•';
      const lead = pad + (plain ? mark : dim(mark)) + ' ';
      wrap(inline(m[3]), width, lead, pad + ' '.repeat(mark.length + 1)).forEach(push);
      continue;
    }
    wrap(inline(l.trim()), width, indent, indent).forEach(push);
  }
  while (res.length && res[res.length - 1] === '') res.pop();
  return res.join('\n');
}

// ---- status line with equalizers -----------------------------------------------------------
const BARS = '▁▂▃▄▅▆▇';
class Status {
  constructor() { this.slots = new Map(); this.timer = null; this.t = 0; this.shown = false; this.note = ''; }
  start(ai, meta) {
    this.slots.set(ai, { meta, state: 'work', t0: Date.now(), phase: Math.random() * 6 });
    if (!this.timer && out.isTTY && !plain) this.timer = setInterval(() => { this.t += 0.12; this.draw(); }, 120);
    this.draw();
  }
  set(ai, state) { const s = this.slots.get(ai); if (s) { s.state = state; s.t1 = Date.now(); } this.draw(); }
  clear() { if (this.shown && out.isTTY) out.write('\r\x1b[2K'); this.shown = false; }
  stop() { if (Status.current === this) Status.current = null; clearInterval(this.timer); this.timer = null; this.clear(); this.slots.clear(); this.note = ''; this.hint = ''; }
  eq(s) {
    if (s.state !== 'work') return s.state === 'held' ? '▁▃▁▃▁' : '▁▁▁▁▁';
    let bars = '';
    for (let i = 0; i < 5; i++) {
      const v = 0.38 + 0.26 * Math.sin(this.t * 1.1 + i * 0.9 + s.phase) + 0.12 * Math.sin(this.t * 1.9 + i * 1.7);
      bars += BARS[Math.max(0, Math.min(5, Math.round(v * 6)))];
    }
    return bars;
  }
  draw() {
    if (!out.isTTY || plain || !this.slots.size) return;
    const parts = [];
    for (const [ai, s] of this.slots) {
      const secs = Math.round(((s.t1 || Date.now()) - s.t0) / 1000);
      const word = s.state === 'work' ? `${secs}s` : s.state === 'held' ? 'ready' : s.state;
      parts.push(`${rgb(s.meta.color, s.meta.label)} ${rgb(s.state === 'work' ? s.meta.color : GREY, this.eq(s))} ${dim(word)}`);
    }
    Status.current = this;
    const cols = (out.columns || 80) - 1;
    let line = '  ' + parts.join('   ') + (this.note ? '   ' + dim(this.note) : '');
    const q = queued.length ? dim(`   ${queued.length} queued`) : '';
    if (typeahead) {                                               // live typing, cursor right after it
      const room = Math.max(8, cols - visLen(line) - visLen(q) - 5);
      const t = typeahead.length > room ? '…' + typeahead.slice(-(room - 1)) : typeahead;
      line += q + '   ' + rgb(SOFT, '› ' + t);
    } else line += q + dim('   ' + (this.hint || 'esc stops · type to queue a message'));
    if (visLen(line) > cols) line = line.replace(/\x1b\[[0-9;]*m/g, '').slice(0, cols);   // never wrap: \r only clears one row
    out.write('\r\x1b[2K' + line);
    this.shown = true;
  }
  // Print a line above the status line without tearing it.
  log(line) { this.clear(); out.write(line + '\n'); this.draw(); }
}

// ---- picker -------------------------------------------------------------------------------
const clip = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
// items: [{key, meta, usage:{go,line}, checked}] -> resolves {action:'start'|'resume'|'quit', keys}
function picker(items, { canResume }) {
  return new Promise(resolve => {
    let cur = 0;
    const stdin = process.stdin;
    readline.emitKeypressEvents(stdin);
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();
    let lines = 0;
    const render = () => {
      if (lines) out.write(`\x1b[${lines}A\x1b[0J`);
      const rows = [`  ${bold('jam')} ${dim('· who\'s in?')}`, ''];
      items.forEach((it, i) => {
        const box = it.checked ? rgb(it.meta.color, '[x]') : dim('[ ]');
        const name = it.usage.go ? rgb(it.meta.color, it.meta.label.padEnd(8)) : dim(it.meta.label.padEnd(8));
        const note = it.meta.experimental ? dim('experimental · ') : '';
        const use = it.usage.go ? dim(clip(it.usage.line, 48)) : rgb([200, 120, 90], 'no usage · ' + clip(it.usage.line, 38));
        const model = it.model ? rgb(it.usage.go ? SOFT : GREY, it.model.padEnd(22)) + ' ' : '';
        rows.push(`${i === cur ? rgb(SOFT, '›') : ' '} ${box} ${name} ${model}${note}${use}`);
      });
      rows.push('', dim(`  space toggle · enter start${canResume ? ' · r resume last jam' : ''} · q quit`));
      out.write(rows.join('\n') + '\n');
      // Count real screen lines: rows wider than the terminal wrap, and redraw must climb over all of them.
      const cols = out.columns || 80;
      lines = rows.reduce((n, r) => n + Math.max(1, Math.ceil(visLen(r) / cols)), 0);
    };
    const done = v => { stdin.removeListener('keypress', onKey); if (stdin.isTTY) stdin.setRawMode(false); stdin.pause(); resolve(v); };
    const onKey = (s, k = {}) => {
      if (k.ctrl && k.name === 'c' || k.name === 'q' || k.name === 'escape') return done({ action: 'quit' });
      if (k.name === 'up') cur = (cur + items.length - 1) % items.length;
      if (k.name === 'down') cur = (cur + 1) % items.length;
      if (k.name === 'space') items[cur].checked = !items[cur].checked;
      if (k.name === 'r' && canResume) return done({ action: 'resume' });
      if (k.name === 'return') {
        const keys = items.filter(i => i.checked).map(i => i.key);
        if (keys.length) return done({ action: 'start', keys });
      }
      render();
    };
    stdin.on('keypress', onKey);
    render();
  });
}

// Read one line with history; closed again after each line so jam can own raw input while AIs work.
function ask(promptStr, history) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: out, terminal: !!out.isTTY, history: history.slice(), historySize: 200 });
    let answered = false;
    rl.on('SIGINT', () => { answered = true; rl.close(); resolve(null); });
    rl.on('close', () => { if (!answered) resolve(null); });
    rl.question(promptStr, a => { answered = true; rl.close(); if (a.trim()) history.unshift(a); resolve(a); });
  });
}

// ---- the input bar ---------------------------------------------------------------------------
// A wide shaded bar (Codex-like) with a coloured edge in the colour of whoever receives the message and a live
// label above the text ("→ claude · Opus 5.5"). Own tiny line editor: wraps, multi-line paste, history, arrows.
const BAND = [36, 37, 42];
const bgc = ([r, g, b]) => plain ? '' : `\x1b[48;2;${r};${g};${b}m`;
const visLen = s => s.replace(/\x1b\[[0-9;]*m/g, '').length;
// ESC+Enter is one key: Windows Terminal sends it for Shift+Enter (the Claude Code key binding).
const SEQ = /^\x1b(\[[0-9;]*[A-Za-z~]|O[A-Za-z]|[\r\n])/;

function input({ labelFor, history }) {
  const stdin = process.stdin;
  if (!stdin.isTTY || !out.isTTY) return ask(labelFor('').plain + ' › ', history); // pipes/scripts only
  return new Promise(resolve => {
    let buf = '', pos = 0, hi = -1, draft = '', curRow = 0, rows = 0, done = false, goal = -1;
    const W = () => Math.max(24, out.columns || 80);
    out.write('\n');

    function layout() {
      const width = W() - 5, lines = [];
      let idx = 0;
      for (const part of buf.split('\n')) {
        if (!part.length) lines.push({ start: idx, text: '' });
        for (let i = 0; i < part.length; i += width) lines.push({ start: idx + i, text: part.slice(i, i + width) });
        idx += part.length + 1;
      }
      let cRow = 0, cCol = 0;
      lines.forEach((l, i) => { if (l.start <= pos && pos <= l.start + l.text.length) { cRow = i; cCol = pos - l.start; } });
      return { lines, cRow, cCol };
    }
    function draw() {
      const { lines, cRow, cCol } = layout();
      const lab = labelFor(buf), w = W();
      const edge = i => rgb(lab.colors[i % lab.colors.length] || GREY, '▌');
      const row = (i, s) => bgc(BAND) + ' ' + edge(i) + ' ' + s + ' '.repeat(Math.max(0, w - 4 - visLen(s))) + (plain ? '' : '\x1b[0m');
      const fits = lab.right && visLen(lab.text) + visLen(lab.right) + 8 <= w;
      const top = fits ? dim(lab.text) + ' '.repeat(w - 5 - visLen(lab.text) - visLen(lab.right)) + lab.right : dim(lab.text);
      const out_ = [row(0, top),...lines.map((l, i) => row(i + 1, l.text)), row(lines.length + 1, '')];
      if (curRow) out.write(`\x1b[${curRow}A`);
      out.write('\r\x1b[0J' + out_.join('\n'));
      rows = out_.length;
      const target = 1 + cRow, up = rows - 1 - target;
      if (up > 0) out.write(`\x1b[${up}A`);
      out.write('\r\x1b[' + (3 + cCol) + 'C');
      curRow = target;
    }
    function finish(val) {
      if (done) return;
      done = true;
      draw();
      const down = rows - 1 - curRow;
      if (down > 0) out.write(`\x1b[${down}B`);
      out.write('\x1b[?2004l\r\n');
      clearTimeout(pasteTimer);
      stdin.removeListener('data', onData); out.removeListener('resize', draw);
      stdin.setRawMode(false); stdin.pause();
      if (val && val.trim()) history.unshift(val);
      resolve(val);
    }
    const insert = s => { if (done) return; buf = buf.slice(0, pos) + s + buf.slice(pos); pos += s.length; };
    function key(k) {
      if (k !== '\x1b[A' && k !== '\x1b[B') goal = -1;            // remembered column for up/down
      if (k === '\x03') return finish(null);                      // ctrl+c
      if (k === '\x04') { if (!buf) return finish(null); return; } // ctrl+d on empty
      // New line instead of sending: Shift+Enter (ESC+Enter), Ctrl+Enter (LF), or a backslash before Enter.
      if (k === '\x1b\r' || k === '\x1b\n' || k === '\n') return insert('\n');
      if (k === '\r' && pos > 0 && buf[pos - 1] === '\\') { buf = buf.slice(0, pos - 1) + buf.slice(pos); pos--; return insert('\n'); }
      if (k === '\r') return finish(buf);
      if (k === '\x7f' || k === '\b') { if (pos) { buf = buf.slice(0, pos - 1) + buf.slice(pos); pos--; } return; }
      if (k === '\x1b[3~') { buf = buf.slice(0, pos) + buf.slice(pos + 1); return; }
      if (k === '\x1b[D') { pos = Math.max(0, pos - 1); return; }
      if (k === '\x1b[C') { pos = Math.min(buf.length, pos + 1); return; }
      if (k === '\x1b[H' || k === '\x1b[1~' || k === '\x1bOH' || k === '\x01') { pos = buf.lastIndexOf('\n', pos - 1) + 1; return; } // line start
      if (k === '\x1b[1;5H') { pos = 0; return; }                  // ctrl+home: text start
      if (k === '\x1b[1;5F') { pos = buf.length; return; }         // ctrl+end: text end
      if (k === '\x1b[F' || k === '\x1b[4~' || k === '\x1bOF' || k === '\x05') { const le = buf.indexOf('\n', pos); pos = le < 0 ? buf.length : le; return; } // line end
      if (k === '\x15') { buf = ''; pos = 0; return; }             // ctrl+u
      if (k === '\x17') { const m = /\S*\s*$/.exec(buf.slice(0, pos)); buf = buf.slice(0, pos - m[0].length) + buf.slice(pos); pos -= m[0].length; return; }
      if (k === '\x1b') { buf = ''; pos = 0; return; }             // esc clears
      // Word jumps: ctrl+left / ctrl+right (also alt+b / alt+f).
      if (k === '\x1b[1;5D' || k === '\x1bb') { const m = /\S*\s*$/.exec(buf.slice(0, pos)); pos -= m[0].length || (pos ? 1 : 0); goal = -1; return; }
      if (k === '\x1b[1;5C' || k === '\x1bf') { const m = /^\s*\S*/.exec(buf.slice(pos)); pos += m[0].length || (pos < buf.length ? 1 : 0); goal = -1; return; }
      // Up/down move between the lines of what you typed (like Claude Code); only from the first line (up)
      // or the last line (down) do they browse history.
      if (k === '\x1b[A' || k === '\x1b[B') {
        const { lines, cRow, cCol } = layout();
        const to = k === '\x1b[A' ? cRow - 1 : cRow + 1;
        if (to >= 0 && to < lines.length) {
          if (goal < 0) goal = cCol;
          pos = lines[to].start + Math.min(goal, lines[to].text.length);
          return;
        }
        goal = -1;
        if (!history.length) return;
        if (k === '\x1b[B' && hi === -1) { pos = buf.length; return; }
        if (hi === -1) draft = buf;
        hi = k === '\x1b[A' ? Math.min(history.length - 1, hi + 1) : hi - 1;
        if (hi < -1) hi = -1;
        buf = hi === -1 ? draft : history[hi]; pos = buf.length; return;
      }
      if (k.startsWith('\x1b')) return;                            // other sequences: ignore
      if (k === '\t') return insert('  ');
      if (k >= ' ') insert(k);
    }
    const clean = t => t.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').replace(/[\x00-\x09\x0b-\x1f]/g, '');
    let pasting = false, pasteBuf = '', pasteTimer = null;
    // A paste whose end marker never arrives must not swallow everything typed afterwards.
    const flushPaste = () => { if (!pasting) return; pasting = false; insert(clean(pasteBuf).replace(/\n$/, '')); pasteBuf = ''; if (!done) draw(); };
    function onData(chunk) {
      let s = String(chunk);
      debugInput(s);
      clearTimeout(pasteTimer);
      // Without bracketed paste: a chunk with a line break in the MIDDLE is a paste. A chunk that only ends in
      // Enter ("abc\r", fast typing) is typed text plus Enter and must submit.
      if (!pasting && s.length > 1 && !s.includes('\x1b') && /[\r\n][^\r\n]/.test(s)) {
        insert(clean(s).replace(/\n$/, ''));
        return draw();
      }
      while (s.length) {
        if (pasting) {                                             // bracketed paste: \x1b[200~ ... \x1b[201~
          const end = s.indexOf('\x1b[201~');
          if (end < 0) { pasteBuf += s; pasteTimer = setTimeout(flushPaste, 400); return; }
          pasteBuf += s.slice(0, end); s = s.slice(end + 6);
          pasting = false; insert(clean(pasteBuf).replace(/\n$/, '')); pasteBuf = '';
          continue;
        }
        const m = SEQ.exec(s);
        const k = m ? m[0] : s.startsWith('\r\n') ? '\r\n' : s[0];
        s = s.slice(k.length);
        if (k === '\x1b[200~') { pasting = true; if (!s.length) pasteTimer = setTimeout(flushPaste, 400); continue; }
        key(k === '\r\n' ? '\r' : k);
        if (done) return;
      }
      if (!done) draw();
    }
    if (typeahead) { insert(typeahead); typeahead = ''; }        // what was typed while the AIs worked
    // Re-apply raw mode even if Node thinks it is already on: a process that shared the console may have
    // switched it back to line mode (keys then pile up invisibly until Enter).
    stdin.setRawMode(false); stdin.setRawMode(true); stdin.setEncoding('utf8'); stdin.resume();
    out.write('\x1b[?25h\x1b[?2004h');                             // cursor visible; ask the terminal to mark pastes
    stdin.on('data', onData); out.on('resize', draw);
    draw();
  });
}

// Raw input log for hunting prompt bugs: jam --debug-input -> ~/.jam/input-debug.log
function debugInput(s) {
  if (!process.env.JAM_DEBUG_INPUT) return;
  try { require('fs').appendFileSync(require('path').join(require('os').homedir(), '.jam', 'input-debug.log'), new Date().toISOString() + ' ' + JSON.stringify(s) + '\n'); } catch {}
}

// While AIs work: Esc or Ctrl+C cancels; other typing is kept and lands in the next input bar.
// What you type shows live on the status line; Enter queues it as the next message (like Claude Code).
let typeahead = '';
const queued = [];
const takeQueued = () => queued.shift();
function onCancelKey(fn, onOther) {
  const stdin = process.stdin;
  if (!stdin.isTTY) return () => {};
  readline.emitKeypressEvents(stdin);
  stdin.setRawMode(false); stdin.setRawMode(true); stdin.resume();
  const h = (s, k = {}) => {
    debugInput(s || k.sequence || '');
    if (k.name === 'escape' || (k.ctrl && k.name === 'c')) return fn();
    if (!typeahead && onOther && onOther(k.name || s)) return;   // single-key shortcuts only on an empty line
    if (k.name === 'return' || k.name === 'enter') { if (typeahead.trim()) { queued.push(typeahead); typeahead = ''; } }
    else if (k.name === 'backspace') typeahead = typeahead.slice(0, -1);
    else if (s && s.length >= 1 && !/[\x00-\x1f\x7f]/.test(s) && !k.ctrl && !k.meta) typeahead += s;
    if (Status.current) Status.current.draw();
  };
  stdin.on('keypress', h);
  return () => { stdin.removeListener('keypress', h); stdin.setRawMode(false); stdin.pause(); };
}

module.exports = { rgb, dim, bold, md, render, GREY, Status, picker, ask, input, onCancelKey, takeQueued, setPlain, isPlain: () => plain };
