// Terminal look & feel: truecolor accents, a calm equalizer per working AI, and the start picker.
// Calm by default: low, slow bars; motion only while something is actually happening. --plain turns it all off.
const readline = require('readline');

const out = process.stdout;
let plain = !out.isTTY || !!process.env.NO_COLOR;
const setPlain = v => { plain = plain || v; };

const rgb = ([r, g, b], s) => plain ? s : `\x1b[38;2;${r};${g};${b}m${s}\x1b[39m`;
const dim = s => plain ? s : `\x1b[2m${s}\x1b[22m`;
// jam's own status lines: dim, but AI names in their colour and status words in one colour each, so the eye finds
// who and what at a glance (2026-12-01, the user: colour-coded things are easier to scan). names: ai -> [r,g,b].
const TINTS = [
  [[120, 200, 120], ['picks up its task now', 'picks up', 'finished', 'done', 'released', 'rated']],
  [[230, 180, 80], ['stays held', 'stay held', 'waits for', 'waits', 'waiting', 'held', 'still working', 'start as soon as', 'starts as soon as']],
  [[230, 110, 90], ['stopped without finishing', 'out of usage', 'ran out of usage', 'failed', 'stopped', 'timed out']],
  [[120, 170, 230], ['lead:', 'lead', 'looks up', 'rating']],
];
const esc = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function tint(s, names = {}) {
  if (plain) return s;
  const map = new Map();
  for (const [ai, c] of Object.entries(names)) if (Array.isArray(c)) map.set(ai.toLowerCase(), { c, bold: true });
  for (const [c, words] of TINTS) for (const w of words) if (!map.has(w)) map.set(w, { c });
  const keys = [...map.keys()].sort((a, b) => b.length - a.length).map(esc);
  if (!keys.length) return dim(s);
  const re = new RegExp(`(?<![\\w/@-])(${keys.join('|')})(?![\\w-])`, 'gi');
  const out = String(s).replace(re, m => {
    const { c, bold } = map.get(m.toLowerCase());
    return `\x1b[22m${bold ? '\x1b[1m' : ''}\x1b[38;2;${c[0]};${c[1]};${c[2]}m${m}\x1b[39m\x1b[22m\x1b[2m`;
  });
  return `\x1b[2m${out}\x1b[22m`;
}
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
  // Markdown tables: collected row by row, then drawn as aligned columns (header bold, a rule under it).
  // Too wide for the terminal: each row becomes one "a · b · c" line instead.
  let tbl = [];
  const flushTable = () => {
    if (!tbl.length) return;
    const rows = tbl.filter(r => !/^\s*\|[\s:|-]+\|\s*$/.test(r)).map(r => r.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => inline(c.trim().replace(/\\\|/g, '|'))));   // \| is a literal pipe inside a cell
    const hasHead = tbl.length > 1 && /^\s*\|[\s:|-]+\|\s*$/.test(tbl[1]);
    tbl = [];
    const n = Math.max(...rows.map(r => r.length));
    const w = Array.from({ length: n }, (_, i) => Math.max(...rows.map(r => visLen(r[i] || ''))));
    const total = indent.length + w.reduce((a, b) => a + b, 0) + 3 * (n - 1);
    if (total > width) { rows.forEach((r, i) => wrap((hasHead && i === 0 ? bold(r.join(' · ')) : r.join(dim(' · '))), width, indent, indent + '  ').forEach(push)); return; }
    rows.forEach((r, i) => {
      const cells = r.map((c, j) => (hasHead && i === 0 ? bold(c) : c) + ' '.repeat(Math.max(0, w[j] - visLen(c))));
      push((indent + cells.join(dim(' │ '))).replace(/\s+$/, ''));
      if (hasHead && i === 0) push(indent + dim(w.map(x => '─'.repeat(x)).join('─┼─')));
    });
  };
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    if (!inCode && /^\s*\|.*\|\s*$/.test(raw)) { tbl.push(raw); continue; }
    flushTable();
    if (/^\s*```/.test(raw)) { inCode = !inCode; if (!inCode) push(''); else if (!blank) push(''); continue; }
    if (inCode) { res.push(indent + '  ' + rgb(CODE, raw)); blank = false; continue; }
    const l = raw.replace(/\s+$/, '');
    if (!l.trim()) { push(''); continue; }
    let m;
    if ((m = /^#{1,6}\s+(.*)/.exec(l))) { push(''); push(indent + bold(inline(m[1].replace(/\*\*/g, '')))); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { push(indent + dim('─'.repeat(Math.min(40, width - indent.length)))); continue; }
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
  flushTable();
  while (res.length && res[res.length - 1] === '') res.pop();
  return res.join('\n');
}

// ---- status line with equalizers -----------------------------------------------------------
const BARS = '▁▂▃▄▅▆▇';
class Status {
  constructor() { this.slots = new Map(); this.timer = null; this.t = 0; this.shown = false; this.note = ''; this.vibe = false; this.audio = null; this.lastKick = 0; this.lastSnare = 0; this.kickEnvelope = 0; this.glow = 'off'; this.preset = 0; this.eco = false; this.clock0 = Date.now(); }
  setGlow(enabled) { this.glow = enabled ? 'soft' : 'off'; mouse(!!enabled); if (!enabled) exitView(); this.setVibeEnabled(this.vibe); }
  // The real lag was OSC 11 (full-window repaint per update, now removed); the data row alone is cheap.
  // eco (/vibe eco): the shader animates from the clock cells, so the row is what makes the terminal redraw: 60 Hz
  tickMs() { return this.vibe ? (this.glow !== 'off' ? (this.eco || [2, 3, 11, 21, 22, 23].includes(this.preset) ? 16 : 33) : 50) : 120; }   // ripple: 60 Hz ring ages   // glow: ~30 Hz data row, interpolated
  setVibeEnabled(enabled) {
    this.vibe = !!enabled;
    if (!this.vibe) { this.audio = null; this.lastKick = 0; this.lastSnare = 0; }
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if ((this.slots.size || this.vibe) && out.isTTY && !plain) this.timer = setInterval(() => { this.t += this.tickMs() / 1000; this.draw(); }, this.tickMs());
    if (this.vibe && !this.slots.size) Status.current = this;
    else if (!this.vibe && !this.slots.size && Status.current === this) Status.current = null;
    if (!this.vibe && !this.slots.size) {
      this.clear();
      if (active) active.draw();
      return;
    }
    this.draw();
  }
  // Audio helpers call this with normalized band levels (0..1) and optional beat flags.
  // Rendering stays on the existing status timer, so input and conversation rows never move.
  setAudio(frame) {
    if (!this.vibe || !frame) return;
    const level = key => Math.max(0, Math.min(1, Number(frame[key]) || 0));
    this.audio = { bass: level('bass'), mid: level('mid'), high: level('high') };
    this.prevBands = this.audio && this.curBands || null; this.curBands = null;
    const nowA = Date.now(); this.frameDt = Math.max(8, Math.min(80, nowA - (this.bandsAt || nowA - 21))); this.bandsAt = nowA;
    this.audio.bands = Array.isArray(frame.bands) ? frame.bands.slice(0, 64).map(v => Math.max(0, Math.min(1, Number(v) || 0))) : null;
    this.curBands = this.audio.bands;
    this.audio.peaks = Array.isArray(frame.peaks) ? frame.peaks.slice(0, 64).map(v => Math.max(0, Math.min(1, Number(v) || 0))) : [];
    const now = Date.now();
    this.kickEnvelope = frame.kick ? 1 : this.kickEnvelope * 0.85;
    if (frame.kick) { this.prevKickAt = this.lastKick; this.lastKick = now; this.kickTimes = [now, ...(this.kickTimes || [])].slice(0, 4); this.kicks = ((this.kicks || 0) + 1) % 256; }
    if (frame.snare) this.lastSnare = now;
    if (frame.hat) this.lastHat = now;
    this.tone = Number(frame.tone) || 0;
  }
  start(ai, meta) {
    this.slots.set(ai, { meta, state: 'work', t0: Date.now(), phase: Math.random() * 6 });
    if (!this.timer && out.isTTY && !plain) this.timer = setInterval(() => { this.t += this.tickMs() / 1000; this.draw(); }, this.tickMs());
    this.draw();
  }
  set(ai, state) { const s = this.slots.get(ai); if (s) { s.state = state; s.t1 = Date.now(); } if (active) active.draw(); else this.draw(); }
  // What a working AI is doing right now: one live line per AI in the footer, replaced as it goes (never in the
  // conversation, where parallel AIs' steps used to interleave). False when there is no footer to show it in.
  // Each working AI gets its own block that builds up while it works: its status lines (▸, one per row, the
  // latest few) and below them the step running right now. The finished answer later prints these same ▸ lines.
  activity(ai, step) { return this.live(ai, s => { s.step = step; }); }
  say(ai, text) { return this.live(ai, s => { (s.says ||= []).push(text); }); }
  counts(ai, text) { const s = this.slots.get(ai); if (s) s.counts = text; }   // drawn with the next live change
  live(ai, change) {
    const s = this.slots.get(ai);
    if (!s || !active || plain || !out.isTTY) return false;
    change(s);
    active.draw();
    return true;
  }
  activityRows(width) {
    const rows = [], working = [...this.slots.values()].filter(s => s.state === 'work' && (s.step || s.says?.length));
    const keep = working.length > 1 ? 3 : 5;                      // two AIs at once: fewer lines each
    for (const s of working) {
      const c = s.meta.color, says = s.says || [];
      rows.push(fit(`   ${rgb(c, '●')} ${rgb(c, String(s.meta.label))}${s.counts ? '  ' + dim(s.counts) : ''}`, width));
      if (says.length > keep) rows.push(dim(`     … ${says.length - keep} earlier`));
      for (const t of says.slice(-keep)) rows.push(fit(`     ${rgb(c, '▸')} ${t}`, width));
      if (s.step) rows.push(fit(`     ${dim('· ' + s.step)}`, width));
    }
    return rows;
  }
  clear() { if (this.shown && out.isTTY) out.write('\r\x1b[2K'); this.shown = false; }
  stop() {
    clearInterval(this.timer); this.timer = null; this.slots.clear(); this.note = ''; this.hint = '';
    if (this.vibe) {
      Status.current = this;
      if (out.isTTY && !plain) this.timer = setInterval(() => { this.t += this.tickMs() / 1000; this.draw(); }, this.tickMs());
      this.draw();
    } else {
      if (Status.current === this) Status.current = null;
      this.clear();
    }
  }
  eq(s) {
    if (s.state !== 'work') return s.state === 'held' ? '▁▃▁▃▁' : '▁▁▁▁▁';
    if (this.vibe && this.audio) {
      const n = v => BARS[Math.max(0, Math.min(6, Math.round(v * 6)))];
      return n(this.audio.bass) + n(this.audio.bass) + n(this.audio.mid) + n(this.audio.mid) + n(this.audio.high);
    }
    let bars = '';
    for (let i = 0; i < 5; i++) {
      const v = 0.38 + 0.26 * Math.sin(this.t * 1.1 + i * 0.9 + s.phase) + 0.12 * Math.sin(this.t * 1.9 + i * 1.7);
      bars += BARS[Math.max(0, Math.min(5, Math.round(v * 6)))];
    }
    return bars;
  }
  // The equalizer row; the footer editor draws it above the input band.
  row() {
    if (!this.slots.size && !this.vibe) return '';
    const cols = (out.columns || 80) - 1;
    const age = Date.now();
    const kick = this.vibe && age - this.lastKick < 150;
    const snare = this.vibe && age - this.lastSnare < 150;
    const spectrumColor = kick ? [232, 245, 255] : snare ? [90, 205, 190] : [120, 185, 190];
    const entries = [...this.slots.entries()];

    // Keep the spectrum anchored at column 4. On narrow terminals, shorten the per-agent
    // equalizers first, then sample fewer spectrum bars; the 16-band signal stays intact.
    let agentBars = 5, bandCount = 0;
    const fieldWidth = n => n ? 14 + n : 14; // 8-char name (opencode) + bars + fixed 4-char state/time
    const totalWidth = (bands, bars, count) => 3 + count * fieldWidth(bars) + Math.max(0, count - 1);
    while (totalWidth(bandCount, agentBars, entries.length) > cols && agentBars > 0) agentBars = agentBars === 5 ? 3 : 0;
    while (totalWidth(bandCount, agentBars, entries.length) > cols && bandCount > 0) bandCount--;
    let shown = entries.length;
    while (totalWidth(bandCount, agentBars, shown) > cols && shown > 0) shown--;

    const spectrum = [];
    if (bandCount) {
      const source = this.audio?.bands?.length ? this.audio.bands : null;
      for (let i = 0; i < bandCount; i++) {
        const at = bandCount === 1 ? 0 : Math.round(i * 31 / (bandCount - 1));
        const v = source ? source[at] || 0 : 0;
        spectrum.push(BARS[Math.max(0, Math.min(6, Math.round(v * 6)))]);
      }
    }
    const parts = ['  '];
    for (const [ai, s] of entries.slice(0, shown)) {
      const secs = Math.round(((s.t1 || age) - s.t0) / 1000);
      const state = s.state === 'work' ? (secs > 999 ? '999+' : `${secs}s`)
        : s.state === 'held' ? 'hold' : s.state === 'done' ? 'done' : s.state === 'stopped' ? 'stop' : 'fail';
      const name = String(s.meta.label).slice(0, 8).padEnd(6);
      const bars = this.eq(s).slice(0, agentBars);
      const word = state.padStart(4).slice(-4);
      const base = s.meta.color;
      const accent = kick ? base.map(c => Math.min(255, Math.round(c + (255 - c) * 0.72)))
        : snare ? base.map((c, i) => Math.round(c * 0.55 + [90, 205, 190][i] * 0.45)) : base;
      const eqColor = s.state === 'work' ? accent : GREY;
      const cell = `${rgb(accent, name)}${agentBars ? ' ' + rgb(eqColor, bars.padEnd(agentBars)) : ''} ${dim(word)}`;
      parts.push(cell);
    }
    return parts.join(' ');
  }
  // One shader data row (R=level, G=3, B=kick marker); otherwise a quiet terminal meter.
  // eq (preset 21) shows the bands like a real LED meter: softened with their neighbours, a quick but smooth rise
  // (~60 ms) and a slow, steady fall (~0.8 per second), so bars glide instead of twitching. Other looks get raw bands.
  ballistics(bands) {
    if (![21, 22, 23].includes(this.preset)) { this.meter = null; return bands; }
    const now = Date.now(), dt = Math.min(100, now - (this.meterAt || now)); this.meterAt = now;
    const rise = 1 - Math.exp(-dt / 60), fall = 0.8 * dt / 1000;
    const n = bands.length, sm = bands.map((v, i) => 0.25 * (bands[i - 1] ?? v) + 0.5 * v + 0.25 * (bands[i + 1] ?? v));
    if (!this.meter || this.meter.length !== n) this.meter = sm.slice();
    return (this.meter = this.meter.map((m, i) => sm[i] > m ? m + (sm[i] - m) * rise : Math.max(sm[i], m - fall)));
  }
  spectrumRows(width) {
    if (!this.vibe) return [];
    const cols = Math.max(1, width), source = this.audio?.bands || [];
    const sample = (values, x) => {
      if (!values.length) return 0;
      const at = x * (values.length - 1), lo = Math.floor(at), hi = Math.min(values.length - 1, lo + 1);
      return (values[lo] || 0) * (1 - (at - lo)) + (values[hi] || 0) * (at - lo);
    };
    let row = '';
    // While the glow is on, always the data row: a gap in the audio (silence, a device restart) drew the text bars
    // instead for those frames, the shader lost the row and bounce tore the letters (2026-12-04). No audio = zeros.
    if (this.glow !== 'off') {
      if (!source.length) return this.dataRow(cols, this.ballistics(new Array(16).fill(0)), sample);
      // Between two audio frames (~21 ms apart) slide from the previous bands to the current ones, so the 60 Hz
      // footer ticks carry new values every time instead of repeating the same frame (costs one frame of latency).
      const prev = this.prevBands, cur = this.curBands;
      if (prev && cur && prev.length === cur.length) {
        const k = Math.max(0, Math.min(1, (Date.now() - this.bandsAt) / (this.frameDt || 21)));
        return this.dataRow(cols, this.ballistics(cur.map((v, i) => prev[i] + (v - prev[i]) * k)), sample);
      }
      return this.dataRow(cols, this.ballistics(source), sample);
    }
    // '♫ ' takes 2 cells: the bars get 2 fewer, or the row wraps and every redraw drifts one line down (the gap bug).
    const bars = Math.max(1, cols - 2);
    for (let i = 0; i < bars; i++) {
      const x = bars < 2 ? 0 : i / (bars - 1);
      const value = sample(source, x);
      const shade = BARS[Math.max(0, Math.min(6, Math.round(value * 6)))];
      row += rgb([100, 145, 155], shade);
    }
    return [dim('♫ ') + row];
  }
  // The shader data row (see shader/jam-glow.hlsl): R = level, G = 3 + 16 * preset, B = 240 + kick envelope (0..11).
  dataRow(cols, bands, sample) {
    const blue = 240 + Math.round(this.kickEnvelope * 11), green = 3 + 16 * ((this.preset || 0) & 15);
    // First cells: kick counter (B 253), the age of the last two kicks in 8 ms units (B 254) for ripple, then the
    // full preset number (B 252; G only has room for 0..15).
    const age = t => Math.min(255, t ? Math.round((Date.now() - t) / 8) : 255);
    let row = `\x1b[48;2;${this.kicks || 0};${green};253m \x1b[48;2;${age(this.lastKick)};${green};254m \x1b[48;2;${age(this.prevKickAt)};${green};254m \x1b[48;2;${this.preset || 0};${green};252m `;
    // then the ages of the 3rd and 4th last kicks (B 254): ripple's older rings fade out instead of vanishing
    const kt = this.kickTimes || [];
    row += `\x1b[48;2;${age(kt[2])};${green};254m \x1b[48;2;${age(kt[3])};${green};254m `;
    // then the other parts of the music (B 255): snare age, hi-hat age (8 ms units), bass tone level 0..255
    row += `\x1b[48;2;${age(this.lastSnare)};${green};255m \x1b[48;2;${age(this.lastHat)};${green};255m \x1b[48;2;${Math.round(Math.max(0, Math.min(1, this.tone || 0)) * 255)};${green};255m `;
    // then jam's clock (B 239): 4 ms steps since jam started, 24 bits low byte first; /vibe eco animates from it
    const c = Math.floor((Date.now() - this.clock0) / 4) & 0xFFFFFF;
    row += `\x1b[48;2;${c & 255};${green};239m \x1b[48;2;${(c >> 8) & 255};${green};239m \x1b[48;2;${c >> 16};${green};239m `;
    for (let i = 12; i < cols; i++) {
      const x = cols < 2 ? 0 : i / (cols - 1);
      row += `\x1b[48;2;${Math.round(sample(bands, x) * 255)};${green};${blue}m `;
    }
    return [row + '\x1b[49m'];
  }
  draw() {
    if (!out.isTTY || plain || (!this.slots.size && !this.vibe)) return;
    Status.current = this;
    if (view) return drawViewData();
    if (active) return active.updateStatus();
    out.write('\r\x1b[2K' + this.row() + dim('   esc stops'));       // no footer (e.g. tests): one plain line
    this.shown = true;
  }
  // Print output above the footer (or above the plain status line) without tearing it.
  log(line) {
    if (active) return active.printAbove(line);
    record(line);
    if (view) { view.pending.push(line); return renderView(); }
    this.clear(); out.write(line + '\n'); this.draw();
  }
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
        const use = it.usage.go ? dim(clip(it.usage.line, 48)) : (it.usage.missing ? dim(it.usage.line) : rgb([200, 120, 90], 'no usage · ' + clip(it.usage.line, 38)));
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

// ---- the footer: status row + input band, anchored under the output (like Claude Code) ---------
// One editor component for both states. Idle: Enter sends (input() resolves). Working: the same band stays
// under the equalizers, Enter queues the message, esc stops the AIs. Output is printed ABOVE the footer.
// A wide shaded band with a coloured edge in the colour of whoever receives the message and a live label
// ("→ claude · Opus 5.5"). Own line editor: wraps, multi-line paste, history, arrows, word jumps.
const BAND = [36, 37, 42];
const bgc = ([r, g, b]) => plain ? '' : `\x1b[48;2;${r};${g};${b}m`;
const visLen = s => s.replace(/\x1b\[[0-9;]*m/g, '').length;
// ESC+Enter is one key: Windows Terminal sends it for Shift+Enter (the Claude Code key binding).
const SEQ = /^\x1b(\[<?[0-9;]*[A-Za-z~]|O[A-Za-z]|[\r\n])/;
const NL_SHIFT = new Set(['\x1b\r', '\x1b\n', '\x1b[13;2u', '\x1b[27;2;13~']);
// Which new-line key the hint shows: what jam learned from use, else what the terminal is set up for (jam.cjs).
let nlKey = 'ctrl+enter', nlLearned = null;
function setNewlineKey(key, onLearn) { if (key) nlKey = key; nlLearned = onLearn || null; }
function learnNewline(key) { if (key === nlKey) return; nlKey = key; if (nlLearned) nlLearned(key); }

let active = null;            // the editor currently drawn at the bottom
// Command suggestions under the input band: typing "/" lists the commands, "/vibe " lists the presets; Tab completes.
let commandHints = {};        // { '/vibe': ['calm', ...], '/help': [], ... }
const setCommandHints = h => { commandHints = h || {}; };
function suggest(buf) {
  const m = /^(\/\S*)(\s+(\S*))?$/.exec(buf);
  if (!m) return null;
  if (m[2] === undefined) {                                      // still typing the command name
    const all = Object.keys(commandHints).filter(c => c.startsWith(m[1]));
    return all.length ? { word: m[1], items: all, base: '' } : null;
  }
  const args = commandHints[m[1]];
  if (!args || !args.length) return null;
  const items = args.filter(a => a.startsWith(m[3] || ''));
  return items.length ? { word: m[3] || '', items, base: m[1] + ' ' } : null;
}

// ---- jam's own scroll view (while the shader glow runs) -----------------------------------------------------
// The glow shader can only read what is on screen, and the terminal's own scrollback is frozen old pixels, so
// scrolling it up lost the live music. While the glow runs, jam takes the mouse wheel: wheel up opens this view
// on the alternate screen, drawn from jam's own copy of the transcript, with the live data row kept on the
// bottom line. Wheel back to the bottom or press any key = back to the live screen. Text selection: hold Shift.
const hist = [];                                   // every line printed above the footer (with colours)
const HIST_MAX = 20000;
let view = null;                                   // { off: lines scrolled up, pending: output that arrived meanwhile }
let mouseOn = false;
function record(text) {
  for (const l of String(text).split(/\r?\n/)) hist.push(l);
  if (hist.length > HIST_MAX) hist.splice(0, hist.length - HIST_MAX);
}
// Every line jam prints carries the glow shader's tag in its first cell while /vibe glows (jam.cjs sets it), so a
// screen scrolled back into long answers, with no spacer marker on it, still reads as jam and keeps its glow. The
// tag replaces the line's leading space (no shift, no wrap); lines that start with text stay as they are. hist keeps
// the untagged text: the tag is added when a line is drawn, so it follows /vibe on and off.
let lineTag = () => '';
const setLineTag = fn => { lineTag = fn || (() => ''); };
// A jam line longer than the window (a usage error, a long status line) ran to the edge and the terminal broke it
// mid-word, unlike the answers (2026-12-04): wrap it at a word with a small indent. Lines with background cells (jam's
// marker and data rows) are never touched.
function fitWidth(text, width) {
  return String(text).split('\n').flatMap(l => visLen(l) <= width || l.includes('\x1b[48;') ? [l] : wrap(l, width, /^ */.exec(l)[0], /^ */.exec(l)[0] + '  ')).join('\n');
}
function tagLines(text, tag = lineTag()) {
  if (!tag || plain) return text;
  return String(text).split('\n').map(l => {
    if (l.includes(';252m')) return l;                           // already a marker line
    if (!l.replace(/\x1b\[[0-9;]*m/g, '')) return l + tag + '\x1b[0m';
    const m = /^((?:\x1b\[[0-9;]*m)*) /.exec(l);
    return m ? tag + '\x1b[49m' + m[1] + l.slice(m[0].length) : l;
  }).join('\n');
}
function mouse(on) {
  if (!out.isTTY || plain || on === mouseOn) return;
  mouseOn = on;
  out.write(on ? '\x1b[?1000h\x1b[?1006h' : '\x1b[?1000l\x1b[?1006l');
}
process.on('exit', () => { if (view) out.write('\x1b[?1049l'); if (mouseOn) out.write('\x1b[?1000l\x1b[?1006l'); });
const viewRows = () => Math.max(3, (out.rows || 24) - 2);       // transcript rows; then a hint row and the data row
function wheel(b) {
  if (b !== 64 && b !== 65) return;                              // 64 wheel up, 65 wheel down; clicks are ignored
  const step = 3, max = Math.max(0, hist.length - viewRows());
  if (!view) {
    if (b === 65 || !max) return;
    view = { off: 0, pending: [] };
    out.write('\x1b[?1049h\x1b[?25l');                           // alternate screen: the live screen stays intact
  }
  view.off = Math.max(0, Math.min(max, view.off + (b === 64 ? step : -step)));
  if (!view.off) return exitView();
  renderView();
}
function exitView() {
  if (!view) return;
  const pending = view.pending;
  view = null;
  out.write('\x1b[?1049l');
  for (const p of pending) { if (active) active.printAbove(p, false); else out.write(String(p).replace(/\r?\n/g, '\r\n') + '\r\n'); }
  if (active) active.draw();
}
function renderView() {
  if (!view) return;
  const n = viewRows(), w = Math.max(10, (out.columns || 80) - 1);
  const end = hist.length - view.off, start = Math.max(0, end - n);
  const lines = hist.slice(start, end);
  while (lines.length < n) lines.unshift('');
  const more = view.pending.length ? ' · new messages below' : '';
  const hint = dim(fit(` ↑ ${view.off} lines up${more} · wheel down or any key = back to live · shift+drag selects`, w));
  out.write('\x1b[?2026h\x1b[H' + lines.map(l => tagLines(fit(l, w)) + '\x1b[0m\x1b[K').join('\r\n') + '\r\n' + hint + '\x1b[K');
  drawViewData();
  out.write('\x1b[?2026l');
}
// The music row is ~4 KB of colour codes, rewritten 60 times a second. When the terminal stops reading for a moment
// (Windows' Snap Assist, a busy GPU), those frames queued up in Node and were played back for seconds afterwards:
// the glow showed old music, then "came back". A tick while the terminal still has unread output is skipped
// instead: it always gets the newest frame, never a backlog. (TTY writes are asynchronous on Windows.)
const BACKLOG = 16384;
const backedUp = () => (out.writableLength || 0) > BACKLOG;
function drawViewData() {
  if (!view || backedUp()) return;
  const rows = out.rows || 24, w = Math.max(10, (out.columns || 80) - 1);
  const data = (Status.current && Status.current.spectrumRows(w)) || [];
  out.write('\x1b[' + rows + ';1H' + (data[0] || '') + '\x1b[0m\x1b[K');
}
out.on('resize', () => { if (view) renderView(); });
// console.log output belongs to the transcript too.
{
  const log = console.log;
  console.log = (...a) => {
    const line = require('util').format(...a);
    record(line);
    if (view) { view.pending.push(line); return renderView(); }
    log(...a);
  };
}

let typeahead = '';           // unsent text carried from the working band into the next idle band
const queued = [];            // messages sent with Enter while the AIs worked
const takeQueued = () => queued.shift();
const requeue = m => queued.unshift(m);

// onReplaced: another editor took the bottom line (e.g. an auto-review's working band opened while the idle prompt
// waited). Without it the idle prompt's promise never settled and the prompt was gone for good (2026-12-03).
function editor({ labelFor, history, working = false, onCancel = null, onPasteImage = null, onImmediate = null, onSubmit, onReplaced = null, injectable = false }) {
  const stdin = process.stdin;
  let buf = '', pos = 0, hi = -1, draft = '', curRow = 0, done = false, goal = -1, relayout = false;
  const W = () => Math.max(24, out.columns || 80);
  // The real window size, asked from the console: out.columns only changes with a 'resize' event, and a window
  // snapped to a screen edge (one jump, not a drag) could leave jam with stale numbers or a redraw that the
  // terminal's re-wrap undid. The footer tick checks it every 250 ms; a change redraws the screen.
  const realSize = () => { try { const [c, r] = out.getWindowSize(); return c + 'x' + r; } catch { return (out.columns || 80) + 'x' + (out.rows || 24); } };
  let lastSize = realSize(), sizeCheckAt = 0, settleTimer = null;
  function sizeChanged() {
    const now = Date.now();
    if (now - sizeCheckAt < 250) return false;
    sizeCheckAt = now;
    const s = realSize();
    if (s === lastSize) return false;
    lastSize = s;
    return true;
  }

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
  function hintRow() {
    const sg = suggest(buf);
    if (sg) return fit('   ' + sg.items.map((x, i) => i ? dim(x) : rgb([230, 190, 95], x)).join(dim(' · ')) + dim('   tab completes'), W() - 1);
    const parts = working ? ['enter queues a message', 'esc stops'] : ['enter sends', `${nlKey} new line`, '@name · @all · /help'];
    if (queued.length) parts.unshift(`${queued.length} queued`);
    if (Status.current && Status.current.note) parts.unshift(Status.current.note);
    if (Status.current && Status.current.hint) parts.push(Status.current.hint);
    return fit('   ' + dim(parts.join(' · ')), W() - 1);
  }
  function draw() {
    if (done || view) return;
    const { lines, cRow, cCol } = layout();
    const lab = labelFor(buf), w = W();
    const edge = i => rgb(lab.colors[i % lab.colors.length] || GREY, '▌');
    const band = (i, s) => bgc(BAND) + ' ' + edge(i) + ' ' + s + ' '.repeat(Math.max(0, w - 4 - visLen(s))) + (plain ? '' : '\x1b[0m');
    const fits = lab.right && visLen(lab.text) + visLen(lab.right) + 8 <= w;
    const top = fits ? dim(lab.text) + ' '.repeat(w - 5 - visLen(lab.text) - visLen(lab.right)) + lab.right : fit(dim(lab.text), w - 5);
    const status = Status.current && fit(Status.current.row(), w - 1);
    const spectrum = Status.current?.spectrumRows(w - 1) || [];
    const cursorText = (text, row) => {
      if (plain || row !== cRow) return text;
      const col = Math.min(cCol, text.length), ch = text[col] || ' ';
      return text.slice(0, col) + `\x1b[7m${ch}\x1b[27m` + text.slice(col + 1);
    };
    const acts = Status.current?.activityRows(w - 1) || [];      // below the spectrum: updateStatus() repaints only the rows above
    const rowsOut = ['', ...(status ? [status] : []), ...spectrum, ...acts, ...(status || spectrum.length ? [''] : []), band(0, top), ...lines.map((l, i) => band(i + 1, cursorText(l.text, i))), band(lines.length + 1, ''), hintRow()];
    const bandTop = 1 + (status ? 1 : 0) + spectrum.length + acts.length + (status || spectrum.length ? 1 : 0);
    // Hide the real cursor while moving it through the footer, and let the terminal
    // present the repaint as one frame. Otherwise the cursor leaves a visible trail.
    out.write('\x1b[?25l\x1b[?2026h');
    if (relayout && !plain) {
      // After a resize the terminal has re-wrapped every line, so "curRow rows up" no longer lands on the footer:
      // it went into the transcript and the clear below wiped the screen (blank top, band in the middle). Instead:
      // clear the screen and redraw its last screenful from jam's own transcript at the new width, footer under it.
      relayout = false;
      const cols = out.columns || 80, room = Math.max(0, (out.rows || 24) - rowsOut.length), pick = [];
      for (let i = hist.length - 1, used = 0; i >= 0; i--) {
        const l = fitWidth(hist[i], cols - 1), h = l.split('\n').reduce((n, x) => n + Math.max(1, Math.ceil(visLen(x) / cols)), 0);
        if (used + h > room) break;
        pick.unshift(l); used += h;
      }
      // \e[0J from the top, not \e[2J: Windows Terminal can keep a screen it clears with 2J in the scrollback, so every
      // maximize or snap left a copy of the old footer (prompt band, music row) above the lines (2026-12-04).
      out.write('\x1b[H\x1b[0J' + pick.map(l => tagLines(l) + '\x1b[0m').join('\r\n') + (pick.length ? '\r\n' : ''));
      curRow = 0;
    }
    // Repaint in place (no full clear); then clear anything left below.
    if (curRow) out.write(`\x1b[${curRow}A`);
    out.write(rowsOut.map(r => '\r' + r + '\x1b[K').join('\n') + '\x1b[0J');
    const target = bandTop + 1 + cRow, up = rowsOut.length - 1 - target;
    if (up > 0) out.write(`\x1b[${up}A`);
    out.write('\r\x1b[' + (3 + cCol) + 'C');
    curRow = target;
    out.write('\x1b[?2026l');
  }
  // Spectrum/status ticks only touch the status row, leaving the input cursor still.
  function updateStatus() {
    if (backedUp()) return;                                        // the terminal is behind: drop this frame
    if (!done && !view && sizeChanged()) { try { out._refreshSize?.(); } catch {} relayout = true; return draw(); }   // missed or undone resize
    if (done || !curRow || relayout || !Status.current) return draw();
    const status = fit(Status.current.row(), W() - 1);
    if (!status) return;
    const spectrum = Status.current.spectrumRows(W() - 1);
    out.write(`\x1b7\x1b[${curRow - 1}A\r${status}\x1b[K`);
    for (let i = 0; i < spectrum.length; i++) out.write(`\x1b[1B\r${spectrum[i]}\x1b[K`);
    out.write('\x1b8');
  }
  // Remove the footer from the screen; the cursor ends where the footer started.
  function erase() { if (curRow) out.write(`\x1b[${curRow}A`); out.write('\r\x1b[0J'); curRow = 0; }
  // \r\n, not \n: in raw mode a bare line feed may not return the carriage (multi-line output drifts right).
  function printAbove(text, rec = true) { if (rec) record(text); if (view) { view.pending.push(text); return renderView(); } erase(); out.write(tagLines(fitWidth(String(text).replace(/\r?\n/g, '\n'), W() - 1)).replace(/\n/g, '\r\n') + '\r\n'); draw(); }

  function close(replaced = false) {
    if (done) return;
    erase();
    done = true;
    if (active === api) active = null;
    if (replaced && onReplaced) { if (buf) typeahead = buf; setImmediate(onReplaced); }   // unsent text carries over
    clearTimeout(pasteTimer);
    out.removeListener('resize', onResize);
    clearTimeout(settleTimer);
    trace('editor closed');                                        // the keyboard stays raw and read: no gap
  }
  function submit(val) {
    // Quick commands that only touch jam itself (/vibe, /who, ...) run at once, even while the AIs work.
    if (working && onImmediate && val && /^\/(vibe|who|help|tokens|color|brief|log)\b/i.test(val.trim())) { history.unshift(val); buf = ''; pos = 0; hi = -1; onImmediate(val.trim()); return; }
    if (working) {                                                 // queue it, keep working
      if (val && val.trim()) { queued.push(val); history.unshift(val); }
      buf = ''; pos = 0; hi = -1; return;
    }
    close();
    if (val !== null) {                                            // the message stays in the transcript, compact
      const lab = labelFor(val);
      const mark = rgb(userColor, '▌');                           // your own colour: sent by you, not by an AI
      if (val.trim()) { const echo = val.split('\n').map((l, i) => ` ${mark} ${i ? '  ' : dim('› ')}${l}`).join('\n'); record('\n' + echo + '\n'); out.write('\r\n' + tagLines(echo).replace(/\n/g, '\r\n') + '\r\n\r\n'); }
      if (val.trim()) history.unshift(val);
    }
    onSubmit(val);
  }
  const insert = s => { if (done) return; buf = buf.slice(0, pos) + s + buf.slice(pos); pos += s.length; };
  function key(k) {
    const wh = /^\x1b\[<(\d+);\d+;\d+[Mm]$/.exec(k);
    if (wh) return wheel(+wh[1]);                              // mouse (only on while the glow runs)
    if (view) exitView();                                       // any key: back to the live screen
    if (k !== '\x1b[A' && k !== '\x1b[B') goal = -1;            // remembered column for up/down
    if (working && (k === '\x03' || k === '\x1b')) { if (onCancel) onCancel(); return; }   // esc / ctrl+c stop the AIs
    if (k === '\x03') return submit(null);                      // ctrl+c quits
    if (k === '\x04') { if (!buf && !working) return submit(null); return; } // ctrl+d on empty
    // New line instead of sending: Shift+Enter (ESC+Enter; kitty CSI 13;2u; xterm CSI 27;2;13~), Ctrl+Enter (LF),
    // or a backslash before Enter. The key used is remembered, so the hint shows the one that works here.
    if (NL_SHIFT.has(k) || k === '\n') { learnNewline(k === '\n' ? 'ctrl+enter' : 'shift+enter'); return insert('\n'); }
    if (k === '\x1bv') { if (onPasteImage) Promise.resolve(onPasteImage()).then(chip => { if (!done && chip) { insert(chip); draw(); } }).catch(() => {}); return; }
    if (k === '\r' && pos > 0 && buf[pos - 1] === '\\') { buf = buf.slice(0, pos - 1) + buf.slice(pos); pos--; return insert('\n'); }
    if (k === '\r') return submit(buf);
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
    if (k === '\x1b') { buf = ''; pos = 0; return; }             // esc clears (idle)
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
    if (k === '\t') { const sg = suggest(buf); if (sg) { buf = sg.base + sg.items[0] + ' '; pos = buf.length; return; } return insert('  '); }
    if (k >= ' ') insert(k);
  }
  const clean = t => t.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').replace(/[\x00-\x09\x0b-\x1f]/g, '');
  let pasting = false, pasteBuf = '', pasteTimer = null;
  // A paste whose end marker never arrives must not swallow everything typed afterwards.
  const flushPaste = () => { if (!pasting) return; pasting = false; const pasted = clean(pasteBuf).replace(/\n$/, ''); pasteBuf = ''; if (!pasted && onPasteImage) Promise.resolve(onPasteImage()).then(chip => { if (!done && chip) { insert(chip); draw(); } }).catch(() => {}); else insert(pasted); draw(); };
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
        pasting = false; const pasted = clean(pasteBuf).replace(/\n$/, ''); pasteBuf = '';
        if (!pasted && onPasteImage) { Promise.resolve(onPasteImage()).then(chip => { if (!done && chip) { insert(chip); draw(); } }).catch(() => {}); }
        else insert(pasted);
        continue;
      }
      const m = SEQ.exec(s);
      const k = m ? m[0] : s.startsWith('\r\n') ? '\r\n' : s[0];
      s = s.slice(k.length);
      if (k === '\x1b[200~') { pasting = true; if (!s.length) pasteTimer = setTimeout(flushPaste, 400); continue; }
      key(k === '\r\n' ? '\r' : k);
      if (done) return;
    }
    draw();
  }
  const api = { draw, updateStatus, printAbove, close, onData, working, injectable, cancel: () => onCancel && onCancel(), get text() { return buf; } };
  if (active && active !== api) active.close(true);
  keyboard();
  active = api;
  trace(`editor open (${working ? 'working' : 'idle'})`);
  if (typeahead) { insert(typeahead); typeahead = ''; }        // what was typed before this band opened
  out.write('\x1b[?25l');                                        // custom steady block cursor
  // Redraw at once, and again once the window has settled: the terminal may finish re-wrapping the old lines after
  // jam's first redraw, which put the footer (and the shader's music row) somewhere jam no longer expected.
  // (If the scroll view is open, draw() waits and the view's exit redraws.)
  const onResize = () => {
    lastSize = realSize(); relayout = true; draw();
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { relayout = true; draw(); }, 150);
  };
  out.on('resize', onResize);
  draw();
  return api;
}

const fit = (s, n) => visLen(s) <= n ? s : s.replace(/\x1b\[[0-9;]*m/g, '').slice(0, Math.max(0, n - 1)) + '…'; // never wrap: it breaks the row maths

// ---- the keyboard: taken once and held for the whole session ----------------------------------
// Switching raw mode off and on between turns left gaps where Windows collected keys invisibly (line mode)
// until Enter. Now jam holds raw mode from the first input band to exit; every key goes to the open band,
// or, between bands, into a buffer that the next band picks up (Enter there queues the message).
let kbOn = false;
function keyboard() {
  if (kbOn) return;
  kbOn = true;
  const stdin = process.stdin;
  stdin.setRawMode(true); stdin.setEncoding('utf8'); stdin.resume();
  out.write('\x1b[?2004h');                                      // ask the terminal to mark pastes
  stdin.on('data', d => { debugInput(String(d)); if (active) active.onData(d); else catchKeys(String(d)); });
  process.on('exit', () => { try { out.write('\x1b[?2004l\x1b[?25h'); stdin.setRawMode(false); } catch {} });
  trace('keyboard taken');
}
function catchKeys(s) {
  trace('caught between bands');
  s = s.replace(/\x1b\[<(\d+);\d+;\d+[Mm]/g, (_, b) => { wheel(+b); return ''; });
  s = s.replace(/\x1b\[[0-9;]*[A-Za-z~]|\x1b./g, '');            // drop arrows, paste markers, alt keys
  for (const ch of s) {
    if (ch === '\r' || ch === '\n') { if (typeahead.trim()) { queued.push(typeahead); typeahead = ''; } }
    else if (ch === '\x7f' || ch === '\b') typeahead = typeahead.slice(0, -1);
    else if (ch >= ' ') typeahead += ch;
  }
}
// jam --debug-input also traces output and editor state, to find out where a prompt freeze comes from.
function trace(what) { if (process.env.JAM_DEBUG_INPUT) debugInput('[' + what + ']'); }
if (process.env.JAM_DEBUG_INPUT && out.isTTY) {
  const w = out.write.bind(out);
  out.write = (s, ...r) => { if (typeof s === 'string' && !/^\r?\x1b\[\d+A?$/.test(s)) debugInput('OUT ' + s.slice(0, 160)); return w(s, ...r); };
}

// Idle: wait for a message. Resolves with the text, or null on ctrl+c.
// injectable: the main prompt, which a message from outside (ui.inject) may replace; other prompts (pickers) not.
function input({ labelFor, history, onPasteImage, injectable = false }) {
  const stdin = process.stdin;
  if (!stdin.isTTY || !out.isTTY) return ask(labelFor('').plain + ' › ', history); // pipes/scripts only
  return new Promise(resolve => editor({ labelFor, history, onPasteImage, injectable, onSubmit: resolve, onReplaced: () => resolve(undefined) }));
}

// A message from outside the keyboard (an extension in ~/.jam/extensions). It joins the same queue as Enter: while
// the AIs work it goes out at once; at the idle main prompt that prompt steps aside so the main loop takes it.
function inject(text) {
  if (!text || !String(text).trim()) return false;
  queued.push(String(text));
  if (active && !active.working && active.injectable) active.close(true);
  return true;
}
// Stop the working AIs, as esc would. False when nothing is working.
function cancelWork() { if (active && active.working) { active.cancel(); return true; } return false; }

// Working: the band stays under the equalizers. Returns a stop function; unsent text carries over.
function workInput({ labelFor, history, onCancel, onPasteImage, onImmediate }) {
  if (!process.stdin.isTTY || !out.isTTY || plain) return () => {};
  const ed = editor({ labelFor, history, working: true, onCancel, onPasteImage, onImmediate, onSubmit: () => {} });
  return () => { typeahead = ed.text; ed.close(); };
}

// Raw input log for hunting prompt bugs: jam --debug-input -> ~/.jam/input-debug.log
function debugInput(s) {
  if (!process.env.JAM_DEBUG_INPUT) return;
  try { require('fs').appendFileSync(require('path').join(require('os').homedir(), '.jam', 'input-debug.log'), new Date().toISOString() + ' ' + JSON.stringify(s) + '\n'); } catch {}
}

let userColor = [170, 150, 255];                                  // the user's mark (/color user <colour>)
function setUserColor(c) { if (Array.isArray(c)) userColor = c; }
module.exports = { tint, setNewlineKey, newlineKey: () => nlKey, _wheel: b => wheel(b), setCommandHints, setLineTag, tagLines, setUserColor, USER_COLOR: () => userColor, rgb, dim, bold, md, render, GREY, Status, picker, ask, input, workInput, takeQueued, requeue, inject, cancelWork, setPlain, isPlain: () => plain };
