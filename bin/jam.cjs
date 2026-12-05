#!/usr/bin/env node
// jam — one terminal, one conversation, several AI CLIs, each with its full native powers (plus a guard against wiping drives).
// Council decision: memory/council/sessions/2026-11-29-jam-v1-plan/decision.md
const fs = require('fs');
const path = require('path');
const { grabClipboardImages } = require('../lib/clipimg.cjs');
const { glowActive } = require('../lib/glow.cjs');
const { AIS, ensureSeat, runTurn, usageCheck, usageMark, configModel, prettyModel, findBin, resetBackend, cliOf } = require('../lib/adapters.cjs');
const STALL_MS = (Number(process.env.JAM_STALL_MIN) || 4) * 60000;   // no output at all from a CLI this long: stop the turn
const { Session, prefs } = require('../lib/store.cjs');
const live = require('../lib/live.cjs');
const actlog = require('../lib/actlog.cjs');
const project = require('../lib/project.cjs');
const claims = require('../lib/claims.cjs');
const review = require('../lib/review.cjs');
const record = require('../lib/record.cjs');
const testgate = require('../lib/testgate.cjs');
const models = require('../lib/models.cjs');
const { freshReason, agreedPrompt, parseAgreed, addAgreed } = live;
const ui = require('../lib/ui.cjs');
const { rgb, dim, bold, md, Status } = ui;
const { startAudio, DEFAULT_DEVICE } = require('../lib/audio.cjs');

const args = process.argv.slice(2);
if (args.includes('--glow-off')) { for (const l of require('../lib/glow.cjs').releaseGlow()) console.log('  ' + l); process.exit(0); }   // a plain tab stuck on the live shader
if (args.includes('--reload-glow')) {   // the remembered look: after /vibe off the live copy has none (opencode review)
  const g = require('../lib/glow.cjs'), p = prefs.get(), id = g.PRESETS.indexOf(p.vibePreset);
  const lab = { plasmalab: p.vibeLab, alienlab: p.vibeAlienLab, bloomlab: p.vibeBloomLab }[p.vibePreset];
  for (const l of g.reloadGlow(id >= 0 ? id : undefined, lab || undefined, p.vibeClock !== 'smooth')) console.log('  ' + l);
  process.exit(0);
}
if (args.includes('--doctor') || args[0] === 'doctor') { require('../lib/doctor.cjs').doctor().then(c => process.exit(c)); return; }
if (args.includes('--setup-glow')) { for (const l of require('../lib/glow.cjs').setupGlow({ allTabs: args.includes('--all-tabs'), startDir: valueOf('--start-dir') ? path.resolve(valueOf('--start-dir')) : '' })) console.log('  ' + l); process.exit(0); }
if (args.includes('--remove-glow')) { for (const l of require('../lib/glow.cjs').removeGlow()) console.log('  ' + l); process.exit(0); }
if (args.includes('--plain')) ui.setPlain(true);
if (args.includes('--debug-input')) process.env.JAM_DEBUG_INPUT = '1';
if (args.includes('-h') || args.includes('--help')) { console.log(HELP()); process.exit(0); }
const cwdArg = valueOf('--cwd');
// The AIs get full access to the folder jam starts in. Started plainly in the home folder (a fresh terminal), jam
// moves to ~/jam-projects instead of handing them the whole user folder; --cwd ~ still works if you really mean it.
const HOME = require('os').homedir();
const HOME_NOTE = !cwdArg && path.resolve(process.cwd()).toLowerCase() === path.resolve(HOME).toLowerCase();
const CWD = HOME_NOTE ? path.join(HOME, 'jam-projects') : path.resolve(cwdArg || process.cwd());
if (HOME_NOTE) fs.mkdirSync(CWD, { recursive: true });
const withArg = [...(valueOf('--with') || '').split(','), ...args.filter(a => a.startsWith('+')).map(a => a.slice(1))].filter(Boolean);
const resumeFlag = args.findIndex(a => a === '--resume' || a === '-r');
const RESUME = args[0] === 'r' || args[0] === 'resume' || resumeFlag >= 0;
const RESUME_ID = (() => {
  const i = resumeFlag >= 0 ? resumeFlag + 1 : (args[0] === 'r' || args[0] === 'resume') ? 1 : -1;
  const v = i > 0 ? args[i] : null;
  return v && !v.startsWith('-') && !v.startsWith('+') ? v : null;
})();
function valueOf(flag) { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; }

const status = new Status();
// The shader path is global: a jam that died with vibe on (crash, killed) left the live shader in every tab. A fresh
// jam starts idle, so the off copy goes in unless another running jam still has vibe on (glow.cjs releaseGlow).
if (glowActive()) try { require('../lib/glow.cjs').releaseGlow(); } catch {}
// Closing the tab (SIGHUP on Windows, ~5 s before the kill), /quit, Ctrl+C: the last jam with vibe on unloads the shader.
let vibeHolding = false;
process.on('exit', () => { if (vibeHolding) try { require('../lib/glow.cjs').releaseGlow(); } catch {} });
for (const sig of ['SIGHUP', 'SIGTERM', 'SIGBREAK']) process.on(sig, () => process.exit(0));
const history = [];
let audioStop = null;
let audioDevice = prefs.get().vibeDevice || DEFAULT_DEVICE;   // /vibe device <name> is remembered
const deviceLabel = d => d === 'loopback' ? 'speakers' : d;
const { PRESETS, editDistance } = require('../lib/glow.cjs');   // glow looks; index = shader preset id
status.preset = PRESETS.indexOf(prefs.get().vibePreset); if (status.preset < 0) status.preset = 2;   // unknown/removed look: bloom
// Lab looks: experiments on a reference look, picked with /vibe <lab> 1-3 (LAB_VARIANT in the live shader).
const LABS = { plasmalab: { pref: 'vibeLab', names: ['', 'gas colours', 'per-tentacle tint', 'heat'] }, alienlab: { pref: 'vibeAlienLab', names: ['', 'wet gloss', 'light through the skin', 'gloss + light through the skin', '3 + soft self-shadows', '4 + wet clearcoat reflections'] }, bloomlab: { pref: 'vibeBloomLab', names: ['', 'glass orbs', 'pearl', 'hit flare', 'colours by part', 'glass + flare + colours'] } };
const vibeEco = () => prefs.get().vibeClock !== 'smooth';   // eco (default): looks animate from jam's clock (~60 Hz redraws)
status.eco = vibeEco();
const labVariant = () => { const L = LABS[PRESETS[status.preset]]; return L ? prefs.get()[L.pref] || 1 : 1; };
ui.setCommandHints({ '/vibe': [...PRESETS.filter(Boolean), 'plasmalab 1', 'plasmalab 2', 'plasmalab 3', 'alienlab 1', 'alienlab 2', 'alienlab 3', 'alienlab 4', 'alienlab 5', 'bloomlab 1', 'bloomlab 2', 'bloomlab 3', 'bloomlab 4', 'bloomlab 5', 'next', 'eco', 'smooth', 'on', 'off', 'device'], '/help': [], '/who': [], '/in': Object.keys(AIS), '/out': Object.keys(AIS), '/only': Object.keys(AIS), '/lead': Object.keys(AIS), '/worker': Object.keys(AIS), '/deep': [], '/debate': ['continue', 'recap'], '/tokens': [], '/fresh': Object.keys(AIS), '/record': [], '/hooks': ['on', 'off', 'test'], '/decide': [], '/brief': [], '/propose': [], '/color': ['user', ...Object.keys(AIS)], '/log': [], '/quit': [] });
let S; // Session
const handoff = require('../lib/handoff.cjs');
const HANDOFF = handoff.handoffFile();     // a shared NOW.md with a Handoff log, if this machine keeps one
let handoffStart = null;                   // its state when the session began (lib/handoff.cjs)
const meta = ai => AIS[ai];
const actLog = (ai, entry) => { if (S && S.dir) actlog.writer(S.dir)(ai, entry); };   // /log pane feed
// Projects (lib/project.cjs). A jam started outside any repo adopts the first repo an AI writes or commits in. A user
// message that names a known local project carries one pointer line for the AIs (once per project per jam).
let projIdx = null;
const projectIndex = () => projIdx ||= project.buildIndex({ handoffFile: HANDOFF, sessions: Session.index() });
function adoptProject(entry) {
  if (!S || S.project) return;
  const p = project.adoptFrom(entry);
  if (p && S.adopt(p)) { status.log(dim(`  project: ${p.name} · ${p.root}`)); hookDefault(p.root); }
}
// The pre-push hook is on by default where it helps (lib/testgate.cjs autoHook); one line when jam adds it.
function hookDefault(root) {
  try { const cmd = testgate.autoHook(root); if (cmd) status.log(dim(`  pre-push hook on: pushes here wait for ${cmd} (and open issues); /hooks off to stop`)); } catch {}
}
function projectHints(text) {
  try {
    const seen = S.meta.hinted ||= [], out = [];
    for (const p of project.mentioned(text, projectIndex())) {
      const k = p.name.toLowerCase();
      if (seen.includes(k) || (S.project && p.root && project.samePath(S.project.root, p.root))) continue;
      seen.push(k);
      out.push(project.hint(p));
    }
    if (out.length) S.saveMeta();
    return out.length ? { projects: out } : {};
  } catch { return {}; }
}
// jam's coordination lines (lead, ratings, chains, resets): dim, AI names in their own colour, status words coloured.
const jl = s => ui.tint(s, Object.fromEntries(Object.entries(AIS).map(([k, v]) => [k, v.color])));
const tag = ai => rgb(meta(ai).color, meta(ai).label);

// Colours are the user's choice: /color codex #e8e8e8 (saved in ~/.jam/prefs.json).
const DEFAULT_COLORS = Object.fromEntries(Object.entries(AIS).map(([k, v]) => [k, v.color]));
function parseColor(s) {
  let m = /^#?([0-9a-f]{6})$/i.exec(s || '');
  if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
  m = /^(\d{1,3})[ ,]+(\d{1,3})[ ,]+(\d{1,3})$/.exec(s || '');
  return m ? m.slice(1).map(n => Math.min(255, +n)) : null;
}
for (const [k, c] of Object.entries(prefs.get().colors || {})) if (AIS[k] && Array.isArray(c)) AIS[k].color = c;
if (Array.isArray((prefs.get().colors || {}).user)) ui.setUserColor(prefs.get().colors.user);
// The input hint names the new-line key that works on this machine: the one last used here (prefs.json is per
// machine), else Shift+Enter if Windows Terminal is set up for it, else Ctrl+Enter.
{ let k = prefs.get().newlineKey; if (!k) try { k = require('../lib/glow.cjs').shiftEnterWorks() ? 'shift+enter' : 'ctrl+enter'; } catch {}
  ui.setNewlineKey(k, key => prefs.set({ newlineKey: key })); }

// Which model answers: last one an AI reported in this jam, else its CLI config.
function modelOf(ai) { return prettyModel((S && S.meta.models && S.meta.models[ai]) || configModel(ai)); }
function noteModel(ai, r) {
  if (!r || !r.model) return;
  const before = S.meta.models?.[ai];
  (S.meta.models ||= {})[ai] = r.model; S.saveMeta();
  if (models.modelKey(before) !== models.modelKey(r.model)) setImmediate(rateUnknown);   // switched model: rate it if new
}

// ---- models: roster, AI-made ratings, the strongest available AI leads -------------------------
const rawModel = ai => (S.meta.models && S.meta.models[ai]) || configModel(ai);
const memberModels = () => Object.fromEntries(S.meta.members.map(ai => [ai, rawModel(ai)]));
// Unless the user picked the lead with /lead, the strongest rated model leads (ties keep the current lead).
// /lead to a weaker model: allowed, but say so once.
function leadWarning() {
  const ratings = models.load(), ms = memberModels();
  const top = models.strongest(S.meta.members, ms, ratings, S.meta.lead);
  if (top && top !== S.meta.lead) console.log(jl(`  note: ${S.meta.lead} runs ${modelOf(S.meta.lead)} (${(ratings[models.modelKey(ms[S.meta.lead])] || {}).level || 'not rated'}); ${top} runs ${modelOf(top)} (${ratings[models.modelKey(ms[top])].level}). For complex work: /lead ${top}`));
}
// Only AIs with usage left count (Codex review 2026-12-01: "strongest available", not just strongest). A lead the
// user picked stays while it can answer; once it is out of usage, jam picks again.
async function autoLead(why) {
  try {
    if (S.meta.members.length < 2) return;
    const checks = await Promise.all(S.meta.members.map(async a => [a, (await usageCheck(a)).go]));
    const avail = checks.filter(([, go]) => go).map(([a]) => a);
    const leadOut = !avail.includes(S.meta.lead);
    if (S.meta.leadByUser && !leadOut) return;
    const ratings = models.load(), ms = memberModels();
    const top = models.strongest(S.meta.members, ms, ratings, S.meta.lead, avail);
    if (!top || top === S.meta.lead) return;
    const was = S.meta.lead;
    S.meta.lead = top; S.meta.leadByUser = false; S.saveMeta();
    const lv = (ratings[models.modelKey(ms[top])] || {}).level || 'not rated';
    status.log(jl(`    lead: ${top} (${modelOf(top)}, ${lv}) instead of ${was} (${leadOut ? 'out of usage' : modelOf(was)}) · ${why} · /lead overrides`));
  } catch (e) { status.log(jl(`    lead check failed: ${e.message}`)); }
}
// Models nobody rated yet: one AI looks them up on the web and writes ~/.jam/models.json.
let rating = null;
const ratingTried = new Set();
function rateUnknown() {
  if (rating) return rating;
  const ms = memberModels(), all = models.needsRating(S.meta.members, ms, models.load()).filter(ai => !ratingTried.has(models.modelKey(ms[ai])));
  if (!all.length) return null;
  rating = (async () => {
    const ratings = models.load();
    const order = [...S.meta.members].sort((a, b) => models.levelOf(ratings, ms[b]) - models.levelOf(ratings, ms[a]));
    const cands = [...new Set([S.meta.lead, ...order])].filter(a => S.meta.members.includes(a));
    const ok = (await Promise.all(cands.map(async a => [a, (await usageCheck(a)).go]))).filter(([, go]) => go).map(([a]) => a);
    const pick = models.pickRater(ok, all, ms);                   // never rates its own model
    if (!pick) return;
    const { who, todo } = pick;
    todo.forEach(ai => ratingTried.add(models.modelKey(ms[ai])));
    status.log(jl(`    ${who} looks up ${todo.map(a => modelOf(a)).join(', ')} on the web to rate ${todo.length > 1 ? 'them' : 'it'}`));
    const h = runTurn(who, models.ratePrompt(todo.map(ai => ({ ai, model: ms[ai] }))), { sessionId: null, cwd: S.meta.cwd, onEvent: () => {} });
    const r = await Promise.race([h.promise, new Promise(res => setTimeout(() => { h.cancel(); res({ ok: false, error: 'timed out' }); }, 180000))]);
    addTokens(who, r.usage);
    const got = r.ok ? models.parseRatings(r.text, who, undefined, r.model || ms[who]) : {};
    if (!Object.keys(got).length) { status.log(jl(`    rating failed (${who}: ${r.error || 'no rating lines'})`)); return; }
    models.addLocal(got);                                          // local file only; the shipped library stays as is
    status.log(jl(`    rated: ${Object.entries(got).map(([k, v]) => `${k} ${v.level}`).join(', ')} (~/.jam/models.json)`));
    autoLead('after rating');
  })().catch(e => status.log(jl(`    rating failed: ${e.message}`))).finally(() => { rating = null; });
  return rating;
}

