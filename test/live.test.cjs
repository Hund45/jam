// live.md lines, file-write detection for all three CLIs, the fresh-session threshold and agreed points on the board.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../lib/live.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-live-'));
const at = new Date(2026, 11, 1, 9, 5, 7);

// one line per event; newlines collapsed, files deduped, long summaries cut
assert.strictEqual(L.line({ ai: 'codex', state: 'done', summary: 'Added\n  the parser', files: ['a.cjs', 'a.cjs', 'b.cjs'], at }), '09:05:07 codex done: Added the parser [a.cjs, b.cjs]');
assert.strictEqual(L.line({ ai: 'gemini', summary: '', at }), '09:05:07 gemini working: -');
assert.ok(L.line({ ai: 'claude', summary: 'x'.repeat(500), at }).length < 200);
L.append(dir, { ai: 'claude', state: 'working', summary: 'started', at });
L.append(dir, { ai: 'claude', state: 'done', summary: 'shipped', files: ['lib/live.cjs'], at });
assert.deepStrictEqual(L.read(dir), ['09:05:07 claude working: started', '09:05:07 claude done: shipped [lib/live.cjs]']);
assert.deepStrictEqual(L.read(dir, 1), ['09:05:07 claude done: shipped [lib/live.cjs]']);
assert.deepStrictEqual(L.read(path.join(dir, 'missing')), []);
assert.ok(L.framingLine(L.liveFile(dir)).includes(L.liveFile(dir)));

// file writes: claude (Edit/Write), codex (file_change -> "edit"), agy (write_file, replace_file_content)
assert.strictEqual(L.writtenFile('edit  lib/a.cjs'), 'lib/a.cjs');
assert.strictEqual(L.writtenFile('write  test/x.test.cjs'), 'test/x.test.cjs');
assert.strictEqual(L.writtenFile('write_file  src/long/name…'), 'src/long/name');
assert.strictEqual(L.writtenFile('replace_file_content  bin/jam.cjs'), 'bin/jam.cjs');
assert.strictEqual(L.writtenFile('read_file  bin/jam.cjs'), null);
assert.strictEqual(L.writtenFile('bash  Check repo state'), null);

// reset on uncached input, not on cached re-reads; a total cap as backstop; claude never resets
assert.strictEqual(L.freshReason('codex', { in: 181344, cached: 156160 }), null, 'this jam, codex turn 1: 25k new');
assert.strictEqual(L.freshReason('gemini', { in: 1300000, cached: 1140000 }).why, 'uncached');
assert.strictEqual(L.freshReason('gemini', { in: 1600000, cached: 1550000 }).why, 'total');
assert.strictEqual(L.freshReason('claude', { in: 9e6, cached: 0 }), null);
assert.strictEqual(L.freshReason('codex', null), null);

// agreed points: parse, skip "none", add to the board once
assert.deepStrictEqual(L.parseAgreed('Sure:\n- Reset on uncached input\n- none\n  - live.md per session\nnot a point'), ['Reset on uncached input', 'live.md per session']);
assert.deepStrictEqual(L.parseAgreed('- none'), []);
const board = path.join(dir, 'board.md');
fs.writeFileSync(board, '- claude: wiring | files: bin/jam.cjs | doing');
assert.deepStrictEqual(L.addAgreed(board, ['Reset on uncached input', 'live.md per session'], at), ['Reset on uncached input', 'live.md per session']);
assert.deepStrictEqual(L.addAgreed(board, ['reset on uncached input', 'New point'], at), ['New point'], 'no duplicates');
assert.deepStrictEqual(L.addAgreed(board, ['New point'], at), []);
const b = fs.readFileSync(board, 'utf8');
assert.ok(b.startsWith('- claude: wiring | files: bin/jam.cjs | doing\n## Agreed'), b);
assert.strictEqual((b.match(/- agreed:/g) || []).length, 3);
assert.ok(L.agreedPrompt({ brief: 'B', board: '', convo: 'C' }).includes('(empty)'));

// live.md starts with a BOM (PowerShell 5.1), read() hides it
assert.strictEqual(fs.readFileSync(L.liveFile(dir), 'utf8').charCodeAt(0), 0xFEFF);
assert.ok(!L.read(dir)[0].startsWith('﻿'));
// "Decided:" / "**Agreed:**" prefixes are dropped
assert.deepStrictEqual(L.parseAgreed('- Decided: claude builds it\n- **Agreed:** BOM on live.md'), ['claude builds it', 'BOM on live.md']);
// gemini keeps a higher uncached limit than codex
assert.strictEqual(L.freshReason('gemini', { in: 365000, cached: 280000 }), null, '85k new: no reset');
assert.ok(L.freshReason('codex', { in: 365000, cached: 250000 }));

