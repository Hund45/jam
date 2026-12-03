'use strict';
// Track record: what each MODEL's issues turned into, across all jams on this machine (2026-12-03). The live notes
// already hold the evidence: "HH:MM:SS copilot issue → claude: ..." and the answer "HH:MM:SS claude fixed → copilot"
// or "rejected → copilot". A fixed issue was a real problem; a rejected one was not. This scores models on how
// they actually did in this team, next to the web ratings (lib/models.cjs) that only say what a model is.
//
// Seats map to models through each session's meta.json (models: { ai: model id }). That is the model a seat had
// last in that session; a seat that switched models mid-session (copilot's auto router does) is counted under the
// last one. Good enough for a trend, not for a benchmark.
const fs = require('fs');
const path = require('path');
const os = require('os');
const live = require('./live.cjs');
const { modelKey } = require('./models.cjs');

// Same root as the session store (lib/store.cjs): JAM_HOME wins (copilot review 2026-12-03).
const SESSIONS = path.join(process.env.JAM_HOME || path.join(os.homedir(), '.jam'), 'sessions');
const MIN_ANSWERED = 4;            // below this a record says nothing yet
const POOR = 0.4;                  // share of answered issues that were real, below which a reviewer is skipped

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

// { modelKey: { raised, fixed, rejected, sessions } } over every session folder in `dir`.
function scan(dir = SESSIONS) {
  const out = {};
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const name of names) {
    const meta = readJson(path.join(dir, name, 'meta.json'));
    const text = readText(path.join(dir, name, 'live.md'));
    if (!meta || !text) continue;
    for (const [ai, s] of Object.entries(live.issueScore(text))) {
      const id = meta.models && meta.models[ai];
      const k = id ? modelKey(id) : `${ai} (model unknown)`;
      const r = out[k] ||= { raised: 0, fixed: 0, rejected: 0, sessions: 0 };
      r.raised += s.raised; r.fixed += s.fixed; r.rejected += s.rejected; r.sessions++;
    }
  }
  return out;
}

const answered = r => (r ? r.fixed + r.rejected : 0);
// Share of answered issues that were real, smoothed toward 1/2 so two lucky issues do not look perfect.
const precision = r => (r.fixed + 1) / (answered(r) + 2);
// A record worth acting on: enough answered issues and mostly rejected.
const poor = r => answered(r) >= MIN_ANSWERED && precision(r) < POOR;

// The seats (ai names) whose current model has a poor record. models: { ai: model id }.
function poorSeats(models = {}, rec = scan()) {
  return Object.entries(models).filter(([, id]) => id && poor(rec[modelKey(id)])).map(([ai]) => ai);
}

// Lines for /record, best first; models with too few answered issues last.
function report(rec = scan()) {
  return Object.entries(rec)
    .filter(([, r]) => r.raised)
    .sort(([, a], [, b]) => (answered(b) >= MIN_ANSWERED) - (answered(a) >= MIN_ANSWERED) || precision(b) - precision(a))
    .map(([k, r]) => ({ model: k, ...r, unanswered: Math.max(0, r.raised - answered(r)), real: answered(r) ? Math.round(100 * r.fixed / answered(r)) : null, enough: answered(r) >= MIN_ANSWERED }));
}

module.exports = { SESSIONS, MIN_ANSWERED, POOR, scan, precision, poor, poorSeats, report };
