// Model roster, AI-made ratings and the strongest-lead choice (lib/models.cjs).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../lib/models.cjs');

// keys from what the CLIs report (this jam on 2026-12-01)
assert.strictEqual(M.modelKey('claude-opus-5-5'), 'claude-opus-5-5');
assert.strictEqual(M.modelKey('gpt-6-luna (medium)'), 'gpt-6-luna');
assert.strictEqual(M.modelKey('Gemini 3.8 Flash (High)'), 'gemini-3.8-flash');
assert.strictEqual(M.modelKey(undefined), '');

const members = ['claude', 'codex', 'gemini'];
const ms = { claude: 'claude-opus-5-5', codex: 'gpt-6-luna (medium)', gemini: 'Gemini 3.8 Flash (High)' };
const R = {
  'claude-opus-5-5': { level: 'strong', note: 'complex multi-file coding' },
  'gpt-6-luna': { level: 'light', note: 'reviews and tests; weak at complex edits' },
};

// the strongest rated model leads; ties and unrated models keep the current lead
assert.strictEqual(M.strongest(members, ms, R, 'codex'), 'claude', 'luna as lead while opus is here');
assert.strictEqual(M.strongest(members, ms, R, 'claude'), 'claude');
assert.strictEqual(M.strongest(members, ms, {}, 'codex'), 'codex', 'nothing rated: keep the lead');
assert.strictEqual(M.strongest(['codex', 'gemini'], ms, R, 'gemini'), 'gemini', 'unrated lead stays: unknown is not weak');
assert.strictEqual(M.strongest(['codex', 'gemini'], ms, { ...R, 'gemini-3.8-flash': { level: 'medium' } }, 'codex'), 'gemini');
assert.strictEqual(M.strongest(['codex', 'gemini'], ms, R, 'codex'), 'codex', 'unrated members are no candidates');
assert.deepStrictEqual(M.unrated(members, ms, R), ['gemini']);
// only AIs with usage left (Codex review): strongest out of usage -> next best; unavailable lead -> anyone available
assert.strictEqual(M.strongest(members, ms, R, 'claude', ['codex', 'gemini']), 'codex', 'claude out: light codex beats unrated gemini');
assert.strictEqual(M.strongest(['claude', 'gemini'], ms, R, 'claude', ['gemini']), 'gemini', 'an unrated but available AI beats a lead that cannot answer');
assert.strictEqual(M.strongest(members, ms, R, 'codex', ['codex', 'gemini']), 'codex', 'claude out: nobody better available');
assert.strictEqual(M.strongest(members, ms, R, 'claude', []), null, 'nobody has usage');

// roster and lead notes
const ro = M.roster(members, ms, R, x => x, 'codex');
assert.ok(ro.includes('codex = gpt-6-luna, effort medium (light: reviews and tests; weak at complex edits)'), ro);
assert.ok(ro.includes('gemini = Gemini 3.8 Flash, effort high (not rated yet)'), ro);
assert.ok(ro.endsWith('Lead: codex.'));
assert.ok(M.leadNote('claude', members, ms, R, 'codex').includes('say once in one line that claude should lead'));
assert.ok(M.leadNote('codex', members, ms, R, 'codex').includes('claude runs a stronger model than you'));
assert.ok(M.leadNote('codex', members, ms, R, 'codex').includes('give tasks by level'));
assert.strictEqual(M.leadNote('codex', members, ms, R, 'claude'), '', 'strongest leads: nothing to say for others');

// rating call: prompt asks for a web search; answer lines are parsed with sources
const p = M.ratePrompt([{ ai: 'gemini', model: ms.gemini }]);
assert.ok(p.includes('gemini-3.8-flash') && /search the web/i.test(p));
const got = M.parseRatings('Here:\n- gemini-3.8-flash: medium | fast, good at tests | https://a.example/x, https://b.example/y\n- junk line\n- gpt-6-astra: STRONG | flagship reasoning |', 'claude', '2026-12-01');
assert.deepStrictEqual(got['gemini-3.8-flash'], { level: 'medium', note: 'fast, good at tests', sources: ['https://a.example/x', 'https://b.example/y'], by: 'claude', at: '2026-12-01' });
assert.strictEqual(got['gpt-6-astra'].level, 'strong');
assert.strictEqual(Object.keys(got).length, 2);

