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
assert.ok(ro.includes('codex = gpt-6-luna (medium) (light: reviews and tests; weak at complex edits)'), ro);
assert.ok(ro.includes('gemini = Gemini 3.8 Flash (High) (not rated yet)'));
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

// load/save round trip
const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jam-models-')), 'models.json');
assert.deepStrictEqual(M.load(f), {});
M.save(R, f); assert.deepStrictEqual(M.load(f), R);
assert.strictEqual(M.levelOf(R, 'gpt-6-luna (high)'), 1);
fs.rmSync(path.dirname(f), { recursive: true, force: true });

console.log('models ok');