// board in prompts: every work line, only the last 10 agreed points, one header
const many = ['# split', '- claude: a | files: x.cjs | doing', ...Array.from({ length: 5 }, (_, s) => [`## Agreed (recorded by an AI at a session reset, 1${s}:00:00)`, ...Array.from({ length: 4 }, (_, i) => `- agreed: point ${s}.${i}`)]).flat()].join('\n');
const pb = L.boardForPrompt('﻿' + many).split('\n');
assert.deepStrictEqual(pb.slice(0, 3), ['# split', '- claude: a | files: x.cjs | doing', '## Agreed (recorded by AIs at session resets, newest last)']);
assert.strictEqual(pb.filter(l => l.startsWith('- agreed:')).length, 10);
assert.strictEqual(pb[pb.length - 1], '- agreed: point 4.3');
assert.strictEqual(L.boardForPrompt(''), '');
assert.strictEqual(L.boardForPrompt('- gemini: t | files: y | done'), '- gemini: t | files: y | done');

// agy: status lines glued onto the answer are split off; a plain answer stays whole
assert.deepStrictEqual(L.splitSteps('Checking `live.md` before replying.\nReading adapters.cjs.\n**The plan:**\n1. x'), { steps: ['Checking `live.md` before replying.', 'Reading adapters.cjs.'], answer: '**The plan:**\n1. x' });
assert.deepStrictEqual(L.splitSteps('Yes.\nIt works.'), { steps: [], answer: 'Yes.\nIt works.' });
assert.deepStrictEqual(L.splitSteps('Checking it.'), { steps: [], answer: 'Checking it.' }, 'a lone line is the answer');
const { _parse } = require('../lib/adapters.cjs');
const st = { text: '' }, acts = _parse('gemini', { event: 'result', result: { response: 'Checking x.\nDone, it works.', usage: {} } }, st, process.cwd());
assert.deepStrictEqual(acts, [{ say: 'Checking x.' }]); assert.strictEqual(st.text, 'Done, it works.');

// chains: "AFTER x and y" on the board (real lines from the 2026-12-01 jam)
const ms = ['claude', 'codex', 'gemini'];
const chain = [
  "- claude: rewrite the gemini branch of parse() | files: lib/adapters.cjs | done",
  "- gemini: AFTER claude's done: line appears in live.md, add gemini cases to test/say.test.cjs | files: test/say.test.cjs | doing",
  "- codex: AFTER claude and gemini are both done in live.md, review the whole uncommitted diff (git diff) | files: none | doing",
  "- codex: after gemini | files: x | done",                       // finished lines never wait
  "- agreed: after claude, all good",                             // not an AI line
].join('\n');
const W = L.waits(chain, ms);
assert.deepStrictEqual([...W], [['gemini', ['claude']], ['codex', ['claude', 'gemini']]]);
assert.deepStrictEqual([...L.waits('- codex: once Gemini has finished, review | doing', ms)], [['codex', ['gemini']]]);
assert.strictEqual(L.waits('- codex: review after the tests | doing', ms).size, 0, '"after" mid-line is not a chain');
// what happened that day: codex ended waiting at t=4, claude done at 2, gemini at 8 -> codex starts again
assert.deepStrictEqual(L.readyToResume(W, { claude: 2, codex: 4, gemini: 8 }), [{ ai: 'codex', deps: ['claude', 'gemini'] }]);
assert.deepStrictEqual(L.readyToResume(W, { claude: 2, codex: 9, gemini: 8 }), [], 'it ended after its deps: it saw them');
assert.deepStrictEqual(L.readyToResume(W, { claude: 2, codex: 4 }), [], 'gemini never ran: normal start, not a resume');
assert.deepStrictEqual(L.readyToResume(W, { claude: 2, codex: 4, gemini: 8 }, a => a === 'codex'), [], 'busy AIs are left alone');

// once-only actions belong to the lead
assert.ok(L.leadOnlyLine('claude', 'claude').includes('You are the lead'));
assert.ok(/The lead is claude: leave them to claude/.test(L.leadOnlyLine('codex', 'claude')));
assert.ok(L.leadOnlyLine('codex', 'claude').includes('git commit, push'));
assert.strictEqual(L.leadOnlyLine('codex', undefined), '');

fs.rmSync(dir, { recursive: true, force: true });
console.log('live ok');