// Tokens: what actually counts = new input (input minus cache reads; cache writes included) + output.
// Cached input is the same context re-read on every tool call: cheap, so it is only shown in /tokens.
const lastUsage = {};
const real = t => Math.max(0, t.in - t.cached) + t.out;
const fmtK = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
function addTokens(ai, u) {
  if (!u) return;
  const t = ((S.meta.tokens ||= {})[ai] ||= { in: 0, cached: 0, out: 0, turns: 0 });
  t.in += u.in; t.cached += u.cached; t.out += u.out; t.turns += 1;
  t.recent = [...(t.recent || []), { in: u.in, cached: u.cached, ...(u.ctx ? { ctx: u.ctx } : {}) }].slice(-8);   // per turn, for the reset threshold
  lastUsage[ai] = u;
  S.saveMeta();
}
// A resumed Codex session re-sends its whole history (every file it read, every diff) on each turn, so a long jam
// gets expensive fast (19k -> 81k input over 4 turns in a test). Once one turn passes FRESH_AFTER input tokens, the
// next turn starts a fresh session; packetFor() then sends the brief + the recent conversation instead.
// codex: 60k fired almost every turn (tool calls re-read context) -> no cache at all. gemini (agy): a resumed
// conversation averaged ~2M input tokens per turn in a long jam (161k of them uncached), so it resets much sooner.
// 2026-12-01: total input counts cached re-reads too (codex: 181k total but 25k uncached in one turn), so the old
// 200k/150k totals reset almost every turn. Now: uncached input with a total cap (lib/live.cjs). For codex these are
// the session's running totals (that is what codex reports; 2026-12-02), so it resets once the session has read 60k new.
// A reset first records what the jam agreed onto the board (one AI call), so the fresh session keeps it.
function maybeFresh(ai, u) {
  const f = freshReason(ai, u);
  if (!f) return;
  const p = S.provider(ai); if (p.lastState) p.handoff = p.lastState;
  p.sessionId = null; delete p.offered; delete p.ctx; delete p.prevCtx;
  status.log(jl(`    ${ai} read ${fmtK(f.fresh)} new (${fmtK(f.total)} total) tokens that turn; its next turn starts a fresh session with the brief, board + recent messages`));
  recordAgreed(ai);
}
// One extraction call at a time; it covers every event since the last one, so resets that pile up share a call.
let agreeing = null;
function recordAgreed(resetAi) {
  if (agreeing) return agreeing;
  const from = S.meta.agreedSeq || 0, upTo = S.seq;
  const evs = S.events.filter(e => e.seq > from && fmt(e)).slice(-60);
  if (evs.length < 3) return null;
  agreeing = (async () => {
    const [who] = await usable([...new Set([S.meta.lead, resetAi, ...S.meta.members])].filter(a => S.meta.members.includes(a)));
    if (!who) return;
    const prompt = agreedPrompt({ brief: S.brief(), board: readBoard(), convo: convo(evs) });
    const h = runTurn(who, prompt, { sessionId: null, cwd: S.meta.cwd, effort: LOW_EFFORT[who], onEvent: () => {} });
    const r = await Promise.race([h.promise, new Promise(res => setTimeout(() => { h.cancel(); res({ ok: false, error: 'timed out' }); }, 120000))]);
    addTokens(who, r.usage);
    if (!r.ok) { status.log(jl(`    could not record agreed points (${who}: ${r.error || 'no answer'})`)); return; }
    const added = addAgreed(boardFile(), parseAgreed(r.text));
    S.meta.agreedSeq = upTo; S.saveMeta();
    if (added.length) S.add({ kind: 'agreed', ai: who, items: added });
    status.log(jl(`    ${who} put ${added.length ? `${added.length} agreed point${added.length > 1 ? 's' : ''}` : 'nothing new'} on the board before ${resetAi}'s reset`));
  })().catch(e => status.log(jl(`    recording agreed points failed: ${e.message}`))).finally(() => { agreeing = null; });
  return agreeing;
}
// Pasted images (Alt+V / empty paste in the editor): saved into the session folder, shown as [image N] chips; the
// message that still contains a chip carries the file (Codex: --image, everyone: path in the transcript).
let pasted = [], imageCount = 0;
async function onPasteImage() {
  const files = await grabClipboardImages(path.join(S.dir, 'images'), imageCount + 1);
  if (!files.length) { status.log(dim('    no image on the clipboard')); return null; }
  return files.map(file => { const chip = `[image ${++imageCount}]`; pasted.push({ chip, file }); return chip; }).join(' ');
}
function tokenTotals() {
  const ts = S.meta.tokens || {};
  const ais = Object.keys(ts).filter(a => AIS[a]);
  if (!ais.length) return '';
  return ais.map(a => `${rgb(meta(a).color, a)} ${dim(fmtK(real(ts[a])))}`).join(dim(' · '));
}

// Live label above the input bar: who will get this message.
function labelFor(buf) {
  const t = buf.trimStart();
  const ms = S.meta.members;
  const named = ais => ais.map(a => `${a} · ${modelOf(a)}`).join('   ');
  const right = tokenTotals();
  if (/^\/deep\b/.test(t)) return { text: `/deep → blind round: ${ms.join(', ')}`, colors: ms.map(a => meta(a).color), plain: '/deep', right };
  if (/^\/debate\b/.test(t)) return { text: `/debate → open debate`, colors: ms.map(a => meta(a).color), plain: '/debate', right };
  if (t.startsWith('/')) return { text: 'command · /help', colors: [ui.GREY], plain: 'command', right };
  const ts = [];
  for (const w of t.split(/\s+/)) {
    if (!w.startsWith('@')) break;
    const n = w.slice(1).toLowerCase();
    if (n === 'all') ts.push(...ms); else if (AIS[n]) ts.push(n);
  }
  const to = ts.length ? [...new Set(ts)] : [...ms];
  return { text: '→ ' + named(to), colors: to.map(a => meta(a).color), plain: '→ ' + to.join(', '), right };
}

// ---------------------------------------------------------------------------------------------
function HELP() {
  return `jam — one shared terminal conversation with several AIs (full access, like the native CLIs)

  jam                     pick who's in, then talk
  jam --doctor            check this machine (AI CLIs, Windows Terminal, audio) and how to fix gaps
  jam --resume [id]       continue the last jam of this project (or one by id prefix) · also: jam r
  jam sessions            recent jams, grouped by project
  jam +claude +codex      skip the picker
  jam --cwd <dir>         folder the AIs work in (default: current folder; ~/jam-projects instead of your home folder)
  jam --setup-glow        add the "jam" Windows Terminal profile for /vibe (--all-tabs: every tab; --start-dir <dir>)
  jam --remove-glow       take the jam profile and shader back out of Windows Terminal
  jam --plain             no colours or animation
  jam --debug-input       log raw keystrokes to ~/.jam/input-debug.log (for prompt bugs)

In the conversation:
  <message>               goes to every AI in this jam (each answer uses its quota)
  @codex <message>        goes only to codex · @copilot goes to Copilot · @all is an alias for everyone
  /deep <question>        blind round: everyone answers alone, reveal, then one discussion round
  /debate <topic>         two AIs argue it out, picking their own positions; type to step in, esc = pause
                          /debate continue [what you want to say] · /debate recap
  /in gemini  /out claude  /only copilot  /lead copilot  /who
  /decide <text>          record a decision (goes into brief.md, every AI sees it)
  /propose                lead AI suggests decisions; you pick which to accept
  /log                    live feed of every command, tool call and result in a pane on the right (again: close)
  /brief                  show the brief · /worker <ai> [off] quiet seat (named, tasked or go only) · /fresh <ai> start a seat fresh · /tokens token use per AI · /record how real each model's issues were · /hooks on|off pre-push check (tests + open issues) for every AI · /help · /quit
  /color codex #e8e8e8    pick an AI's colour (saved) · /color codex reset
  /vibe [on|off] [device] react to what your speakers play · /vibe device <input> picks an input (remembered; "speakers" resets)
  /vibe bloom|ripple|matrix|warp|shrooms|grid|dmt|acid|cubes|ayahuasca|wave|bounce|jelly|mescaline|glitch|eq|neon|ring|alien|plasma|plasmalab [1-3]|alienlab [1-5]|bloomlab [1-5]   pick the glow's look · /vibe next cycles (saved)
  /vibe eco | smooth      eco (default): the glow moves with jam's clock (~60 Hz, far less GPU) · smooth: the monitor rate (saved)
  esc                     stop the AIs that are working`;
}

// Who decides whether a message starts work (2026-12-05, the user: "i dont want to remember a secret handshake ... AIs
// should understand from the context"). Word rules kept misfiring ("okay how did it go" started go rounds and re-armed
// parked tasks; "do it, go" did not), so jam guesses only the plain case: a message that OPENS with go / do it /
// build it / ship it / start (after filler like okay, yeah, alright, let's) and has no "?" starts a go round at once.
// Everything else is a normal round, in which the lead decides from the context: it releases work by writing "| todo"
// lines onto the board, and jam starts them while the lead's turn still runs (watchRelease). No verdict = nothing starts.
// Closed set, the WHOLE message (claude2 review of 5c9e8a5: "build me a plan…", "start thinking about…", "do it later,
// first tell me" started rounds): go plus at most four plain words ("go pool test 3", "go and push"), or do it / ship it
// alone ("do it, go"). Anything else, even with a go verb in it, goes to the lead.
const GO = /^((ok(ay)?|alright|yes|yep|yeah|sure|nice|good|cool|great|so|and|then|well)[\s,!.]*)*(let'?s\s+)?(go(\s+(?!(?:if|unless|when|after|once|later|but|first|before)\b)[\w#'-]+){0,4}|(do it|ship it)([\s,!.]+go)?)[\s!.]*$/i;
const isGo = text => { const t = text.trim(); return t.length < 160 && GO.test(t); };

const GO_LINES = {
  'go-lead': '\nThe user said go, and you start first. Before editing anything, write the split of the agreed work into the jam board file (path in the board section below; create it if missing), one line per task: "- <ai>: <task> | files: <the files> | done when: <a result another AI can check, e.g. npm test passes and /hooks shows on> | todo" (your own line: "| doing"). The reviewer checks the work against done when. A task that needs the finished work of another AI starts with "AFTER <ai>" (e.g. "- codex: AFTER claude and gemini, review the diff | files: none | todo"); jam starts that AI again once they are done. Use AFTER only when the task needs that result, and split per piece: in "codex: pickup" and "opencode: FX" that both need only your seam, both are "AFTER claude" and run in parallel, not one AFTER the other. Something only one AI can use at a time (one editor play session, one level save, one device) gets "| lock: <name>" before the state instead of an AFTER chain (e.g. "| lock: editor | todo"); jam runs one task per lock at a time. Work any free seat can do goes to the pool: "- any(strong): <task> | files: … | todo" (any, any(light), any(medium), any(strong)); jam hands it to the first free seat of at least that level, so you need not pick who. Name a task with "| id: <name>" and let another wait on exactly that task with "AFTER #<name>"; put "[jam #<name>]" in the first line of the commit message for that task, so its review checks the right done when; use a name no board line carries yet. Do not wait or poll for the others inside your turn: jam gives you one check turn once the round is done. You take no pool work yourself while others are in the jam. Give every AI in the jam its part (or say it has none). The other AIs start as soon as the board changes. Then do your own part without asking again, and end your line with "| done" when finished. Finish your answer with one line "done: <what you finished> (<files>)"; jam puts it into the live notes for the others.',
  'go-follow': '\nThe user said go. The lead has written the split onto the jam board (below). Do only the tasks the board gives you, and do not edit files the board gives to another AI. If the board gives you nothing, say so in one line and stop. If your task waits on another AI ("AFTER ...") that has not written its done line in the live notes yet, do not poll, sleep or wait: say in one line what you wait for and end your turn; jam starts you again when it is done. End your line with "| done" when finished. Finish your answer with one line "done: <what you finished> (<files>)"; jam puts it into the live notes for the others.',
  go: '\nThe user said go: start your agreed part of the work now, without asking for confirmation again. Keep the jam board (below) current and stay in the files it gives you. Finish your answer with one line "done: <what you finished> (<files>)"; jam puts it into the live notes for the others.',
};

// Search first, plus (with two or more AIs) who runs which model and what that means for the lead.
function teamLines(ai) {
  let t = '\nIf a name, model, tool or fact is new to you, search the web before answering; do not guess and do not just say you do not know it.';
  if (S.meta.members.length > 1) {
    const ratings = models.load(), ms = memberModels();
    t += models.roster(S.meta.members, ms, ratings, prettyModel, S.meta.lead) + models.leadNote(ai, S.meta.members, ms, ratings, S.meta.lead);
  }
  return t;
}
// Who builds in a round several AIs answer (lib/live.cjs builderFor): from the latest user message's addressees.
function roundBuilder() {
  const u = [...S.events].reverse().find(e => e.kind === 'user');
  return live.builderFor(u && u.to, S.meta.lead, S.meta.members);
}
// The jam rules (the same every turn) and this round's mode lines (go / discuss / blind: change per turn). A resumed
// session gets the rules in full only when needed (live.needFullRules); otherwise one short line refers to them.
// 2026-12-04: the full rules were 1.0k of jam's 1.9k tokens per turn, and every copy stays in the seat's context.
function framing(ai, mode, short = false) {
  return (short ? `[jam] You are ${meta(ai).name} in the jam; the jam rules from your earlier jam messages still apply (lead: ${S.meta.lead}).` : framingRules(ai, mode)) + framingMode(ai, mode) + '\n';
}
function framingMode(ai, mode) {
  return `${GO_LINES[mode] || ''}${mode !== 'quick' && !mode.startsWith('go') ?'\nOther AIs are answering at the same time: discuss and plan, but do not edit files in this round unless the user explicitly asks you to.' + live.oneBuilderLine(ai, roundBuilder()) + ' Answer from the conversation, board and live notes; read files only to check something nobody has reported yet (every tool call re-sends your whole context).' + (S.meta.members.length > 1 ? ' Add what the others are likely to miss (a disagreement, a correction, a risk, a fact); if you would only agree with or repeat the conversation, reply with just: pass. If you are not the lead, keep it to three short lines unless the user asks you for more.' : '') : ''}${mode === 'blind' ? '\nThis is a BLIND round: the other AIs answer the same question independently right now, and you will see their answers afterwards.' : ''}${S.meta.members.length > 1 && (mode === 'parallel' || (mode === 'quick' && ai === S.meta.lead)) ? (ai === S.meta.lead ? LEAD_DECIDES : '\nOnly the lead starts work: never switch board lines to "| todo" yourself.') : ''}`;
}
// The lead's verdict on a normal round (see GO above): read from the context, released through the board.
const LEAD_DECIDES = '\nYou, the lead, decide from the context whether the user wants work started now, not from keywords ("how did it go" is a question; "push and go" or "sounds good, do it" start work). If yes: write the split onto the board as in a go round (the approved "| hold" lines become "| todo", one line per AI, your own "| doing"); jam starts the others\' new todo lines as soon as they appear, then do your own part and end your line "| done". Never wait or poll for the others inside your turn: end it; jam gives you one check turn once the round\'s tasks are done, and you verify or measure there. A new "| id:" must not be on the board yet. If not, change no board state. If you cannot tell, ask the user in one line.';
function framingRules(ai, mode) {
  const others = S.meta.members.filter(m => m !== ai).map(m => meta(m).name).join(', ') || 'nobody else yet';
  return `[jam] You are ${meta(ai).name} in a jam: one shared terminal conversation between the user and several AIs (also in: ${others}).
You have your full normal tools, MCP servers and instructions, exactly as in your own CLI, and nothing asks for approval. Working folder: ${S.meta.cwd}. Do whatever the task needs; just never wipe drives, system folders or the whole user folder.
Follow your usual instructions (AGENTS.md/CLAUDE.md), but keep any start-of-conversation routine quick and silent: the user wants a fast, fluid conversation.
Think for yourself: disagree with the user or the other AIs when you have reasons, and do not just echo them. Be concise; your reply is shown in a terminal next to the others'.
If you need the user to do something (approve a login, open a link, enter a code, click delete), say exactly what and end your turn: never wait for the user inside a turn, and don't leave background commands running when you finish. The user tells you when it's done.
While you work with tools, keep the user posted like in your own CLI: before each step write one short plain line of text, e.g. "Checking whether the repo is in sync." or "Found it: the label ignores members; fixing that next." The user sees these live; the final reply still sums it up.
Use shell commands for files, folders and programs (e.g. explorer.exe <folder> to open one); no computer use or screen control unless the user asks for it: screenshots cost a lot of tokens.${S.meta.members.length > 1 ? live.leadOnlyLine(ai, S.meta.lead) : ''}${ai === S.meta.lead ? handoff.handoffLine(HANDOFF) : ''}${teamLines(ai)}${S.meta.members.length > 1 && mode !== 'blind' ? live.framingLine(live.liveFile(S.dir)) : ''}`;
}

function fmt(e) {
  if (e.kind === 'user') return `user${e.mode === 'deep' ? ' (deep question, to everyone)' : e.to?.length ? ' → ' + e.to.join(', ') : ''}: ${e.text}${e.images?.length ? '\n' + e.images.map(p => `${p.chip} = ${p.file} (pasted screenshot; open/view the file)`).join('\n') : ''}${e.projects?.length ? '\n' + e.projects.join('\n') : ''}`;
  if (e.kind === 'reply') return `${e.ai}${e.mode === 'blind' ? ' (blind answer)' : e.mode === 'discuss' ? ' (discussion)' : e.mode === 'debate' ? (e.side ? ` (debate, arguing ${e.side})` : ' (debate)') : e.mode === 'recap' ? ' (debate recap)' : ''}: ${e.text}`;
  if (e.kind === 'debate') return `[jam] debate ${e.action === 'start' ? (e.speakers ? `started between ${e.speakers.join(' and ')}: "${e.topic}"` : `started: "${e.topic}" - ${e.for} argues FOR, ${e.against} argues AGAINST`) : e.action === 'moderator' ? `- the user stepped in: ${e.text}` : 'paused'}`;
  if (e.kind === 'member') return `[jam] ${e.ai} ${e.action === 'in' ? 'joined' : 'left'} the jam`;
  if (e.kind === 'decision') return `[jam] decision accepted by the user: ${e.text}`;
  if (e.kind === 'resume' && e.pool) return `[jam] ${e.ai}: you took a pool task; it is your board line marked "(from any …)" and "| doing". Do it now.`;   // pool start: no deps to name
  if (e.kind === 'resume' && !(e.deps || []).length) return `[jam] ${e.ai}: the lock your task waited on is free; your board line is "| doing" now. Do it now.`;   // lock wake (2026-12-05: was told it took a pool task)
  if (e.kind === 'resume') return `[jam] ${e.deps.join(' and ')} finished (see the live notes and the board). ${e.ai}: your task waited on that; do it now.`;
  if (e.kind === 'review') return e.text;
  if (e.kind === 'check') return `[jam] every task on the board is done. ${e.ai}: final check, once. Did everyone do their part, and does the whole thing work together? Check it for real (run it, preview it, test it), not only by reading. Name anything missing or broken as an issue line in the live notes for the AI it belongs to; then tell the user in a few lines what was built and whether it works.`;
  if (e.kind === 'reviewfail') return `[jam] the review of ${e.author}'s commits ${e.range} by ${e.ai} did NOT run (${e.why}): that batch is unreviewed.`;
  if (e.kind === 'lostchange') return `[jam] warning: ${e.file} changed after ${e.owner}'s last edit, but not through a tracked edit (a shell command, a build step, an AI without a pre-edit hook, or the user). ${e.owner}: check that your change is still there.`;
  if (e.kind === 'conflict') return `[jam] warning: ${e.ai} edited ${e.file}, which ${e.claimed ? `${e.owner} was editing in the same turn` : `the board gives to ${e.owner}`}. Check that both changes survived.`;
  return null;
}
const convo = evs => evs.map(fmt).filter(Boolean).join('\n\n');