// load/save round trip; the library sits under the local file (local wins), addLocal never touches the library
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-models-'));
const f = path.join(dir, 'models.json'), lib = path.join(dir, 'lib.json');
assert.deepStrictEqual(M.load(f, lib), {});
M.save(R, f); assert.deepStrictEqual(M.load(f, lib), R);
fs.writeFileSync(lib, JSON.stringify({ _about: 'x', 'gpt-6-luna': { level: 'medium' }, 'gpt-6-astra': { level: 'strong' } }));
const merged = M.load(f, lib);
assert.strictEqual(merged['gpt-6-luna'].level, 'light', 'local rating wins over the library');
assert.strictEqual(merged['gpt-6-astra'].level, 'strong'); assert.ok(!('_about' in merged));
M.addLocal({ 'gemini-3.8-flash': { level: 'medium' } }, f);
assert.ok(M.load(f, lib)['gemini-3.8-flash'] && !JSON.parse(fs.readFileSync(lib, 'utf8'))['gemini-3.8-flash']);
assert.strictEqual(M.levelOf(R, 'gpt-6-luna (high)'), 1);
fs.rmSync(dir, { recursive: true, force: true });
// shipped library parses and knows this jam's models
const shipped = M.load(path.join(os.tmpdir(), 'jam-no-such-file.json'));
for (const k of ['claude-opus-5-5', 'gpt-6-luna', 'gemini-3.8-flash', 'gpt-6-astra']) assert.ok(M.LEVELS[shipped[k]?.level], k);

// re-rating: unrated, stale (> 60 days) or self-rated models; a rater never rates its own model
const now = Date.parse('2026-12-01');
const RR = {
  'claude-opus-5-5': { level: 'strong', by: 'codex', at: '2026-11-20' },
  'gpt-6-luna': { level: 'light', by: 'codex', at: '2026-11-20' },                     // self-rated
  'gemini-3.8-flash': { level: 'medium', by: 'claude', at: '2026-08-01' },              // stale
};
assert.deepStrictEqual(M.needsRating(members, ms, RR, now), ['codex', 'gemini']);
assert.deepStrictEqual(M.needsRating(members, ms, {}, now), members);
// self-rating is about the model, not the jam name (Codex review): codex running Opus, Opus rated by Opus as "claude"
const msOpus = { ...ms, codex: 'claude-opus-5-5' };
const RO = { 'claude-opus-5-5': { level: 'strong', by: 'claude', byModel: 'claude-opus-5-5', at: '2026-11-20' } };
assert.deepStrictEqual(M.needsRating(['codex'], msOpus, RO, now), ['codex']);
assert.deepStrictEqual(M.needsRating(['claude'], ms, { 'claude-opus-5-5': { level: 'strong', by: 'codex', byModel: 'gpt-6-luna', at: '2026-11-20' } }, now), [], 'rated by another model');
// legacy rating (no byModel) made by alias claude, now codex also runs Opus: still self-rated (Codex review)
assert.deepStrictEqual(M.needsRating(['codex'], { claude: 'claude-opus-5-5', codex: 'claude-opus-5-5' }, { 'claude-opus-5-5': { level: 'strong', by: 'claude', at: '2026-11-20' } }, now), ['codex']);
assert.strictEqual(M.parseRatings('- x-1: light | n |', 'codex', '2026-12-01', 'gpt-6-luna (medium)')['x-1'].byModel, 'gpt-6-luna');
// Provider-qualified keys must round-trip (ratePrompt key -> parseRatings -> levelOf): a '/' made opencode's rating
// fail every session (2026-12-03); '@', '+', ':' ids from other gateways must not hit the same wall.
for (const id of ['opencode/deepseek-v4.1-flash-free', '@cf/meta/llama-4+fast', 'ollama:qwen3-coder', 'Gemini 3.8 Flash (High)']) {
  const key = M.modelKey(id);
  assert.ok(M.ratePrompt([{ ai: 'x', model: id }]).includes(`- ${key} (used by x)`), id);
  assert.strictEqual(M.levelOf(M.parseRatings(`- ${key}: light | n |`, 'claude', '2026-12-03'), id), 1, id);
}
assert.deepStrictEqual(M.pickRater(['codex', 'claude'], ['codex', 'gemini'], ms), { who: 'codex', todo: ['gemini'] });
assert.deepStrictEqual(M.pickRater(['claude'], ['codex', 'gemini'], ms), { who: 'claude', todo: ['codex', 'gemini'] });
assert.strictEqual(M.pickRater(['codex'], ['codex'], ms), null, 'nobody else to rate luna');

console.log('models ok');
