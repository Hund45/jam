// Who is who in a jam: which model each AI runs, how capable it is, and who should lead.
// Ratings live in ~/.jam/models.json and are made by the AIs themselves (2026-12-01, the user: "AIs should do that
// among themselves"): when a model has no rating yet, the strongest available AI looks it up on the web and writes
// level + note + sources. The user can edit the file but never has to. Unrated models are never ranked below rated
// ones: unknown is not weak.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const FILE = path.join(os.homedir(), '.jam', 'models.json');
const LEVELS = { light: 1, medium: 2, strong: 3 };

// "gpt-6-luna (medium)" -> "gpt-6-luna", "Gemini 3.8 Flash (High)" -> "gemini-3.8-flash"
const modelKey = id => String(id || '').replace(/\([^)]*\)/g, '').trim().toLowerCase().replace(/\s+/g, '-');

// Built-in library (shipped in the repo, same for every install) under the local file (your machine's ratings win).
const LIBRARY = path.join(__dirname, 'models-library.json');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
function load(file = FILE, library = LIBRARY) {
  const all = { ...readJson(library), ...readJson(file) };
  delete all._about;
  return all;
}
function save(ratings, file = FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(ratings, null, 2) + '\n');
}
const levelOf = (ratings, id) => LEVELS[(ratings[modelKey(id)] || {}).level] || 0;   // 0 = not rated

// models: ai -> raw model id. Returns the member with the highest rated level, or null when nobody is rated
// higher than the current lead (ties and unrated models keep the lead as it is).
// available: members that still have usage (default all). An unavailable lead is always replaced, even by an
// unrated AI (-1 < 0): a lead that cannot answer is worse than an unknown one.
function strongest(members, models, ratings, lead, available = members) {
  const ok = members.filter(a => available.includes(a));
  let best = ok.includes(lead) ? lead : null, bestLv = best ? levelOf(ratings, models[best]) : -1;
  if (best && !bestLv) return best;                                 // the lead is not rated yet: unknown is not weak
  for (const ai of ok) {
    const lv = levelOf(ratings, models[ai]);
    if (lv > bestLv) { best = ai; bestLv = lv; }
  }
  return best;
}
const unrated = (members, models, ratings) => members.filter(ai => models[ai] && !ratings[modelKey(models[ai])]);
// Which members' models need a (new) rating: none yet, older than maxDays, or rated by that same model (a model
// never rates itself; a self-rating stands until another model with usage re-rates it). Compares models, not jam
// names (Codex review 2026-12-01: codex running Opus must see an Opus-made Opus rating as self-rated). Old ratings
// without byModel fall back to the jam name.
const STALE_DAYS = 60;
const selfRated = (r, ai, model, models = {}) => r.byModel ? modelKey(r.byModel) === modelKey(model)
  : r.by === ai || (!!models[r.by] && modelKey(models[r.by]) === modelKey(model));   // legacy: what that alias runs now
function needsRating(members, models, ratings, now = Date.now(), maxDays = STALE_DAYS) {
  return members.filter(ai => {
    if (!models[ai]) return false;
    const r = ratings[modelKey(models[ai])];
    if (!r) return true;
    const age = (now - Date.parse(r.at || 0)) / 86400000;
    return !(age <= maxDays) || selfRated(r, ai, models[ai], models);
  });
}
// The first rater (in order) that may rate at least one of todo, and what it may rate: never its own model.
function pickRater(order, todo, models) {
  for (const who of order) {
    const mine = todo.filter(ai => modelKey(models[ai]) !== modelKey(models[who]));
    if (mine.length) return { who, todo: mine };
  }
  return null;
}

// One line per AI for every prompt, so each AI knows who it is talking to (itself included).
function roster(members, models, ratings, pretty = x => x, lead) {
  const parts = members.map(ai => {
    const r = ratings[modelKey(models[ai])];
    const eff = /\(([^)]*)\)/.exec(models[ai] || '');            // "gpt-6-luna (medium)": the CLI's reasoning effort
    const name = pretty(String(models[ai] || '').replace(/\s*\([^)]*\)/g, '').trim()) || 'unknown model';
    return `${ai} = ${name}${eff ? `, effort ${eff[1].toLowerCase()}` : ''} (${r ? r.level + (r.note ? ': ' + r.note : '') : 'not rated yet'})`;
  });
  return `\nModels in this jam: ${parts.join('; ')}. Lead: ${lead}.`;
}
// What each AI is told about the lead and about delegation.
function leadNote(ai, members, models, ratings, lead) {
  const top = strongest(members, models, ratings, lead);
  const lines = [];
  if (ai === lead) lines.push('As lead, give tasks by level: complex or multi-file work to strong models; reviews, tests and small, clearly bounded edits to light ones; say on the board when a task went to a light model.');
  if (top && top !== lead && ai !== lead) lines.push(`The lead (${lead}) runs a weaker model than ${top}: if that matters for the current task, say once in one line that ${top} should lead, then follow the user's choice.`);
  if (top && top !== lead && ai === lead) lines.push(`${top} runs a stronger model than you: for a complex task, suggest that ${top} leads instead of attempting it.`);
  return lines.length ? '\n' + lines.join(' ') : '';
}

// The rating call: one AI looks up the unknown models on the web.
function ratePrompt(list) {
  return `[jam] Rate these AI models for a team of coding agents. Search the web for each (vendor docs, benchmark sites); do not rate from memory and do not edit files.
${list.map(x => `- ${modelKey(x.model)} (used by ${x.ai})`).join('\n')}
Output ONLY one line per model: "- <model key>: <strong|medium|light> | <what it is good at or weak at, max 15 words> | <source URLs, comma separated>".
strong = flagship for complex reasoning and multi-file coding; medium = capable mid tier; light = fast/cheap tier, fine for reviews, tests and small edits.`;
}
function parseRatings(text, by, at = new Date().toISOString().slice(0, 10), byModel) {
  const out = {};
  for (const l of String(text || '').split('\n')) {
    const m = /^\s*-\s*([\w.\-/]+)\s*:\s*(strong|medium|light)\s*\|\s*([^|]*?)\s*(?:\|\s*(.*))?$/i.exec(l);
    if (m) out[m[1].toLowerCase()] = { level: m[2].toLowerCase(), note: m[3], sources: (m[4] || '').split(/[,\s]+/).filter(u => /^https?:/.test(u)), by, ...(byModel ? { byModel: modelKey(byModel) } : {}), at };
  }
  return out;
}

// New ratings go into the local file only (the library stays as shipped).
function addLocal(got, file = FILE) { save({ ...readJson(file), ...got }, file); }

module.exports = { addLocal, LIBRARY, STALE_DAYS, needsRating, pickRater, FILE, LEVELS, modelKey, load, save, levelOf, strongest, unrated, roster, leadNote, ratePrompt, parseRatings };