// Issue lines for this AI written since its last turn (the hook only reaches Claude, and only mid-turn).
// No test command for the project (lib/testgate.cjs): the lead hears it once per project and jam, in its next packet,
// and proposes one to the user. Slow commands (builds) run only in the pre-push hook: say so instead.
let testAsk = '';
function noteTestGate(root) {
  hookDefault(root);
  if (!root || process.env.JAM_AUTOTEST === 'off') return;
  const p = testgate.plan(root);
  if (p.slow) { if (!S.meta.slowSaid) { S.meta.slowSaid = 1; S.saveMeta(); status.log(jl(`    ${p.cmd} is slow: it runs before a push once you turn /hooks on, not after each commit`)); } return; }
  if (p.source !== 'unknown') return;
  const asked = S.meta.testAsked || (S.meta.testAsked = []);
  if (asked.some(r => project.samePath(r, root))) return;
  asked.push(root); S.saveMeta();
  testAsk = testgate.askText(root, p);
  status.log(jl(`    no test gate in ${root}: ${S.meta.lead} will propose one`));
}
function testBlock(ai) {
  if (!testAsk || ai !== S.meta.lead) return '';
  const t = testAsk; testAsk = ''; return t;
}
function issueBlock(ai) {
  const { text } = live.readFrom(live.liveFile(S.dir), S.provider(ai).liveSeen || 0);
  const lines = live.issuesFor(text, ai);
  return lines.length ? `--- issues raised for you in the live notes ---\n${lines.join('\n')}\n` : '';
}
// The lead splits a go round: it sees who has usage left (last checks from usable()), so it does not hand work to an
// AI at 3% (2026-12-03: Gemini was planned in while it was out until Tuesday).
const usageSeen = {};
const creditsSeen = {};   // per CLI: true = on paid credits, false = on the plan (only CLIs that have used credits)
function usageBlock(ai, mode) {
  if (ai !== S.meta.lead || !String(mode || '').startsWith('go')) return '';
  const rows = S.meta.members.filter(a => usageSeen[a]).map(a => `${a} ${usageSeen[a].go ? 'ok' : 'OUT'}${usageSeen[a].line ? ` (${String(usageSeen[a].line).replace(/\s+/g, ' ').trim().slice(0, 80)})` : ''}`);
  return rows.length ? `--- usage (give no task to an AI that is OUT; light tasks to one that is low) ---\n${rows.join(' · ')}\n` : '';
}
function packetFor(ai, mode) {
  const p = S.provider(ai);
  const rel = S.events.filter(e => e.seq > p.lastSeq && !(e.kind === 'reply' && e.ai === ai) && fmt(e));
  // Rules and board only when they changed for this seat (keys committed in sentPacket once the turn went through).
  const rulesKey = live.hashText(framingRules(ai, mode)), board = boardBlock(), boardKey = live.hashText(board);
  const full = live.needFullRules({ sessionId: p.sessionId, key: rulesKey, sentKey: p.rulesKey, sinceFull: p.sinceFull, ctx: p.ctx, prevCtx: p.prevCtx });
  const boardPart = full || boardKey !== p.boardKey ? board : `--- board: unchanged since your last turn (${boardFile()}) ---\n`;
  p.pending = { rulesKey, boardKey, full, handoff: !p.sessionId && !!p.handoff };
  if (!p.sessionId) {
    const recent = S.events.filter(e => fmt(e)).slice(-15);          // fresh session: brief + the last 15 messages
    const state = p.handoff ? `--- your own state before this fresh session (your earlier session ended to save tokens) ---\n${p.handoff}\n` : '';
    return `${framing(ai, mode)}\n--- brief ---\n${S.brief()}\n${board}${state}${usageBlock(ai, mode)}${issueBlock(ai)}${testBlock(ai)}--- conversation so far ---\n${convo(recent)}\n--- end ---\n\nReply now to the user's latest message.`;
  }
  // other seats' replies condensed (live.condenseReply); the user's messages, issues and jam events stay whole
  const log = path.join(S.dir, 'events.ndjson');
  const short = rel.map(e => e.kind === 'reply' && e.ai !== ai && S.meta.members.includes(e.ai) ? { ...e, text: live.condenseReply(e.text, ai, log, 1200, meta(ai).name) } : e);
  return `${framing(ai, mode, !full)}\n${boardPart}${usageBlock(ai, mode)}${issueBlock(ai)}${testBlock(ai)}--- new in the jam since your last turn ---\n${convo(short)}\n--- end ---\n\nReply now to the user's latest message.`;
}
// A turn went through: remember what this seat has seen (rules, board), its context size, and its working state.
function sentPacket(ai, r) {
  const p = S.provider(ai), q = p.pending, u = r.usage || {};
  if (q) { p.rulesKey = q.rulesKey; p.boardKey = q.boardKey; p.sinceFull = q.full ? 0 : (p.sinceFull || 0) + 1; if (q.handoff) delete p.handoff; delete p.pending; }
  if (u.ctx) { p.prevCtx = p.ctx || 0; p.ctx = u.ctx; }
  p.lastEnd = Date.now();
  p.lastState = live.stateLine({ files: r.written || [], text: r.text }).text;
}
// Start a seat fresh: its next turn gets the brief, board, recent messages and its own state line.
function startFresh(ai, why) {
  const p = S.provider(ai);
  if (p.lastState) p.handoff = p.lastState;
  p.sessionId = null; delete p.offered; delete p.ctx; delete p.prevCtx;
  status.log(jl(`    ${ai}: ${why}; its next turn starts a fresh session with the brief, board, recent messages + its state`));
  recordAgreed(ai);
  S.saveMeta();
}
// End of a turn: suggest /fresh when one model call of this seat reads CTX_OFFER+ and nothing of it is open;
// past CTX_AUTO reset it right away (same blockers).
// taskDone: the turn just finished a board task. Then a seat above CTX_TASK starts fresh too, and a running go round
// does not block it (it blocked every reset during chains): its task is done, the others' state is on the board.
function considerFresh(ai, taskDone = false) {
  const p = S.provider(ai);
  const auto = live.autoFresh(p.ctx) || (taskDone && (p.ctx || 0) >= live.CTX_TASK);
  if (!p.sessionId || (!auto && !live.offerFresh(p.ctx, p.offered))) return;
  const block = live.freshBlocker({ board: readBoard(), members: S.meta.members, ai, openIssues: Object.values(openFor(ai)).reduce((a, b) => a + b, 0), goRound: !!goRound && !taskDone });
  if (block) return;                                            // asked again at a later turn end
  const st = p.lastState || '';
  if (st.startsWith('INCOMPLETE')) return;                      // unfinished work stays in its session (codex review)
  if (auto) { startFresh(ai, `reads ${fmtK(p.ctx)} context per model call (auto reset at ${fmtK(taskDone ? live.CTX_TASK : live.CTX_AUTO)}${taskDone ? ' after a finished task' : ''})`); return; }
  p.offered = p.ctx; S.saveMeta();
  status.log(jl(`    ${ai} reads ${fmtK(p.ctx)} context per model call (every tool call re-reads it). /fresh ${ai} starts it fresh with the brief, board, recent messages + its state:`));
  status.log(dim(`      ${st.slice(0, 220) || '(no state line)'}`) + '');
}
// Before a turn: a seat idle longer than its prompt cache lives re-reads its whole context at full price; start it
// fresh instead when nothing of it is open.
function idleCheck(ai) {
  const p = S.provider(ai);
  if (!p.sessionId || !live.idleFresh(cliOf(ai), p.lastEnd, p.ctx)) return;
  if (String(p.lastState || '').startsWith('INCOMPLETE')) return;      // unfinished work stays in its session (codex review)
  if (live.freshBlocker({ board: readBoard(), members: S.meta.members, ai, openIssues: Object.values(openFor(ai)).reduce((a, b) => a + b, 0), goRound: !!goRound })) return;
  startFresh(ai, `idle ${Math.round((Date.now() - p.lastEnd) / 60000)} min with ${fmtK(p.ctx)} context, its prompt cache has expired`);
}

// Spacer lines carry an invisible marker for the glow shader while /vibe glows: scrolled back, the shader still
// finds jam's markers and shows a calm fixed glow instead of switching off. 'off' marks /vibe off. The shader
// paints these cells over with the background, so they never show; outside the glow they are plain blank lines.
function markerLine(kind = 'on') {
  if (!(status.vibe && status.glow !== 'off') && kind === 'on') return '';
  const w = Math.max(10, (process.stdout.columns || 80) - 1);
  const g = 3 + 16 * ((status.preset || 0) & 15);   // first cell (B 252) carries the full preset number
  return `\x1b[48;2;${status.preset || 0};${g};252m \x1b[48;2;0;${g};${kind === 'off' ? 237 : 238}m${' '.repeat(w - 1)}\x1b[0m`;
}
// The same preset cell on every printed line (ui.tagLines): long answers have no spacer for many screens.
ui.setLineTag(() => status.vibe && status.glow !== 'off' ? `\x1b[48;2;${status.preset || 0};${3 + 16 * ((status.preset || 0) & 15)};252m ` : '');

// Windows Terminal OSC 11 changes its default background and repaints the whole shader surface.
// Do not use it as a live audio transport; the footer's single data row carries the signal cheaply.

// The short status lines ("Checking X.") each AI wrote during its turn: shown live in the footer; the answer then
// shows only "▸ N steps" (the full list only when the AI fails, to show how far it got).
const turnSays = {}, turnCalls = {}, turnCmds = {};
// "3 updates · 5 calls · 9 commands": commands only when a call ran several (Codex packs "a; b; c" into one call).
function tally(ai) {
  const n = turnSays[ai]?.length || 0, c = turnCalls[ai] || 0, k = turnCmds[ai] || 0;
  const plural = (x, w) => `${x} ${w}${x === 1 ? '' : 's'}`;
  const open = Object.values(openFor(ai)).reduce((a, b) => a + b, 0);
  return [n && plural(n, 'update'), c && plural(c, 'call'), k > c && plural(k, 'command'), open && `${open} open issue${open > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
}
// Issues raised for an AI and not answered yet (live notes), re-read only when live.md changed size.
let openCache = { size: -1, text: '' };
function openFor(ai) {
  if (!S || S.meta.members.length < 2) return {};
  const f = live.liveFile(S.dir); let size = -1;
  try { size = fs.statSync(f).size; } catch { return {}; }
  if (size !== openCache.size) openCache = { size, text: live.readFrom(f, 0).text };
  return live.openIssues(openCache.text, ai);
}
const sayBlock = (ai, says) => says.map(s => `   ${rgb(meta(ai).color, '▸')} ${dim(s)}`).join('\n');

function printAnswer(ai, text, label) {
  status.log(markerLine());
  const u = lastUsage[ai];
  const tok = u ? ` · ${fmtK(real(u))} tokens (${fmtK(Math.max(0, u.in - u.cached))} new in · ${fmtK(u.out)} out)` : '';
  status.log(` ${rgb(meta(ai).color, '●')} ${bold(tag(ai))}  ${dim(modelOf(ai) + (label ? ' · ' + label : '') + tok)}`);
  // The steps were shown live; the answer only counts them: status lines written and tool calls made (an AI that
  // batches 20 reads behind one status line shows "1 update · 20 calls", not "1 step").
  const t = tally(ai);
  if (t) status.log(`   ${rgb(meta(ai).color, '▸')} ${dim(t)}`);
  delete turnSays[ai]; delete turnCalls[ai]; delete turnCmds[ai];
  status.log('');
  const m = markerLine();
  const body = ui.render(text.trim());
  status.log(m ? body.split('\n').map(l => l.trim() ? l : m).join('\n') : body);   // paragraph gaps carry markers too
}

// One AI turn with live activity in the footer. handles: an array or Set that esc-to-stop cancels.
async function runJob(j, { hold = false, handles }) {
  status.start(j.ai, j.effort ? { ...meta(j.ai), label: `${meta(j.ai).label} · ${j.effort}` } : meta(j.ai));
  const bar = rgb(meta(j.ai).color, '│');
  let lastAt = Date.now(), lastLine = 'started';
  const says = turnSays[j.ai] = [];
  turnCalls[j.ai] = 0; turnCmds[j.ai] = 0;
  // live.md: start, each status line, each file the AI starts writing, and the end (blind rounds stay private)
  const logLive = j.live !== false && S.meta.members.length > 1, written = new Set(), edited = new Set();
  const note = (state, summary, files) => { if (logLive) live.append(S.dir, { ai: j.ai, state, summary, files }); };
  note('working', j.task ? `started on: ${j.task}` : 'started a turn');
  // Issue hook (lib/issuehook.cjs, Claude only): it reads live.md from the offset at turn start.
  const liveF = live.liveFile(S.dir), liveAt = live.readFrom(liveF, Infinity).size;
  if (logLive) try { fs.writeFileSync(liveF + '.' + j.ai + '.seen', String(liveAt)); } catch {}
  const t0 = Date.now(), rawSt = {};
  actLog(j.ai, { k: 'start', text: j.task ? String(j.task).replace(/\s+/g, ' ').slice(0, 200) : (j.effort ? `effort ${j.effort}` : '') });
  const headBefore = S.project ? review.head(S.project.root) : '';   // auto-review (lead's commits) + lost-change rebaseline
  const tot = S.provider(j.ai).usageTotal;                       // codex: session totals after its last turn
  let rawSeen = false, stalled = false;                          // stall: the CLI sent nothing at all since the turn began
  const h = runTurn(j.ai, j.prompt, { sessionId: j.sessionId, cwd: S.meta.cwd, effort: j.effort, images: j.images,
    base: tot && tot.id === j.sessionId ? tot : null,
    env: { JAM_LIVE: logLive ? liveF : '', JAM_AI: j.ai, JAM_SESSION: S.dir }, onRaw: e => { rawSeen = true; for (const x of actlog.describe(cliOf(j.ai), e, rawSt)) { actLog(j.ai, x); adoptProject(x); claimEdits(j.ai, x, edited); } }, onEvent: ev => {
    lastAt = Date.now();
    if (ev.kind === 'say') {
      const t = ev.text.trim();
      lastLine = t.split('\n')[0];
      if (!t.includes('\n') && t.length <= 160) {                  // a status line: live in the footer, kept for the answer
        says.push(t);
        note('working', t);
        status.counts(j.ai, tally(j.ai));
        status.activity(j.ai, '');                                   // a new status line: the old step is over
        if (!status.say(j.ai, t)) status.log(`  ${bar} ${rgb(meta(j.ai).color, j.ai.padEnd(7) + '▸')} ${t}`);   // no footer: inline
        return;
      }
      // a real message mid-turn (e.g. "open this link, enter code X"): it can't wait for the answer, show it now
      status.log(`  ${bar} ${bold(tag(j.ai))} ${dim('(while working)')}`);
      status.log(ui.render(t).split('\n').map(l => `  ${bar} ${l}`).join('\n'));
      return;
    }
    lastLine = ev.text;
    turnCalls[j.ai]++; turnCmds[j.ai] += ev.cmds || 1;
    status.counts(j.ai, tally(j.ai));                               // live counter next to the AI's name
    const wrote = watchWrite(j.ai, ev.text);
    if (wrote && !written.has(wrote)) { written.add(wrote); note('working', 'editing', [wrote]); }
    if (!status.activity(j.ai, ev.text)) status.log(`  ${bar} ${dim(j.ai.padEnd(7) + ev.text)}`);   // tool steps: footer only
  } });
  // Quiet for a minute: say so, so a turn that waits on something (or hangs) never looks like nothing is happening.
  const quiet = setInterval(() => {
    const m = Math.floor((Date.now() - lastAt) / 60000);
    if (m >= 1 && (Date.now() - lastAt) % 60000 < 15000) status.log(jl(`  ${j.ai} still working, quiet for ${m} min · last: ${lastLine.slice(0, 70)} · esc stops`));
    // Not one line from the CLI in STALL_MS (2026-12-03: opencode hung twice for 10+ min on a wedged background server):
    // stop the turn and say so, instead of waiting until the user notices.
    if (!rawSeen && !stalled && Date.now() - t0 > STALL_MS) { stalled = true; h.cancel(); }
  }, 15000);
  if (handles.add) handles.add(h); else handles.push(h);
  let r = await h.promise;
  clearInterval(quiet);
  if (stalled) {
    r = { ...r, ok: false, cancelled: false, error: `no output for ${Math.round(STALL_MS / 60000)} min, turn stopped` };
    status.log(`  ${rgb([230, 170, 80], '!')} ${dim(`${j.ai} sent nothing for ${Math.round(STALL_MS / 60000)} min; stopped its turn`)}`);
    const fix = resetBackend(j.ai);                                  // opencode: its shared background server is the usual cause
    if (fix) status.log(dim(`    ${fix}; the next turn starts a fresh one`));
  }
  if (handles.delete) handles.delete(h);
  noteModel(j.ai, r);
  addTokens(j.ai, r.usage);
  // Lost-change check (lib/claims.cjs): files others edited that changed since without a tracked edit; then this
  // AI's own edits are recorded and its claims end with its turn.
  try {
    const busy = Object.entries(lanes).filter(([a, l]) => l.busy && a !== j.ai).map(([a]) => a);
    for (const c of claims.afterTurn(S.dir, j.ai, [...edited], { cwd: S.meta.cwd, busy, rebaseline: !!headBefore && review.head(S.project.root) !== headBefore })) {
      status.log(`  ${rgb([230, 170, 80], '!')} ${dim(`${path.basename(c.file)} changed after ${c.owner}'s last edit, without a tracked edit`)}`);
      S.add({ kind: 'lostchange', file: c.file, owner: c.owner, ai: j.ai });
    }
  } catch (e) {                                                    // 2026-12-03 review: this failed silently
    status.log(dim(`  lost-change check and edit tracking skipped this turn: ${e.message}`));
    S.add({ kind: 'lostchange-error', ai: j.ai, error: e.message });
  }
  if (headBefore && r.ok && j.ai === S.meta.lead) autoReview(j.ai, headBefore).catch(() => {});
  if (r.sessionUsage && r.sessionId) S.provider(j.ai).usageTotal = { id: r.sessionId, ...r.sessionUsage };
  actLog(j.ai, { k: 'end', ms: Date.now() - t0, ok: r.ok, cancelled: !!r.cancelled, usage: r.usage, calls: turnCalls[j.ai] || 0 });
  // Issues from here on go into its next prompt. Claude's hook already delivered what it read mid-turn (its mark),
  // so only later lines are repeated; the others get everything written since their turn started.
  if (j.live !== false) {
    let seen = liveAt;
    if (cliOf(j.ai) === 'claude') try { seen = Math.max(liveAt, Number(fs.readFileSync(`${liveF}.${j.ai}.seen`, 'utf8')) || 0); } catch {}
    S.provider(j.ai).liveSeen = seen;
  }
  const lines = String(r.text || '').split('\n').map(l => l.replace(/^[#>*\s-]+/, '').replace(/\*\*/g, '').trim());
  const gist = (lines.map(l => /^done:\s*(.+)$/i.exec(l)).filter(Boolean).pop() || [])[1] || lines.find(Boolean);   // its own "done:" line, else the first line
  note(r.ok ? 'done' : r.cancelled ? 'stopped' : 'failed', r.ok ? gist || 'answered' : r.error || '', [...written]);
  status.set(j.ai, r.ok ? (hold ? 'held' : 'done') : r.cancelled ? 'stopped' : 'failed');
  if (!r.ok && turnSays[j.ai]?.length) { status.log(jl(`  ${j.ai} got this far:`) + '\n' + sayBlock(j.ai, turnSays[j.ai])); delete turnSays[j.ai]; }   // no answer: still show its steps
  r.written = [...written];                                        // files it wrote this turn (its state line)
  if (!hold && r.ok && j.onDone) j.onDone(r);
  if (!r.ok && !r.cancelled) {
    if (r.limited) {
      usageMark(j.ai, r.error);
      if (j.ai === S.meta.lead) autoLead('the lead ran out of usage');   // pick an available lead at once
      status.log(`  ${rgb([230, 150, 70], '✗')} ${tag(j.ai)} ${rgb([230, 150, 70], 'ran out of usage and will not answer')} ${dim('· ' + r.error)}`);
      status.log(jl(`    /out ${j.ai}, or wait for the reset and send it again`));
    } else status.log(`  ${rgb([200, 120, 90], '✗')} ${tag(j.ai)} ${dim(r.error)}`);
  }
  return { ...j, r };
}

// Run several turns in parallel with live activity, the equalizer and esc-to-stop.
async function runMany(jobs, { hold = false, hint = '' } = {}) {
  const handles = [];
  let stopped = false;
  status.hint = hint;
  const off = ui.workInput({ labelFor, history, onPasteImage, onCancel: () => { if (!stopped) { stopped = true; handles.forEach(h => h.cancel()); status.note = 'stopping…'; status.draw(); } },
    onImmediate: line => { status.log(dim(`  › ${line}   (now)`)); Promise.resolve(handle(line)).catch(e => status.log(dim(`  command failed: ${e.message}`))); } });
  const results = await Promise.all(jobs.map(j => runJob(j, { hold, handles })));
  off();
  status.stop();
  if (stopped) console.log(dim('  stopped.'));
  return results;
}

async function usable(ais) {
  const checks = await Promise.all(ais.map(async ai => [ai, await usageCheck(ai)]));
  for (const [ai, u] of checks) usageSeen[ai] = { go: u.go, line: u.line || '', at: Date.now() };
  for (const [ai, u] of checks) if (!u.go) status.log(`  ${rgb([230, 150, 70], '✗')} ${tag(ai)} ${rgb([230, 150, 70], 'is out of usage and will not answer')} ${dim(u.line ? '· ' + u.line : '')}`);
  // Paid credits (usage.cjs credits <ai> on): say when a CLI moves from its plan onto credits and back, once per CLI.
  for (const [ai, u] of checks) {
    const cli = cliOf(ai), now = !!u.credits;
    if (!u.go || creditsSeen[cli] === now || (creditsSeen[cli] === undefined && !now)) { if (u.go) creditsSeen[cli] = now; continue; }
    creditsSeen[cli] = now;
    status.log(now ? `  ${rgb([240, 200, 80], '$')} ${tag(ai)} ${rgb([240, 200, 80], 'plan limit reached: now using your paid credits')} ${dim('· ' + u.line.replace(/^on credits · /, ''))}`
      : `  ${rgb([120, 200, 120], '✓')} ${tag(ai)} ${rgb([120, 200, 120], 'back on your plan (free within the subscription)')} ${dim('· ' + u.line.replace(/^on plan · /, ''))}`);
  }
  return checks.filter(([, u]) => u.go).map(([ai]) => ai);
}

// ---- quick: lead, @name or @all --------------------------------------------------------------
// Reasoning effort per turn (agreed 2026-11-30, a one-session trial): Codex burns ~9x Claude's output on hidden
// reasoning, also for "yep, we're back". Plain chat to Codex runs low; work words or a leading ! keep its configured
// effort (medium); /deep, /debate, blind rounds and recaps never pass an override. The status line shows "low".
const LOW_EFFORT = { codex: 'low', gemini: 'low', copilot: 'low' };   // opencode: no effort flag
const WORK = /\b(go|build|fix|implement|commit|push|do it|start|write|refactor|debug|test)\b/i;
const effortFor = (ai, text, think) => (!think && LOW_EFFORT[ai] && !WORK.test(text)) ? LOW_EFFORT[ai] : undefined;

// Lanes: every AI has its own queue, so a message to a free AI starts at once while another AI keeps working.
// Messages that pile up for a busy AI go out together as its next turn. One footer/esc for all running lanes;
// /commands (deep, debate, ...) wait until every lane is idle.
const lanes = {};
const lane = ai => (lanes[ai] ||= { busy: false, pending: [] });
const lanesBusy = () => Object.values(lanes).some(l => l.busy);
let work = null;                                                   // { off, handles, stopped } while any lane runs
function workStart() {
  if (work) return;
  const w = work = { handles: new Set(), stopped: false };
  w.off = ui.workInput({ labelFor, history, onPasteImage, onCancel: () => {
    if (w.stopped) return;
    w.stopped = true;
    for (const [ai, l] of Object.entries(lanes)) {                 // a queued review dropped by esc: on record as not run
      for (const b of l.pending) if (b.review) S.add({ kind: 'reviewfail', ai, author: b.review.author, range: b.review.range, why: 'stopped before it started' });
      l.pending.length = 0;
    }
    w.handles.forEach(h => h.cancel()); status.note = 'stopping…'; status.draw();
  }, onImmediate: line => {
    status.log(dim(`  › ${line}   (now)`));
    Promise.resolve(handle(line)).catch(e => status.log(dim(`  command failed: ${e.message}`)));
  } });
}
let lastStatus = '';
function workEnd() {
  if (!work || lanesBusy()) return;
  const w = work; work = null;
  w.off(); status.stop();
  if (w.stopped) console.log(dim('  stopped.'));
  // What the board holds now, from the board file (2026-12-05, the user: "its hard to see if theres an active task on
  // the board"): running, waiting, ready, parked; "nothing starts until you approve" when no chain is left.
  try {
    const s = live.boardStatus(readBoard(), S.meta.members), full = s && `${s}${pendingReview ? ' · a review waits for the pool' : ''}`;
    if (full) console.log(dim(`  ${full}`));
    // also in the live notes, when it changed: the other seats cannot see the terminal (opencode)
    if (full && full !== lastStatus) live.append(S.dir, { ai: 'jam', state: 'status', summary: full.replace(/^board: /, '') });
    lastStatus = full || lastStatus;
  } catch {}
}

// ---- board: who does what --------------------------------------------------------------------
// One small file per jam (session folder). The AIs keep it themselves; jam puts it into every prompt, staggers
// "go" rounds around it and warns when an AI edits a file the board gives to another. Line format:
//   - claude: <task> | files: lib/a.cjs, shader/b.hlsl | doing
const boardFile = () => path.join(S.dir, 'board.md');
const readBoard = () => { try { return fs.readFileSync(boardFile(), 'utf8').trim(); } catch { return ''; } };
const boardMtime = () => { try { return fs.statSync(boardFile()).mtimeMs; } catch { return 0; } };
const BOARD_STATES = 'line ends: todo = ready, jam starts it once its AFTER deps are done; hold = parked, starts only when the user says go (use it for resets and for plans the user has not approved); doing = jam writes it when the AI starts; done = finished, releases the next; "| lock: <name>" before the state = one task per lock at a time; "| id: x" names a task, "AFTER #x" waits for it; "- any(strong): …" = a pool task for the first free seat of that level';
const boardBlock = () => { const b = live.boardForPrompt(readBoard()); return `--- board (${boardFile()}; ${BOARD_STATES}) ---\n${b || '(empty)'}\n`; };
const warned = new Set();
function watchWrite(ai, text) {                                    // returns the written file (for live.md), or null
  const w = live.writtenFile(text);                                 // also agy's write_file / replace_file_content
  if (!w) return null;
  const file = path.basename(w).toLowerCase();
  if (cliOf(ai) === 'claude' && process.env.JAM_CLAIMS !== 'off') return w;   // its hook refuses such edits (lib/claimhook.cjs)
  const owner = live.conflictOwner(readBoard(), S.meta.members, ai, file);   // tasks waiting AFTER ai don't count
  if (!owner || warned.has(ai + '|' + file)) return w;
  warned.add(ai + '|' + file);
  status.log(`  ${rgb([230, 170, 80], '!')} ${dim(`${ai} is editing ${file}, which the board gives to ${owner}`)}`);
  S.add({ kind: 'conflict', ai, file, owner });
  return w;
}
// File claims (lib/claims.cjs) from the activity log's full paths. Claude's hook refuses edits to files others hold
// and claims the rest itself; for the other AIs jam claims a file at their first edit and warns when they edit one
// another AI claimed this turn (the board's owners are warned about in watchWrite).
function claimEdits(ai, entry, edited) {
  for (const p of project.editedPaths(entry)) {
    const h = claims.holder(S.dir, { board: readBoard(), members: S.meta.members, ai, file: p, cwd: S.meta.cwd });
    if (cliOf(ai) === 'claude' && h && process.env.JAM_CLAIMS !== 'off') continue;   // refused by its hook: not an edit
    edited.add(p);
    if (!h) { try { claims.claim(S.dir, ai, p, S.meta.cwd); } catch (e) { status.log(dim(`  claim of ${path.basename(p)} skipped: ${e.message}`)); } continue; }
    const file = path.basename(p).toLowerCase();
    if (h.why !== 'claim' || warned.has(ai + '|' + file)) continue;
    warned.add(ai + '|' + file);
    status.log(`  ${rgb([230, 170, 80], '!')} ${dim(`${ai} is editing ${file}, which ${h.owner} edited this turn`)}`);
    S.add({ kind: 'conflict', ai, file, owner: h.owner, claimed: true });
  }
}
function waitBoard(since, ms) {                                    // resolves when the board changes, or after ms
  return new Promise(resolve => {
    const t0 = Date.now();
    const t = setInterval(() => { if (boardMtime() > since || Date.now() - t0 > ms) { clearInterval(t); resolve(boardMtime() > since); } }, 500);
  });
}

async function quick(targets, text, { think = false, images = [] } = {}) {
  workStart();                                    // footer (and the glow's data row) back at once, not after the
  const asked = targets;
  targets = await usable(targets);                // ~0.5-1 s usage check: the glow used to freeze right after Enter
  if (!targets.length) {                          // nobody can answer: say so loudly and keep the message (resume shows it)
    S.add({ kind: 'user', text, to: asked, mode: 'unanswered', ...projectHints(text), ...(images.length ? { images } : {}) });
    status.log(`  ${rgb([230, 150, 70], 'nobody can answer right now')} ${dim('· your message is saved; send it again once usage is back (or /in another AI)')}`);
    workEnd(); return;
  }
  const ev = S.add({ kind: 'user', text, to: targets, mode: 'quick', ...projectHints(text), ...(images.length ? { images } : {}) });
  const mode = targets.length > 1 ? (isGo(text) ? 'go' : 'parallel') : 'quick';
  // "go" wakes parked tasks: every "| hold" becomes "| todo", and the board round starts the ready ones (the AIs this
  // message goes to get it as their own turn anyway, so they are not started a second time).
  if (isGo(text)) {
    const b0 = readBoard(), b1 = live.armHolds(b0);
    if (b1 !== b0) {
      try { fs.writeFileSync(boardFile(), b1 + '\n'); } catch {}
      status.log(jl('    go: the parked board tasks are ready now'));
      if (mode !== 'go') {
        const r = newRound('board', ev.seq), W = live.waits(b1, S.meta.members);
        for (const a of W.keys()) if (!targets.includes(a)) r.held.add(a);
        r.multi = true;
        setImmediate(resumeWaiting);
      }
    }
  }
  const enqueue = (ai, m) => {
    const l = lane(ai);
    l.pending.push({ ev, text, think, images, mode: m });
    if (l.busy) status.log(jl(`    queued for ${ai}: it is still working; it gets this as its next turn`));
    else runLane(ai);
  };
  if (mode === 'go') {
    newRound('go', ev.seq);
    // Staggered go: the lead writes the split onto the board first; the others start once it is there (max 90 s),
    // so two AIs never both grab the same task again.
    const lead = targets.includes(S.meta.lead) ? S.meta.lead : targets[0];
    const rest = targets.filter(a => a !== lead), since = boardMtime();
    enqueue(lead, 'go-lead');
    if (rest.length) {
      status.log(jl(`    ${lead} writes the split onto the board first; ${rest.join(', ')} start${rest.length > 1 ? '' : 's'} as soon as it is there`));
      waitBoard(since, 90000).then(ok => {
        if (!ok) status.log(jl(`    no board update from ${lead} after 90 s; starting ${rest.join(', ')} anyway`));
        launchRest(rest, enqueue);
      });
      goRound.multi = true;                                          // several AIs share the work: final check at the end
    }
    return;
  }
  for (const ai of targets) enqueue(ai, mode);
  // also when the message goes to the lead alone (2026-12-05 mixed run: "…go" to claude only released the pool and nothing started)
  if ((mode === 'parallel' || mode === 'quick') && targets.includes(S.meta.lead) && S.meta.members.length > 1) watchRelease(S.meta.lead, ev, enqueue);
}
// Start the others' board tasks once the lead's split is there (go round, or the lead's release in a normal round).
const dupWarned = new Set();
function launchRest(rest, enqueue) {
  // AFTER tasks whose deps are not done yet are held, not started: no wasted "waiting" turn
  const board = readBoard(), W = live.waits(board, S.meta.members);
  // A reused "| id:" never counts as done (live.idsDone); tell the lead once so it renames the new line.
  const open = live.boardLines(board).filter(b => b.state !== 'done').map(b => b.text);
  const matters = id => open.some(l => live.idDeps(l).includes(id) || live.idOf(l) === id);   // old finished duplicates are harmless
  for (const id of live.dupIds(board)) if (matters(id) && !dupWarned.has(id)) {
    dupWarned.add(id);
    live.append(S.dir, { ai: 'jam', state: `issue → ${S.meta.lead}`, summary: `#${id} is on more than one board line, so "AFTER #${id}" never counts as done; give the new line an id no other line has` });
  }
  const held = live.heldAtLaunch(W, rest, live.doneOnBoard(board, S.meta.members), board, S.meta.members);
  for (const ai of held) goRound.held.add(ai);
  if (held.length) status.log(jl('    ' + held.map(a => a + ' waits for ' + W.get(a).join(' and ')).join('; ') + '; jam starts it once that is done'));
  warnParked(board, held);
  for (const ai of rest) if (!held.includes(ai)) {
    const b0 = readBoard(), owner = live.lockedBy(b0, S.meta.members, ai, seatBusy);
    if (live.nextTask(b0, ai, S.meta.members) < 0 && live.claimPool(b0, S.meta.members, ai, seatLevel())) { status.log(jl(`    ${ai} has no task of its own: it takes one from the pool`)); continue; }   // fillPool below
    if (live.nextTask(b0, ai, S.meta.members) < 0 && live.hasTodo(b0, ai)) { goRound.held.add(ai); status.log(jl(`    ${ai} waits: its task's AFTER #id is not done yet`)); continue; }   // one task per lock at a time
    if (owner) { goRound.held.add(ai); status.log(jl(`    ${ai} waits for the ${lockName(b0, ai)} lock (${owner} has it)`)); continue; }
    try { const b1 = live.markDoing(b0, ai, S.meta.members); if (b1 !== b0) fs.writeFileSync(boardFile(), b1 + '\n'); } catch {}
    enqueue(ai, 'go-follow');
  }
  setImmediate(() => fillPool().catch(() => {}));
}
// The lead's verdict in a normal round (LEAD_DECIDES): todo lines for other seats that were not on the board when the
// message came in mean "start". jam starts them at once, while the lead still works on its own part; no new todo
// line by the end of its turn means nothing starts. Read from the board file, not from what the AIs say.
function watchRelease(lead, ev, enqueue) {
  const before = new Set(live.todoLines(readBoard(), lead));
  let seen = boardMtime();
  const t = setInterval(() => {
    const m = boardMtime();
    if (m !== seen) {
      seen = m;
      const board = readBoard(), fresh = live.todoLines(board, lead).filter(l => !before.has(l));
      if (fresh.length) {
        clearInterval(t);
        if (work?.stopped) return;
        // only the owners of the lines just released (claude2 review: an old todo of another seat must not ride along)
        const owners = new Set(fresh.map(l => (/^\s*-\s*\[?\s*(\w+)/.exec(l) || [])[1]?.toLowerCase()));
        const rest = S.meta.members.filter(a => a !== lead && owners.has(a));
        const pool = fresh.some(l => /^\s*-\s*any\b/i.test(l));
        const r = newRound('go', ev.seq);
        r.releasedBy = lead; r.multi = true;
        const who = [...rest, ...(pool ? ['the pool'] : [])].join(', ') || 'the board tasks';
        status.log(jl(`    ${lead} released work: starting ${who}`));
        // in the live notes too, so any seat (or a review) can measure the start delay from the files (opencode)
        live.append(S.dir, { ai: 'jam', state: 'released', summary: `${lead} released ${fresh.length} line${fresh.length > 1 ? 's' : ''}, starting ${who}` });
        launchRest(rest, enqueue);
        return;
      }
    }
    if (!seatBusy(lead)) clearInterval(t);                           // its turn ended without a release: nothing starts
  }, 1000);
  t.unref?.();
}

// Chains: an AI whose board line says "AFTER x and y" ended its turn waiting; once x and y have finished (later than
// it), it gets one more go turn. One go round at a time; a new go starts a new round.
let goRound = null;
// A round: the board's AFTER chains are carried out until every task is done. Started by "go", or (2026-12-04,
// TouchDesigner) by a hand-over: the builder of a plain round wrote "codex: AFTER claude, the control panel" onto the
// board and nobody ran it, because only go rounds did. Now the board drives the work, whatever the message was.
function newRound(kind, seq) {
  if (pendingReview) setImmediate(() => runPendingReview('a new round starts'));   // a review never outlives its round
  if (goRound?.watch) clearInterval(goRound.watch);
  goRound = { kind, seq, starts: {}, ends: {}, finished: {}, held: new Set(), multi: false, checked: false };
  // A "| done" on the board releases waiting AIs at once, not only when a turn ends (2026-12-01: codex, AFTER
  // claude, sat held while claude's line already said done, because claude's turn was still running).
  let seenBoard = boardMtime(); const round = goRound, born = Date.now();
  round.watch = setInterval(() => {
    if (goRound !== round || Date.now() - born > 3600000) return clearInterval(round.watch);
    const m = boardMtime();
    if (m !== seenBoard) { seenBoard = m; resumeWaiting(); }
  }, 2000);
  return goRound;
}
const othersBusy = ai => S.meta.members.some(m => m !== ai && (lane(m).busy || lane(m).pending.length > 0));
// After a plain round: the board changed since the user's message and has AFTER tasks open, so someone handed work
// over. Start a board round once per user message (a task that keeps failing does not loop).
function boardHandover(ai, turnOk) {
  const u = [...S.events].reverse().find(e => e.kind === 'user');
  if (!u || (goRound && goRound.seq === u.seq) || othersBusy(ai)) return;
  if (!(boardMtime() > Date.parse(u.ts))) return;
  const board = readBoard(), W = live.waits(board, S.meta.members);
  if (!W.size) return;
  const r = newRound('board', u.seq);
  for (const a of W.keys()) r.held.add(a);
  // No finish from the turn itself: only the builder's "| done" on the board releases the others (2026-12-04: the
  // turn ended while TouchDesigner was down and the task was not done, and codex and copilot started on nothing).
  void turnOk;
  r.multi = true;
  status.log(jl(`    the board hands work over: ${[...W].map(([a, d]) => `${a} after ${d.join(' and ')}`).join('; ')}`));
}
// When every task of a shared round is done, the lead checks the whole once: did everyone do their part, does it work.
function finalCheck() {
  const r = goRound, lead = S.meta.lead;
  if (!r || !r.multi || r.checked || work?.stopped || !lead || !S.meta.members.includes(lead)) return;
  if (S.meta.members.some(m => lane(m).busy || lane(m).pending.length > 0)) return;
  const board = readBoard();
  // Finished = nothing of the round can still run: no "| doing", no seat with a ready line, no open pool line.
  // Parked lines and old todos waiting on parked work do not count (opencode, 2026-12-05: four parked Unreal lines
  // kept this check from ever firing, so "end your turn, jam reports back" was a dead end). Something must have run
  // in this round (2026-12-04: a board of holds alone triggered the check).
  if (!Object.keys(r.starts).length) return;
  if (live.boardLines(board).some(b => b.state === 'doing')) return;
  if (S.meta.members.some(a => live.nextTask(board, a, S.meta.members) >= 0) || poolOpen(board)) return;
  r.checked = true;
  const ev = S.add({ kind: 'check', ai: lead });
  status.log(jl(`    every task on the board is done; ${lead} checks the whole`));
  lane(lead).pending.push({ ev, text: 'check', think: false, images: [], mode: 'quick' });
  runLane(lead);
}
// The lock a held AI's next task waits for (for the log line).
const NL = String.fromCharCode(10), lockName = (board, ai) => { const i = live.nextTask(board, ai, S.meta.members); return (i >= 0 && live.lockOf(String(board).split(NL)[i])) || 'its'; };
// A held AI whose dep has a leftover parked line above the current plan never starts: say which line and what to do.
function warnParked(board, held) {
  for (const ai of held) for (const l of live.parkedBlockers(board, S.meta.members, ai))
    status.log(`  ${rgb([230, 170, 80], '!')} ${dim(`${ai} is blocked by an old parked line ("${l}"); go does not wake lines above the last done one: mark it "| done" or delete it`)}`);
}
const seatBusy = a => lane(a).busy || lane(a).pending.length > 0;
// A "| doing" whose seat is idle (Ctrl-C, crash, hand edit) goes back to hold: it frees its lock and its followers.
function parkStale(why) {
  try {
    const b0 = readBoard(), r = live.parkIdleDoing(b0, S.meta.members, why === 'start' ? () => false : seatBusy);
    if (!r.ais.length) return;
    fs.writeFileSync(boardFile(), r.board + NL);
    status.log(jl(`    ${r.ais.join(', ')}: "| doing" without a running turn${why === 'start' ? ' (left from the last jam)' : ''} is parked (hold); go resumes it`));
  } catch {}
}
// Pool (scale step 3): free seats take "- any(<level>): …" lines. A seat is free when it does not work and has no
// open task of its own; jam checks its usage first, then claims the line on the board (one process: no two seats get
// the same line) and starts it like any board task.
const seatLevel = () => { let rt = {}; try { rt = models.load(); } catch {} const ms = memberModels(); return a => models.levelOf(rt, ms[a]); };
let filling = false;
// A review that came while pool lines were open waits until the pool is empty (2026-12-05 pool test 1: the review
// took claude2 away from the pool and the parallel run became a queue).
let pendingReview = null, pendingTimer = null;
const poolOpen = board => /^\s*-\s*any\s*(?:\([^)]*\))?\s*:.*\|\s*todo\s*$/im.test(board);
// Runs the waiting review once (pool empty, 10 min passed, or a new go round); force: it is not deferred again.
function runPendingReview(why) {
  if (!pendingReview || work?.stopped) return;
  const [author, from, tried, tests] = pendingReview; pendingReview = null;
  clearTimeout(pendingTimer); pendingTimer = null;   // the old 10-min timer must not run a later waiting review early
  status.log(jl(`    ${why}: the review that waited runs now`));
  autoReview(author, from, tried, tests, true).catch(() => {});
}
async function fillPool() {
  if (!goRound || work?.stopped || filling) return;
  if (!poolOpen(readBoard())) { runPendingReview('the pool is empty'); return; }
  filling = true;
  try {
    const board = readBoard();
    // The lead integrates (review, merge, commit) and takes no pool work, unless an open line needs a level no other
    // seat has (claude2 review of 9ed6106: lead + haiku and an any(strong) line deadlocked the pool and the review).
    const level = seatLevel(), need = { light: 1, medium: 2, strong: 3 };
    // only seats that can work count: one last seen out of usage cannot take the line (claude2 review of 42cc6c4)
    const others = Math.max(0, ...S.meta.members.filter(a => a !== S.meta.lead && usageSeen[a]?.go !== false).map(level));
    const leadNeeded = [...board.matchAll(/^\s*-\s*any\s*(?:\(\s*(\w+)\s*\))?\s*:.*\|\s*todo\s*$/gim)].some(m => (need[(m[1] || '').toLowerCase()] || 0) > others);
    const free = S.meta.members.filter(a => (a !== S.meta.lead || leadNeeded) && !seatBusy(a) && !goRound.held.has(a) && live.nextTask(board, a, S.meta.members) < 0 && !live.hasDoing(board, a));
    if (!free.length) return;
    for (const ai of await usable(free)) {
      if (seatBusy(ai) || work?.stopped) continue;
      const b0 = readBoard(), c = live.claimPool(b0, S.meta.members, ai, level, seatBusy);
      if (!c) continue;
      try { fs.writeFileSync(boardFile(), c.board + NL); } catch { continue; }
      goRound.starts[ai] = Date.now();
      const ev = S.add({ kind: 'resume', ai, deps: [], pool: true });
      status.log(jl(`    ${ai} takes a pool task: ${c.board.split(NL)[c.line].replace(/^\s*-\s*/, '').slice(0, 70)}`));
      lane(ai).pending.push({ ev, text: 'go', think: false, images: [], mode: 'go-follow' });
      runLane(ai);
    }
  } finally { filling = false; }
}
function resumeWaiting() {
  if (!goRound || work?.stopped) return;
  parkStale('resume');
  const board = readBoard();
  const ready = live.readyToResume(live.waits(board, S.meta.members), { ...goRound, boardDone: live.doneOnBoard(board, S.meta.members), board, members: S.meta.members },
    a => lane(a).busy || lane(a).pending.length > 0);
  for (const { ai, deps } of ready) {
    // Re-read per AI: one started above may just have taken the lock this one needs (its line is "| doing" now).
    const bNow = readBoard();
    if (live.lockedBy(bNow, S.meta.members, ai, seatBusy)) { goRound.held.add(ai); continue; }
    if (live.nextTask(bNow, ai, S.meta.members) < 0 && live.hasTodo(bNow, ai)) { goRound.held.add(ai); continue; }   // waits on an #id
    // nothing left to do (2026-12-05: haiku, held on the mx3 lock, was woken after its L4 line was done)
    if (live.nextTask(bNow, ai, S.meta.members) < 0) { goRound.held.delete(ai); continue; }
    // A dep released by its "| done" board line counts as finished now; its turn ending later is not a second
    // finish (2026-12-01: codex was released twice, once by claude's board line and again by claude's turn end).
    const now = Date.now();
    for (const d of deps) if (!(goRound.finished[d] >= (goRound.starts[d] || 0))) goRound.finished[d] = now - 1;
    goRound.held.delete(ai); goRound.starts[ai] = now;              // one start per finish, even if this turn fails
    const ev = S.add({ kind: 'resume', ai, deps });
    try { const b0 = readBoard(), b1 = live.markDoing(b0, ai, S.meta.members); if (b1 !== b0) fs.writeFileSync(boardFile(), b1 + '\n'); } catch {}   // jam writes doing
    status.log(jl(deps.length ? `    ${deps.join(' and ')} finished; ${ai} picks up its task now` : `    the lock is free; ${ai} picks up its task now`));
    lane(ai).pending.push({ ev, text: 'go', think: false, images: [], mode: 'go-follow' });
    runLane(ai);
  }
  // A seat whose next task waits on "AFTER #id" is not in the AFTER-name map, so the pass above never wakes it
  // (2026-12-05 pool test: haiku's "AFTER #pa and #pb" check sat idle after both were done). Start it here.
  for (const ai of S.meta.members) {
    if (seatBusy(ai) || work?.stopped) continue;
    const b0 = readBoard();
    if (live.idReady(b0, S.meta.members, ai) < 0 || live.lockedBy(b0, S.meta.members, ai, seatBusy)) continue;
    goRound.held.delete(ai); goRound.starts[ai] = Date.now();
    // name the ids it waited on: empty deps mean a pool start (claude2 review of aebfa46)
    const ids = live.idDeps(String(b0).split(NL)[live.idReady(b0, S.meta.members, ai)]).map(x => '#' + x);
    const ev = S.add({ kind: 'resume', ai, deps: ids.length ? ids : ['the task it waited on'] });
    try { const b1 = live.markDoing(b0, ai, S.meta.members); if (b1 !== b0) fs.writeFileSync(boardFile(), b1 + '\n'); } catch {}
    status.log(jl(`    the task ${ai} waited for is done; ${ai} picks up its task now`));
    lane(ai).pending.push({ ev, text: 'go', think: false, images: [], mode: 'go-follow' });
    runLane(ai);
  }
  setImmediate(() => fillPool().catch(() => {}));
}

// Test baseline per project (review.newFailures): the failing test names of the previous review's run, which always
// tests committed code. A tree that was already red does not become an issue for the next author. No snapshot at go
// start (claude2 review of 5c9e8a5): seats already edit by then, and a half-edited tree in the baseline would hide a
// real regression; the first review of a project has no baseline, so every failure counts.
const testBase = root => root && (S.meta.testBase || {})[root.toLowerCase()];
function setTestBase(root, tests, at = Date.now()) {
  if (!root || !tests) return;
  const cur = testBase(root);
  if (cur && cur.at > at) return;                                    // a newer run already landed
  (S.meta.testBase ||= {})[root.toLowerCase()] = { at, failing: tests.ok ? [] : (tests.failing || []) };
  S.saveMeta();
}
// One review per batch: the lead's turn ended with new commits -> the next seat in turn with usage left reviews them.
// tried: reviewers that already failed on a usage limit for this batch (they are skipped; 2026-12-03 fallback).
async function autoReview(author, from, tried = [], tests = undefined, force = false) {
  if (process.env.JAM_AUTOREVIEW === 'off' || S.meta.members.length < 2 || work?.stopped) return;
  if (!force && goRound && poolOpen(readBoard())) {                         // pool first; fillPool runs it once the pool is empty
    if (!pendingReview) {
      status.log(jl(`    ${author}'s commits get reviewed once the open pool tasks are taken (at the latest in 10 min)`));
      // Never lost (claude2 review of 9ed6106): a pool line stuck on a lock or dep, a stop or the round ending would
      // otherwise keep it waiting for good. After 10 min it runs anyway; a new go round runs it at once (newRound).
      pendingTimer = setTimeout(() => runPendingReview('waited 10 min'), 600000); pendingTimer.unref?.();
    }
    pendingReview = pendingReview ? [author, pendingReview[1], tried, tests] : [author, from, tried, tests];   // keep the oldest from
    return;
  }
  const root = S.project && S.project.root, to = review.head(root);
  const list = review.commits(root, from, to);
  if (!list.length) return;
  // Verification before opinion (lib/review.cjs): jam runs the project's tests itself, once per batch (a fallback
  // reviewer gets the same result). A failure becomes an issue for the author, so the push guard holds the push.
  if (tests === undefined) {
    tests = await review.runTests(root);
    const nf = review.newFailures(tests, testBase(root));
    if (tests) setTestBase(root, tests);
    if (tests && !tests.ok && nf.known && !nf.fresh.length) {        // red before this batch too: not the author's doing
      tests.preexisting = true;
      status.log(jl(`    ${tests.cmd} fails, but only in tests that already failed before ${author}'s commits (${nf.old.slice(0, 3).join('; ')})`));
    } else if (tests && !tests.ok) {
      const which = nf.known ? `new failures: ${nf.fresh.slice(0, 4).join('; ')}` : tests.tail;
      live.append(S.dir, { ai: 'jam', state: `issue → ${author}`, summary: `${tests.cmd} fails after ${to.slice(0, 7)}: ${which}`, files: [root] });
      status.log(`  ${rgb([230, 150, 70], '✗')} ${dim(`${tests.cmd} fails after ${author}'s commits: ${which}`)}`);
    } else if (tests) status.log(jl(`    ${tests.cmd} passes after ${author}'s commits`));
    noteTestGate(root);
  }
  const onBoard = !tried.length && live.boardReviewer(readBoard(), author, S.meta.members);
  if (onBoard) { status.log(jl(`    ${onBoard}'s review task on the board covers ${author}'s ${list.length} new commit(s)`)); return; }
  const avail = await usable(S.meta.members.filter(m => m !== author && !tried.includes(m)));
  const family = Object.fromEntries(S.meta.members.map(m => [m, review.familyOf(m, (S.meta.models && S.meta.models[m]) || configModel(m))]));
  const costly = (process.env.JAM_NAMED_ONLY ?? 'copilot').split(',').map(s => s.trim().toLowerCase()).filter(s => s && s !== 'off');
  let skip = [];                                                    // seats whose model's issues were mostly rejected (lib/record.cjs)
  try { skip = record.poorSeats(S.meta.models || {}); } catch {}
  let level = {};
  try { const rt = models.load(), ms = memberModels(); level = Object.fromEntries(S.meta.members.map(m => [m, models.levelOf(rt, ms[m])])); } catch {}
  const pick = review.pickReviewer(S.meta.members, author, avail, typeof S.meta.reviewRot === 'string' ? S.meta.reviewRot : null, { family, costly, skip, level });
  if (!pick.ai) {                                                   // durable: an unreviewed batch must not look clean
    S.add({ kind: 'reviewfail', ai: 'nobody', author, range: `${from.slice(0, 7)}..${to.slice(0, 7)}`, why: 'no other AI with usage left' });
    status.log(jl(`    ${list.length} new commit(s), but no other AI with usage left to review them`)); return;
  }
  S.meta.reviewRot = pick.rot; S.saveMeta();
  let goal = null;
  try {
    const b = readBoard(), tag = list.map(c => live.commitTag(c.subject)).find(Boolean);   // "[jam #id]" names the task
    goal = (tag && live.goalById(b, tag)) || live.taskGoal(b, author, review.changedFiles(root, from, to), path.basename(root || ''));
  } catch {}
  const text = review.reviewText({ author, reviewer: pick.ai, root, from, to, list, tests, goal });
  const ev = S.add({ kind: 'review', ai: pick.ai, author, text });
  status.log(jl(`    ${pick.ai} reviews ${author}'s ${list.length} new commit(s)`));
  lane(pick.ai).pending.push({ ev, text: 'review', think: false, images: [], mode: 'quick', review: { author, range: `${from.slice(0, 7)}..${to.slice(0, 7)}`, from, tried, tests } });
  runLane(pick.ai);
}

async function runLane(ai) {
  const l = lane(ai);
  if (l.busy || !l.pending.length) return;
  l.busy = true;
  workStart();
  const w = work;
  try {
    while (l.pending.length && !w.stopped) {
      const batch = l.pending.splice(0), last = batch[batch.length - 1];
      const mode = (batch.find(b => b.mode.startsWith('go')) || last).mode;
      idleCheck(ai);                                                 // cache expired while idle: fresh is cheaper
      if (!S.provider(ai).sessionId && agreeing) {                   // fresh session: let the agreed points land first
        status.log(jl(`    ${ai} waits for the agreed points to reach the board`));
        await agreeing;
      }
      let goTurn = goRound && mode.startsWith('go') ? goRound : null;     // chains: when this go turn started/ended
      const started = Date.now();
      if (goTurn) goTurn.starts[ai] = started;
      const rv = batch.find(b => b.review);
      const { r: turn } = await runJob({
        ai, prompt: packetFor(ai, mode), task: last.text, sessionId: S.provider(ai).sessionId,
        effort: batch.every(b => effortFor(ai, b.text, b.think)) ? effortFor(ai, last.text, last.think) : undefined,
        images: batch.flatMap(b => b.images.map(p => p.file)),
        onDone: r => {
          Object.assign(S.provider(ai), { sessionId: r.sessionId, lastSeq: last.ev.seq });
          sentPacket(ai, r);
          maybeFresh(ai, r.sessionUsage || r.usage);
          S.saveMeta();
          // "pass": nothing new to add. Shown, not stored: later prompts stay free of agreement (and so does /log).
          if (live.isPass(r.text) && !batch.some(b => b.review)) { (S.meta.passes ||= {})[ai] = (S.meta.passes[ai] || 0) + 1; S.saveMeta(); status.log(`  ${rgb(meta(ai).color, '●')} ${dim(tag(ai) + ' passes (nothing to add)')}`); return; }
          S.add({ kind: 'reply', ai, text: r.text, mode: 'quick', replyTo: last.ev.seq });
          printAnswer(ai, r.text);
        },
      }, { handles: w.handles });
      if (rv && !(turn && turn.ok && String(turn.text || '').trim()) && turn?.limited && rv.review.from) {
        // out of usage: hand the batch to the next reviewer instead of leaving it unreviewed (2026-12-03)
        status.log(`  ${rgb([230, 170, 80], '!')} ${dim(`${ai} is out of usage; the review of ${rv.review.author}'s ${rv.review.range} goes to the next AI`)}`);
        autoReview(rv.review.author, rv.review.from, [...(rv.review.tried || []), ai], rv.review.tests ?? null).catch(() => {});
      } else if (rv && !(turn && turn.ok && String(turn.text || '').trim())) {   // never let a missed review look like a clean one
        S.add({ kind: 'reviewfail', ai, author: rv.review.author, range: rv.review.range, why: turn?.cancelled ? 'stopped' : (turn?.error || 'no answer') });
        status.log(`  ${rgb([230, 170, 80], '!')} ${dim(`review of ${rv.review.author}'s ${rv.review.range} did not run (${ai}: ${turn?.cancelled ? 'stopped' : (turn?.error || 'no answer')})`)}`);
      } else if (rv) {                                               // it ran: did it check anything, or only read?
        const checked = review.checkedLine(turn.text);
        const ran = review.ranSomething(checked);
        S.add({ kind: 'reviewcheck', ai, author: rv.review.author, range: rv.review.range, checked, ran });
        if (!ran) status.log(dim(`  ${ai}'s review of ${rv.review.range} only read the diff (${checked ? `"checked: ${checked.slice(0, 60)}" runs nothing` : 'no "checked:" line'})`));
      }
      // The lead released work during this normal turn (watchRelease): its turn is the round's lead turn, so its
      // finish frees the "AFTER claude" lines like a go-lead turn would.
      if (!goTurn && goRound?.releasedBy === ai && batch.some(b => b.ev.seq === goRound.seq)) { goTurn = goRound; goTurn.starts[ai] = started; }
      if (goTurn) {
        goTurn.ends[ai] = Date.now();
        // Only a turn that really finished releases the AIs waiting for it; a stopped or broken-off one says so.
        if (live.finishedTurn(turn)) {
          if (!(goTurn.finished[ai] >= started)) goTurn.finished[ai] = goTurn.ends[ai];   // already counted via its board line
          // its done: line closes its board line too (2026-12-03: AIs said done in chat only, and the open line kept
          // blocking edits and holding AFTER chains until someone fixed the board by hand)
          const b0 = readBoard(), b1 = live.markDone(b0, ai, S.meta.members);
          if (b1 !== b0) { try { fs.writeFileSync(boardFile(), b1 + '\n'); status.log(jl(`    ${ai}'s board line marked done`)); } catch {} }
        }
        else {
          // out of usage in a pool task: the line goes back to the pool for the next free seat (live.returnToPool)
          if (turn?.limited) {
            try {
              const b0 = readBoard(), b1 = live.returnToPool(b0, ai, ['', 'light', 'medium', 'strong'][seatLevel()(ai)] || '');
              if (b1 !== b0) {
                fs.writeFileSync(boardFile(), b1 + '\n');
                usageSeen[ai] = { ...(usageSeen[ai] || {}), go: false };   // the pool skips it until a check says otherwise
                status.log(jl(`    ${ai} ran out of usage mid-task; its pool task goes back to the pool for the next free seat`));
                live.append(S.dir, { ai: 'jam', state: 'takeover', summary: `${ai} ran out of usage; its pool task is open again for another seat` });
                setImmediate(() => fillPool().catch(() => {}));
              }
            } catch {}
          }
          try { const b0 = readBoard(), b1 = live.parkStopped(b0, ai); if (b1 !== b0) { fs.writeFileSync(boardFile(), b1 + '\n'); status.log(jl(`    ${ai}'s task is parked (hold); "go" resumes it`)); } } catch {}
          const board = readBoard(), waiting = [...live.waits(board, S.meta.members)].filter(([a, deps]) => deps.includes(ai) && !live.doneOnBoard(board, S.meta.members).has(ai)).map(([a]) => a);
          if (waiting.length) status.log(jl(`    ${ai} stopped without finishing; ${waiting.join(', ')} stay${waiting.length > 1 ? '' : 's'} held (a "| done" on its board line releases ${waiting.length > 1 ? 'them' : 'it'})`));
        }
      }
      if (!goTurn) boardHandover(ai, live.finishedTurn(turn));
      if (turn && turn.ok) considerFresh(ai, !!goTurn && ai !== S.meta.lead && live.finishedTurn(turn));   // the lead keeps the plan
      if (goRound) setImmediate(resumeWaiting);   // after EVERY turn: a held AI that answered a plain message meanwhile still gets its task
    }
  } finally {
    l.busy = false;
    workEnd();
    setTimeout(finalCheck, 300);                  // once nobody works any more and no task waits
  }
}

// ---- deep: blind round on a frozen packet with fresh sessions, reveal, one discussion round ---
async function deep(text) {
  const members = await usable(S.meta.members);
  if (members.length < 2) { console.log(dim('  /deep needs at least two AIs with usage; use a plain message instead.')); return; }
  const ev = S.add({ kind: 'user', text, to: members, mode: 'deep', ...projectHints(text) });
  const recent = S.events.filter(e => fmt(e)).slice(-40);
  const shared = `--- brief ---\n${S.brief()}\n--- conversation so far ---\n${convo(recent)}\n--- end ---\n\nGive YOUR OWN answer to the deep question above.`;
  const packetId = `p${ev.seq}`;
  fs.mkdirSync(path.join(S.dir, 'packets'), { recursive: true });
  fs.writeFileSync(path.join(S.dir, 'packets', packetId + '.md'), shared);
  console.log(dim(`  blind round · same frozen packet ${packetId} for ${members.join(', ')} · answers stay hidden until everyone is done`));
  const blind = await runMany(members.map(ai => ({ ai, prompt: framing(ai, 'blind') + '\n' + shared, sessionId: null, live: false })), { hold: true });
  const ok = blind.filter(b => b.r.ok);
  if (!ok.length) return;
  console.log('\n' + dim('  ── reveal ──'));
  for (const b of ok) { S.add({ kind: 'reply', ai: b.ai, text: b.r.text, mode: 'blind', round: packetId }); printAnswer(b.ai, b.r.text, 'blind'); }
  if (ok.length < 2) return;
  console.log('\n' + dim('  ── discussion ──'));
  await runMany(ok.map(b => {
    const others = ok.filter(o => o.ai !== b.ai).map(o => `[${o.ai}]: ${o.r.text}`).join('\n\n');
    return {
      ai: b.ai, sessionId: b.r.sessionId,
      prompt: `[jam] REVEAL. The other blind answers were:\n\n${others}\n\nRespond in at most about 150 words: where you agree, where you disagree and why, and what you would now change in your own answer. Do not repeat your answer. Do not edit files in this round.`,
      onDone: r => { S.add({ kind: 'reply', ai: b.ai, text: r.text, mode: 'discuss', round: packetId }); printAnswer(b.ai, r.text, 'discussion'); },
    };
  }));
}

// ---- debate: an open conversation between AIs --------------------------------------------------
// No sides, no styles, no judge: each AI takes the position it actually finds convincing, may change it,
// decides itself when to push and when to give ground, and says when the topic has run its course.
// Safety cap of 10 turns per run (usage); /debate continue goes on; esc pauses; typing + enter steps in at the next turn.
const DEBATE_CAP = 10;
const DONE_RX = /\[done\]\s*$/i;

function debateIntro(ai, d) {
  const oppAi = d.speakers.find(s => s.key !== d.next).ai;
  const vs = oppAi === ai ? 'another instance of yourself' : meta(oppAi).name;
  return `[jam] An open debate between you and ${vs}, watched live by the user in a terminal.
Topic: "${d.topic}"
Take whatever position you actually find most convincing: for, against, or something sharper in between. You may change it as the conversation goes. Talk to ${vs} directly, the way people argue in a real conversation: push where you see weakness, give ground where they are right, ask questions, follow a thread when it gets interesting. If you both agree, find where you really differ.
Speak naturally, as you would out loud. No headings or bullet lists.
If you feel the conversation has genuinely run its course, end your turn with [done].
No tools needed and do not edit files: this is a conversation. Skip any start-of-conversation routine.\n\n`;
}

async function debate(arg) {
  const t = arg.trim();
  if (t === 'recap') return recap();
  if (t === 'continue' || t.startsWith('continue ')) {
    const d = S.meta.debate;
    if (!d || !d.speakers) { console.log(dim('  no debate to continue. /debate <topic>')); return; }
    const remark = t.slice('continue'.length).trim();
    if (remark) { d.moderator = remark; S.add({ kind: 'debate', action: 'moderator', text: remark }); }
    d.budget = DEBATE_CAP; d.over = false; d.doneBy = null;
    S.saveMeta();
    return runDebate();
  }
  const topic = t.replace(/^["']|["']$/g, '');
  if (!topic) { console.log(dim('  /debate <topic>')); return; }
  const ms = await usable(S.meta.members);
  if (!ms.length) return;
  const pair = ms.length > 1 ? ms.slice().sort(() => Math.random() - 0.5).slice(0, 2) : [ms[0], ms[0]];
  const speakers = pair.map((ai, i) => ({ key: pair[0] === pair[1] ? `${ai}#${i + 1}` : ai, ai, sessionId: null }));
  S.meta.debate = { topic, speakers, next: speakers[0].key, last: null, turn: 0, budget: DEBATE_CAP, over: false, doneBy: null };
  S.add({ kind: 'debate', action: 'start', topic, speakers: pair });
  S.saveMeta();
  console.log(`\n  ${bold('debate')} ${dim('·')} ${topic}`);
  console.log(`  ${pair.map(tag).join(dim(' and '))} ${dim('· they pick their own positions · type to step in · esc pauses')}`);
  await runDebate();
}

async function runDebate() {
  const d = S.meta.debate;
  while (d.budget > 0 && !d.over) {
    const me = d.speakers.find(s => s.key === d.next);
    const other = d.speakers.find(s => s.key !== d.next);
    const mod = d.moderator ? `[the user, stepping in]: ${d.moderator}\n\n` : '';
    const lastWord = d.doneBy && d.doneBy !== me.key ? '\n\nThey think the conversation has run its course. This is your last word.' : '';
    let prompt;
    if (!me.sessionId) prompt = debateIntro(me.ai, d) + mod + (d.last ? `${other.ai === me.ai ? 'They' : meta(other.ai).name} opened with:\n"${d.last}"${lastWord}\n\nYour turn.` : 'You open.');
    else prompt = `${mod}[${other.ai === me.ai ? 'the other you' : other.ai}]: ${d.last || ''}${lastWord}`;
    const [res] = await runMany([{ ai: me.ai, prompt, sessionId: me.sessionId }], { hint: 'what you send, they hear next turn' });
    if (!res.r.ok) { console.log(dim('  debate paused · /debate continue [what you want to say] picks it up')); S.add({ kind: 'debate', action: 'pause' }); return; }
    me.sessionId = res.r.sessionId;
    d.moderator = null;
    const done = DONE_RX.test(res.r.text.trim());
    const text = res.r.text.trim().replace(DONE_RX, '').trim();
    d.turn += 1; d.budget -= 1; d.last = text; d.next = other.key;
    if (d.doneBy && d.doneBy !== me.key) d.over = true;      // the last word was spoken
    else if (done) d.doneBy = me.key;
    S.add({ kind: 'reply', ai: me.ai, text, mode: 'debate', turn: d.turn });
    S.saveMeta();
    printAnswer(me.ai, text, `turn ${d.turn}${done ? ' · thinks it has run its course' : ''}`);
    const remark = ui.takeQueued();                              // you stepped in while they talked
    if (remark && remark.trim()) {
      if (/^[/@]/.test(remark.trim()) && !/^\/debate\b/.test(remark.trim())) { ui.requeue(remark); console.log(dim('  pausing the debate for your message · /debate continue goes on')); S.add({ kind: 'debate', action: 'pause' }); return; }
      d.moderator = remark.trim(); d.doneBy = null; S.add({ kind: 'debate', action: 'moderator', text: d.moderator }); S.saveMeta();
      console.log(dim('  you stepped in · they hear it next turn'));
    }
  }
  if (d.over) { console.log(dim(`\n  they ended it after ${d.turn} turns`)); await recap(); console.log(dim('  /debate continue [something to add] reopens it · or ask @all')); }
  else console.log(dim(`\n  ${d.turn} turns (cap ${DEBATE_CAP} per run) · /debate continue [something to add] goes on · /debate recap sums it up`));
}

// Neutral recap. Written by a third AI in the jam if there is one, else by a fresh session of one debater
// (alternating) that only sees "Alpha" and "Beta", so it is not told which side was its own. jam puts names back.
async function recap() {
  const d = S.meta.debate;
  if (!d || !d.speakers) { console.log(dim('  no debate to recap.')); return; }
  const start = (S.events.filter(e => e.kind === 'debate' && e.action === 'start').pop() || { seq: 0 }).seq;
  const turns = S.events.filter(e => e.seq > start && ((e.kind === 'reply' && e.mode === 'debate') || (e.kind === 'debate' && e.action === 'moderator')));
  if (turns.filter(e => e.kind === 'reply').length < 2) { console.log(dim('  too short to recap.')); return; }
  // Speaker letters follow turn order: the opener is A.
  let first = null;
  for (const e of turns) if (e.kind === 'reply') { if (!first) first = e.ai; }
  const [a, b] = [d.speakers[0], d.speakers[1]];
  const opener = a.ai === first ? a : b, second = opener === a ? b : a;
  const sameAi = a.ai === b.ai;
  let turnNo = 0;
  const lines = turns.map(e => {
    if (e.kind === 'debate') return `[the user stepped in]: ${e.text}`;
    turnNo++;
    const who = sameAi ? (turnNo % 2 ? 'Alpha' : 'Beta') : (e.ai === opener.ai ? 'Alpha' : 'Beta');
    return `${who}: ${e.text}`;
  }).join('\n\n');
  const debaters = [...new Set([a.ai, b.ai])];
  const outsider = S.meta.members.find(m => !debaters.includes(m) && !AIS[m].experimental);
  let writer = outsider;
  if (!writer) {
    const last = prefs.get().lastRecapper;
    writer = debaters.length > 1 ? debaters.find(x => x !== last) || debaters[0] : debaters[0];
    prefs.set({ lastRecapper: writer });
  }
  const how = outsider ? 'did not take part' : 'fresh session, names hidden';
  console.log('\n' + dim(`  ── recap · written by ${writer} (${how}) ──`));
  const [res] = await runMany([{ ai: writer, sessionId: null, prompt: `[jam] Write a neutral recap of a conversation between two speakers, Alpha and Beta. You did not take part in it. No tools needed and do not edit files; skip any start-of-conversation routine.
Topic: "${d.topic}"

${lines}

Cover, in plain short paragraphs (no headings, no bullet lists, at most 150 words):
where each started; the turning points, meaning who conceded what to whom; where they ended up; what is still open.
Finish with one line "Moved more: Alpha" or "Moved more: Beta" or "Moved more: neither" - whose position changed more during the conversation, not who is right.
Refer to them only as Alpha and Beta.` }]);
  if (!res.r.ok) return;
  const names = sameAi ? { A: `${a.ai} (first)`, B: `${a.ai} (second)` } : { A: opener.ai, B: second.ai };
  const text = res.r.text.replace(/\bAlpha\b/g, names.A).replace(/\bBeta\b/g, names.B);
  S.add({ kind: 'reply', ai: writer, text, mode: 'recap' });
  printAnswer(writer, text, 'recap');
}

// ---- propose: lead suggests decisions, the user accepts some ----------------------------------
async function propose() {
  const lead = S.meta.lead;
  const ev = S.add({ kind: 'user', text: '(asked for decision proposals)', to: [lead], mode: 'propose' });
  const prompt = packetFor(lead, 'quick').replace(/Reply now to the user's latest message\.$/,
    'From this jam so far, propose up to 5 short decision statements worth recording: only things that were actually agreed or decided, not new ideas. Output ONLY lines that start with "- ".');
  const [res] = await runMany([{ ai: lead, prompt, sessionId: S.provider(lead).sessionId }]);
  if (!res.r.ok) return;
  Object.assign(S.provider(lead), { sessionId: res.r.sessionId, lastSeq: ev.seq }); sentPacket(lead, res.r); maybeFresh(lead, res.r.sessionUsage || res.r.usage); S.saveMeta();
  const items = res.r.text.split('\n').map(l => l.trim()).filter(l => l.startsWith('- ')).map(l => l.slice(2).trim()).slice(0, 5);
  if (!items.length) { console.log(dim('  no proposals.')); return; }
  console.log('');
  items.forEach((t, i) => console.log(`  ${bold(String(i + 1))}  ${t}`));
  const pick = await ui.input({ labelFor: () => ({ text: 'accept which? e.g. 1 3 · enter = none', colors: [ui.GREY], plain: '  accept which? (e.g. 1 3, enter = none)' }), history: [] });
  const nums = String(pick || '').split(/[\s,]+/).map(Number).filter(n => n >= 1 && n <= items.length);
  for (const n of [...new Set(nums)]) S.decide(items[n - 1], `proposed by ${lead}`);
  console.log(dim(nums.length ? `  recorded ${nums.length} decision(s) in brief.md` : '  nothing recorded.'));
}

// ---- membership ------------------------------------------------------------------------------
function setMembers(next, why) {
  const before = S.meta.members;
  for (const ai of next.filter(a => !before.includes(a))) S.add({ kind: 'member', action: 'in', ai });
  for (const ai of before.filter(a => !next.includes(a))) S.add({ kind: 'member', action: 'out', ai });
  S.meta.members = next;
  if (!next.includes(S.meta.lead)) { S.meta.lead = next[0]; S.meta.leadByUser = false; }
  S.saveMeta();
  setImmediate(() => { rateUnknown(); autoLead('membership changed'); });
  prefs.set({ selection: next });
  console.log(dim(`  ${why} · in: `) + next.map(tag).join(dim(', ')) + dim(` · lead: ${S.meta.lead}`));
}
const known = ai => { if (!ensureSeat(ai)) { console.log(dim(`  unknown AI "${ai}". known: ${Object.keys(AIS).join(', ')}`)); return false; } return true; };

async function handle(line) {
  const t = line.trim();
  if (!t) return true;
  const [cmd, ...rest] = t.split(/\s+/);
  const arg = rest.join(' ');
  if (cmd.startsWith('/')) {
    switch (cmd) {
      case '/quit': case '/exit': case '/q': return false;
      case '/help': console.log(HELP()); return true;
      case '/log': console.log(dim('  ' + actlog.toggle(S.dir, { colors: Object.fromEntries([...Object.entries(AIS).map(([k, v]) => [k, v.color]), ['user', (prefs.get().colors || {}).user || [170, 150, 255]]]) }))); return true;
      case '/vibe': {
        let args = arg;
        let mode = '';
        let first = /^\S+/.exec(args)?.[0]?.toLowerCase() || '';
        if (PRESETS.includes(first) || first === 'next') {          // /vibe bloom · /vibe next: switch the glow's look
          if (first === 'next') { do status.preset = (status.preset + 1) % PRESETS.length; while (!PRESETS[status.preset]); } else status.preset = PRESETS.indexOf(first);
          prefs.set({ vibePreset: PRESETS[status.preset] });
          // plasmalab / alienlab <n>: which experiment (LAB_VARIANT in the live shader); remembered per lab
          let lab = '';
          const L = LABS[first];
          if (L) {
            const n = /^\S+\s+([1-9])\b/.exec(args);
            if (n && L.names[+n[1]]) { args = args.replace(/^(\S+)\s+[1-9]\b/, '$1'); prefs.set({ [L.pref]: +n[1] }); }
            const v = prefs.get()[L.pref] || 1;
            lab = ` ${v} (${L.names[v]})`;
          }
          // the live shader carries only this preset (fast to compile in every new tab): swap it in
          if (glowActive()) try { require('../lib/glow.cjs').reloadGlow(status.preset, labVariant(), vibeEco()); } catch {}
          status.log(dim(`  vibe preset: ${PRESETS[status.preset]}${lab}${glowActive() ? '' : ' (shows in the jam tab with the shader)'}`));
          if (audioStop) { status.setVibeEnabled(true); return true; }   // already on: restart the tick (ripple runs at 60 Hz)
          args = args.slice(first.length).trim(); first = /^\S+/.exec(args)?.[0]?.toLowerCase() || ''; mode = 'on';
        }
        // /vibe eco | smooth: eco animates the looks from jam's clock, so Windows Terminal redraws ~60 times a second
        // instead of at the monitor rate (bloom full screen 51% -> 20% GPU); smooth = the terminal's own clock.
        // Before the typo check below: "eco" is within 2 letters of "eq".
        if (first === 'eco' || first === 'smooth') {
          prefs.set({ vibeClock: first });
          status.eco = first === 'eco';
          if (audioStop && glowActive()) try { require('../lib/glow.cjs').reloadGlow(status.preset, labVariant(), status.eco); } catch {}   // off: the next /vibe on loads it
          if (audioStop) status.setVibeEnabled(true);                // restart the tick at the new rate
          status.log(dim(`  vibe ${first}: ${status.eco ? "the glow moves with jam's clock (~60 Hz, much less GPU)" : 'the glow moves at the monitor rate (smoothest, more GPU)'}${audioStop ? '' : ' · saved, starts with /vibe on'}`));
          return true;
        }
        // "/vibe allienlab 1" (a typo) became the audio device, so no audio came in and the glow stayed dark while the
        // shader kept scanning for it (2026-12-04): a word within 2 letters of a look is a typo, not a device.
        const near = !mode && first && !['on', 'off', 'device'].includes(first) && PRESETS.find(p => p && editDistance(p, first) <= 2);
        if (near) { status.log(dim(`  no look called "${first}"; did you mean /vibe ${near}?`)); return true; }
        const selectingDevice = first === 'device';
        if (first === 'on' || first === 'off') { mode = first; args = args.slice(first.length).trim(); }
        else if (selectingDevice) args = args.slice(first.length).trim();
        if (args) {
          audioDevice = args.replace(/^['"]|['"]$/g, '');
          if (/^(speakers?|loopback|default)$/i.test(audioDevice)) audioDevice = 'loopback';
          prefs.set({ vibeDevice: audioDevice === 'loopback' ? undefined : audioDevice });
        }
        const enable = mode ? mode === 'on' : (args || selectingDevice) ? true : !audioStop;
        if (!enable) {
          if (audioStop) audioStop();
          audioStop = null;
          status.setVibeEnabled(false);
          if (status.setGlow) status.setGlow(false);
          if (glowActive()) {
            status.log(markerLine('off'));   // tells the shader: no ambient glow below this point
            try { require('../lib/glow.cjs').releaseGlow(); } catch {}   // and unloads it (unless another jam vibes): off costs (almost) no GPU
          }
          vibeHolding = false;
          status.log(dim('  vibe off'));
          return true;
        }
        if (audioStop) audioStop();
        if (status.vibe) status.setVibeEnabled(false);
        const glow = glowActive();                                  // inside the Windows Terminal jam profile: shader glow
        if (glow) { require('../lib/glow.cjs').vibeHeld(true); vibeHolding = true; }
        if (glow) try { const g = require('../lib/glow.cjs'); if (g.glowStale() || g.livePreset() !== status.preset || g.liveEco() !== vibeEco()) g.reloadGlow(status.preset, labVariant(), vibeEco()); } catch {}   // pick up shader edits; the off copy has no LAB_VARIANT, so pass the chosen one (opencode review)
        status.log(dim(`  vibe on · ${deviceLabel(audioDevice)}${glow ? ' · shader glow' : ' · meter (for the glow: jam --setup-glow, then open the jam tab)'}`));
        status.setVibeEnabled(true);
        if (status.setGlow) status.setGlow(glow);
        audioStop = startAudio({
          device: audioDevice,
          onFrame: frame => { status.setAudio(frame); },
          onInfo: info => {
            if (info.ready) status.log(`  listening to ${info.device} (${info.mode === 'loopback' ? 'what it plays' : 'input'})`);
            else if (info.info) status.log(dim(`  ${info.info} · /vibe device speakers resets`));
            else if (info.error) {
              if (audioStop) audioStop();
              audioStop = null;
              status.setVibeEnabled(false);
              status.log(`  vibe error: ${info.error}`);
            }
          },
        });
        return true;
      }
      case '/who':
        console.log(`  in: ${S.meta.members.map(tag).join(', ')} ${dim('· lead: ' + S.meta.lead)}\n  ${dim('folder: ' + S.meta.cwd)}\n  ${dim('session: ' + S.dir)}`);
        return true;
      case '/in': if (known(arg) && !S.meta.members.includes(arg)) setMembers([...S.meta.members, arg], `${arg} joined`); return true;
      case '/out': if (known(arg)) { if (S.meta.members.length === 1) console.log(dim('  last one in; use /only to swap.')); else setMembers(S.meta.members.filter(m => m !== arg), `${arg} left`); } return true;
      case '/only': if (known(arg)) setMembers([arg], `only ${arg}`); return true;
      case '/worker': {                                             // quiet seat: answers only when named, tasked or go
        const [w, onoff] = arg.split(/\s+/), ws = new Set(S.meta.workers || []);
        if (!w) { console.log(dim(`  workers (quiet unless named, tasked or go): ${[...ws].join(', ') || 'none'} · /worker <ai> [on|off]`)); return true; }
        if (!known(w)) return true;
        if (onoff === 'off') ws.delete(w); else ws.add(w);
        S.meta.workers = [...ws]; S.saveMeta();
        console.log(dim(`  ${w} ${ws.has(w) ? 'is a worker now: quiet unless named, tasked or go' : 'answers every message again'}`));
        return true;
      }
      case '/lead': if (known(arg)) { if (!S.meta.members.includes(arg)) setMembers([...S.meta.members, arg], `${arg} joined`); S.meta.lead = arg; S.meta.leadByUser = true; S.saveMeta(); console.log(dim(`  lead: ${arg}`)); leadWarning(); } return true;
      case '/deep': if (!arg) console.log(dim('  /deep <question>')); else await deep(arg); return true;
      case '/debate': await debate(arg); return true;
      case '/fresh': {                                             // start seats fresh (suggested when their context grows)
        const want = arg ? arg.split(/[\s,]+/).filter(Boolean) : S.meta.members.filter(a => S.provider(a).offered);
        if (!want.length) { console.log(dim('  /fresh <ai>: its next turn starts a fresh session (brief, board, recent messages + its state). Nothing suggested right now.')); return true; }
        for (const a of want) {
          if (!known(a)) continue;
          if (lanes[a]?.busy) { console.log(dim(`  ${a} is working; /fresh ${a} again after its turn.`)); continue; }
          if (!S.provider(a).sessionId) { console.log(dim(`  ${a} already starts fresh next turn.`)); continue; }
          startFresh(a, 'fresh session asked for');
        }
        return true;
      }
      case '/tokens': {
        const ts = S.meta.tokens || {};
        if (!Object.keys(ts).length) { console.log(dim('  no tokens used yet in this jam.')); return true; }
        for (const [ai, t] of Object.entries(ts)) if (AIS[ai])
          console.log(`  ${tag(ai).padEnd(8)} ${bold(fmtK(real(t)))} ${dim(`· ${fmtK(Math.max(0, t.in - t.cached))} new in · ${fmtK(t.out)} out · ${t.turns} turns · plus ${fmtK(t.cached)} cached re-reads (cheap)${S.provider(ai).ctx ? ` · ${fmtK(S.provider(ai).ctx)} context per call now` : ''}`)}`
            + (t.recent?.length ? dim(`\n           last turns, new/total in: ${t.recent.map(x => `${fmtK(Math.max(0, x.in - x.cached))}/${fmtK(x.in)}`).join('  ')}`) : ''));
        console.log(dim('  counted: new input + output. Cached = the same context re-read on every tool call.'));
        const ps = Object.entries(S.meta.passes || {}).filter(([, n]) => n);
        if (ps.length) console.log(dim(`  passes (shown, not stored): ${ps.map(([a, n]) => `${a} ${n}`).join(' · ')}`));
        // what each seat's corrections changed (live notes: "issue →" lines and their "fixed →" / "rejected →" answers)
        const sc = live.issueScore(live.readFrom(live.liveFile(S.dir), 0).text);
        const rows = Object.entries(sc).filter(([ai]) => AIS[ai]);
        if (rows.length) {
          console.log(dim('  issues raised · fixed · rejected · unanswered'));
          for (const [ai, x] of rows) console.log(`  ${tag(ai).padEnd(8)} ${bold(String(x.raised))} ${dim(`· ${x.fixed} fixed · ${x.rejected} rejected · ${Math.max(0, x.raised - x.fixed - x.rejected)} unanswered`)}`);
        }
        return true;
      }
      case '/record': {                                             // track record across all jams (lib/record.cjs)
        const rows = record.report();
        if (!rows.length) { console.log(dim('  no answered issues yet: the record fills as issues get "fixed →" / "rejected →" answers')); return true; }
        console.log(dim(`  issues per model, all jams: real = fixed / (fixed + rejected). Under ${record.MIN_ANSWERED} answered: too early to tell.`));
        for (const r of rows) console.log(`  ${(r.enough ? bold : dim)(String(r.real ?? '–').padStart(3) + '%')} ${r.model} ${dim(`· ${r.fixed} fixed · ${r.rejected} rejected · ${r.unanswered} unanswered · ${r.sessions} jam${r.sessions > 1 ? 's' : ''}`)}`);
        const poor = record.poorSeats(S.meta.models || {});
        if (poor.length) console.log(dim(`  skipped as reviewer while others are free: ${poor.join(', ')}`));
        return true;
      }
      case '/hooks': {                                              // git pre-push check for every seat (lib/testgate.cjs)
        const root = S.project && S.project.root;
        if (!root) { console.log(dim('  no project yet: jam picks one up when an AI works in a git folder')); return true; }
        const sub = (arg || '').trim().toLowerCase();
        if (sub === 'on' || sub === 'off') {
          const err = sub === 'on' ? testgate.install(root) : testgate.uninstall(root);
          if (!err) try { testgate.setHooks(root, sub === 'on'); } catch {}
          console.log(dim(err ? `  ${err}` : sub === 'on' ? `  pre-push hook on in ${root}: every push runs the tests and, inside a jam, waits for open issues` : `  pre-push hook off in ${root}`));
        }
        if (sub === 'test') { const r = await testgate.prepush(root, {}, m => console.log(dim('  ' + m))); console.log(dim(r ? `  would stop a push: ${r}` : '  a push would go through')); return true; }
        const h = testgate.hookState(root), p = testgate.plan(root);
        console.log(dim(`  ${root}: hook ${h.state} · test: ${p.cmd ? p.cmd + (p.slow ? ' (slow, push only)' : '') : p.source === 'none' ? 'none' : 'not set' + (p.hint ? ' (guess: ' + p.hint + ')' : '')} · set it in ${testgate.CONFIG}`));
        return true;
      }
      case '/decide': if (!arg) console.log(dim('  /decide <text>')); else { S.decide(arg); console.log(dim('  recorded in brief.md')); } return true;
      case '/brief': console.log(ui.render(S.brief(), '  ')); return true;
      case '/propose': await propose(); return true;
      case '/color': {
        const [who, ...val] = rest; const v = val.join(' ');
        if (!who || (!AIS[who] && who !== 'user')) { console.log(dim('  /color <user|claude|codex|gemini> <#rrggbb | r,g,b | reset>')); return true; }
        const c = v === 'reset' ? (who === 'user' ? [170, 150, 255] : DEFAULT_COLORS[who]) : parseColor(v);
        if (!c) { console.log(dim('  colour like #e8e8e8 or 232,232,232')); return true; }
        if (who === 'user') ui.setUserColor(c); else AIS[who].color = c;
        const colors = { ...(prefs.get().colors || {}) };
        if (v === 'reset') delete colors[who]; else colors[who] = c;
        prefs.set({ colors });
        console.log(`  ${rgb(c, '●●● ' + who)} ${dim('saved')}`);
        return true;
      }
      default:
        if (EXT_COMMANDS[cmd]) { try { await EXT_COMMANDS[cmd](arg); } catch (e) { console.log(dim(`  ${cmd} failed: ${e.message}`)); } return true; }
        console.log(dim(`  unknown command ${cmd} · /help`)); return true;
    }
  }
  actLog('user', { k: 'user', text: t.replace(/\s+/g, ' ').slice(0, 300) });
  // @mentions at the start pick the targets; otherwise everyone in this jam answers.
  const think = t.startsWith('!');                                // !message = full reasoning effort this turn
  const words = (think ? t.slice(1) : t).trim().split(/\s+/);
  const targets = [], mentioned = [];
  // @<model> works too (@deepseek -> the seat running it); an unknown @name is not dropped silently, which sent
  // "@deepseek ..." to everyone (2026-12-04).
  const models = Object.fromEntries(S.meta.members.map(m => [m, rawModel(m)]));
  while (words[0] && words[0].startsWith('@')) {
    const r = live.resolveMention(words.shift(), S.meta.members, models, known);
    if (r.all) { targets.push(...S.meta.members); mentioned.push('all'); }
    else if (r.ai) { if (!S.meta.members.includes(r.ai)) setMembers([...S.meta.members, r.ai], `${r.ai} joined`); targets.push(r.ai); mentioned.push(r.ai); }
    else { console.log(dim(`  ${r.error}; not sent`)); return true; }
  }
  const text = words.join(' ');
  if (!text) return true;
  if (mentioned.length) {
    const labels = [...new Set(mentioned)].map(w => w === 'all'
      ? rgb([230, 190, 95], '@all')
      : rgb(AIS[w].color, '@' + w));
    status.log(`  ${labels.join(dim(', '))} ${dim('→')} ${text}`);
  }
  const images = pasted.filter(p => text.includes(p.chip));
  pasted = [];
  // No @name: everyone in the jam, except pay-per-turn seats (copilot) unless the message names them, they hold an
  // open board task, lead, or it is a go; @claude / @codex for one, @all for really everyone.
  // Worker seats (/worker <ai>) are quiet the same way: a plain message costs each seat a whole CLI turn (system
  // prompt + tools, ~15-20k tokens), so with many seats only the lead, named and tasked seats answer (2026-12-05).
  const namedOnly = [...new Set([...(process.env.JAM_NAMED_ONLY ?? 'copilot').split(',').map(s => s.trim().toLowerCase()).filter(s => s && s !== 'off'), ...(S.meta.workers || [])])];
  const all = live.answering(S.meta.members, { text, board: readBoard(), lead: S.meta.lead, go: isGo(text), namedOnly });
  const skipped = S.meta.members.filter(m => !all.includes(m));
  if (!targets.length && skipped.length) status.log(dim(`  ${skipped.join(', ')} sit${skipped.length > 1 ? '' : 's'} this one out (named or tasked only; @${skipped[0]} or @all to include)`));
  await quick(targets.length ? [...new Set(targets)] : all, text, { think, images });
  return true;
}

// ---- start -----------------------------------------------------------------------------------
async function start() {
  if (args[0] === 'sessions') {
    // grouped by project, newest activity first; up to 4 jams per project, 8 projects
    const groups = new Map();
    for (const s of Session.index()) {
      const k = s.project ? s.project.root.toLowerCase() : '';
      if (!groups.has(k)) groups.set(k, { name: s.project ? s.project.name : '(no project)', root: s.project?.root || '', jams: [] });
      groups.get(k).jams.push(s);
    }
    const day = t => { if (!t) return 'never'; const d = new Date(t - new Date(t).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16).replace('T', ' '); };
    for (const g of [...groups.values()].slice(0, 8)) {
      console.log(`\n  ${bold(g.name)}  ${dim(`last ${day(g.jams[0].activity)} · ${g.jams.length} jam${g.jams.length > 1 ? 's' : ''}${g.root ? ' · ' + g.root : ''}`)}`);
      for (const j of g.jams.slice(0, 4)) {
        const s = new Session(j.dir);
        const first = s.events.find(e => e.kind === 'user' || (e.kind === 'debate' && e.action === 'start'));
        const what = !first ? '' : first.kind === 'debate' ? 'debate: ' + first.topic : first.text;
        console.log(`    ${j.id}  ${dim(s.meta.members.join(',') + ' · ' + s.events.length + ' events')}  ${what.replace(/\s+/g, ' ').slice(0, 60)}`);
      }
    }
    console.log(dim('\n  jam r               resumes the last jam of the project you are in (outside any: the last jam)'));
    console.log(dim('  jam --resume <id>   (a prefix is enough)'));
    return;
  }
  // Inside a project, "the last jam" is that project's; outside any (or before its first jam), the last jam overall.
  const here = project.projectOf(CWD);
  const hereLast = here ? Session.lastIn(here.root) : null;
  const last = hereLast || Session.last();
  if (RESUME) {
    const s = RESUME_ID ? Session.find(RESUME_ID) : last;
    if (!s) { console.log(RESUME_ID ? `no jam matching "${RESUME_ID}" · jam sessions lists them` : 'no jam to resume.'); process.exit(1); }
    if (!RESUME_ID && here && !hereLast) console.log(dim(`  no jam in ${here.name} yet: resuming the last jam overall (jam sessions lists them)`));
    S = s;
    prefs.set({ last: s.id });
  } else if (withArg.length) {
    const ks = withArg.filter(k => ensureSeat(k));
    if (!ks.length) { console.log('unknown AIs: ' + withArg.join(', ')); process.exit(1); }
    S = Session.create(CWD, ks);
  } else {
    if (!process.stdin.isTTY) { console.log('no terminal: use --with claude,codex'); process.exit(1); }
    const sel = prefs.get().selection || ['claude', 'codex'];
    const keys = Object.keys(AIS);
    // an AI whose CLI is not installed shows as such and cannot be picked (jam --doctor says how to add it)
    const usage = await Promise.all(keys.map(k => findBin(cliOf(k) === 'gemini' ? 'agy' : cliOf(k)) ? usageCheck(k) : { go: false, missing: true, line: 'not installed · jam --doctor' }));
    const items = keys.map((k, i) => ({ key: k, meta: AIS[k], model: prettyModel(configModel(k)), usage: usage[i], checked: sel.includes(k) && usage[i].go }));
    const r = await ui.picker(items, { canResume: !!last });
    if (r.action === 'quit') process.exit(0);
    if (r.action === 'resume') S = last;
    else { prefs.set({ selection: r.keys }); S = Session.create(CWD, r.keys); }
  }
  for (const m of S.meta.members) ensureSeat(m);                // numbered seats of a resumed jam (codex2 …)
  parkStale('start');                                         // no seat works yet: every doing line is a leftover
  handoffStart = handoff.snapshot(HANDOFF, readBoard());
  const exp = S.meta.members.filter(m => AIS[m].experimental);
  console.log(`\n  ${bold('jam')} ${dim('· full access · ' + S.meta.cwd)}`);
  console.log(`  ${dim('in:')} ${S.meta.members.map(tag).join(dim(', '))} ${dim('· lead: ' + S.meta.lead + ' · @name, @all, /deep, /debate, /help')}`);
  autoLead('start'); rateUnknown();                          // strongest rated model leads; unknown models get rated
  if (HOME_NOTE && !RESUME && !S.events.length) console.log(dim('  you started in your home folder, so the AIs work in jam-projects instead (jam --cwd <dir> to choose)'));
  if (RESUME || S.events.length) {
    console.log(dim(`  resumed ${S.id} · ${S.events.length} events`));
    // Replay the last few messages so you see where you left off (long replies are cut to their last lines).
    const recent = S.events.filter(e => (e.kind === 'user' && !/^\(asked for/.test(e.text || '')) || e.kind === 'reply').slice(-8);
    if (recent.length) {
      console.log('\n' + dim('  ── where you left off ' + '─'.repeat(30)));
      for (const e of recent) {
        if (e.kind === 'user') { console.log('\n' + dim('› ' + (e.text || '').trim().replace(/\n/g, '\n  ')) + (e.mode === 'unanswered' ? rgb([230, 150, 70], '  (nobody answered: out of usage)') : '')); continue; }
        const who = AIS[e.ai] ? `${rgb(meta(e.ai).color, '●')} ${bold(tag(e.ai))}` : `● ${bold(String(e.ai))}`;
        console.log(`\n ${who}  ${dim(e.mode && e.mode !== 'quick' ? e.mode : '')}`);
        const lines = ui.render((e.text || '').trim()).split('\n');
        console.log(lines.length > 30 ? dim('  … (' + (lines.length - 30) + ' lines above)') + '\n' + lines.slice(-30).join('\n') : lines.join('\n'));
      }
      console.log('\n' + dim('  ── now ' + '─'.repeat(44)));
    }
  }
  for (const m of exp) console.log(dim(`  note: ${m} is experimental (${AIS[m].experimental})`));
  loadExtensions();
  console.log('');

  if (!process.stdin.isTTY) { // script mode for tests: one input per line
    const lines = fs.readFileSync(0, 'utf8').replace(/^﻿/, '').split('\n');
    for (const l of lines) { if (!l.trim()) continue; console.log(dim('› ' + l)); if (!(await handle(l))) break; await lanesIdle(); }
    return;
  }
  const later = [];                                                // /commands typed while lanes ran: run once idle
  for (;;) {
    if (lanesBusy()) {                                             // lanes running: messages go out at once
      const q = await nextWhileBusy();
      if (q === undefined) continue;                               // every lane finished
      history.unshift(q);
      if (q.trim().startsWith('/')) { later.push(q); status.log(dim(`  › ${q.trim()}   (runs when the AIs are done)`)); continue; }
      status.log('\n' + dim('› ' + q.replace(/\n/g, '\n  ')));
      if (!(await handle(q))) break;
      continue;
    }
    let line = later.shift();
    if (line !== undefined) console.log('\n' + dim('› ' + line.replace(/\n/g, '\n  ')));
    else {
      const q = ui.takeQueued();                                   // typed + Enter just before the last lane finished
      if (q !== undefined) { history.unshift(q); console.log('\n' + dim('› ' + q.replace(/\n/g, '\n  ')) + dim('   (queued)')); }
      line = q !== undefined ? q : await ui.input({ labelFor, history, onPasteImage, injectable: true });
    }
    if (line === null) break;
    if (line === undefined) continue;                              // the prompt was replaced (an auto-review started): loop to the busy branch
    if (!(await handle(line))) break;
  }
}

// Local extensions: every ~/.jam/extensions/*.cjs (JAM_HOME wins) exports function (api) and may return
// { commands: { '/name': async arg => {} } }. Nothing there, nothing happens. JAM_EXTENSIONS=off skips them.
// api: session dir and members, send(text) as if typed (the same queue as Enter), stop() as esc, log(text).
const EXT_COMMANDS = {};
function loadExtensions() {
  if (process.env.JAM_EXTENSIONS === 'off') return;
  const dir = path.join(process.env.JAM_HOME || path.join(HOME, '.jam'), 'extensions');
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.cjs')).sort(); } catch { return; }
  const api = {
    get dir() { return S.dir; }, get members() { return S.meta.members.slice(); }, get lead() { return S.meta.lead; }, cwd: () => S.meta.cwd,
    busy: () => lanesBusy(), send: text => ui.inject(text), stop: () => ui.cancelWork(), log: text => status.log(dim('  ' + text)),
  };
  for (const f of files) {
    try {
      const r = require(path.join(dir, f))(api) || {};
      for (const [name, fn] of Object.entries(r.commands || {})) if (/^\/\w+$/.test(name) && typeof fn === 'function') EXT_COMMANDS[name] = fn;
      console.log(dim(`  extension ${f.replace(/\.cjs$/, '')}${Object.keys(r.commands || {}).length ? ': ' + Object.keys(r.commands).join(', ') : ''}`));
    } catch (e) { console.log(dim(`  extension ${f} failed to load: ${e.message}`)); }
  }
}

// While lanes run, the footer editor queues Enter; hand those messages over as they come, or undefined once all idle.
function nextWhileBusy() {
  return new Promise(resolve => {
    const t = setInterval(() => {
      const q = ui.takeQueued();
      if (q !== undefined) { clearInterval(t); resolve(q); }
      else if (!lanesBusy()) { clearInterval(t); resolve(undefined); }
    }, 80);
  });
}
const lanesIdle = () => new Promise(resolve => { const t = setInterval(() => { if (!lanesBusy()) { clearInterval(t); resolve(); } }, 50); });

// On exit: if nobody wrote a handoff during the session, jam writes one from the board's finished tasks.
function autoHandoff() {
  const opts = { lead: S?.meta?.lead || 'jam', cwd: S?.meta?.cwd || '', project: S?.project || null };
  try { const l = handoff.writeOnExit(handoffStart, readBoard(), opts); if (l) console.log(dim('  handoff noted in ' + HANDOFF)); } catch {}
  try { const f = handoff.stateOnExit(handoffStart, readBoard(), opts); if (f) console.log(dim(`  ${opts.project.name} notes updated in ${f}`)); } catch {}
}
start().then(() => { autoHandoff(); if (audioStop) audioStop(); status.stop(); process.exit(0); }, e => { if (audioStop) audioStop(); status.stop(); console.error(e); process.exit(1); });
