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
// 60k uncached for both (resumed sessions climbed 22k -> 101k per turn on 2026-12-01)
assert.strictEqual(L.freshReason('codex', { in: 244000, cached: 196000 }), null, '48k new: keep');
assert.strictEqual(L.freshReason('gemini', { in: 566000, cached: 502000 }).why, 'uncached', '64k new: reset');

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
const R = (o = {}) => ({ held: new Set(), starts: {}, ends: {}, boardDone: new Set(), ...o });
// held at launch: codex waits on claude and gemini; starts once both finished (in this round or done on the board)
assert.deepStrictEqual(L.heldAtLaunch(W, ['gemini', 'codex'], new Set()), ['gemini', 'codex']);
assert.deepStrictEqual(L.heldAtLaunch(W, ['gemini', 'codex'], new Set(['claude'])), ['codex'], 'claude done on the board: gemini starts now');
assert.deepStrictEqual(L.readyToResume(W, R({ held: new Set(['codex']), ends: { gemini: 8 } })), [], 'claude not finished yet');
assert.deepStrictEqual(L.readyToResume(W, R({ held: new Set(['codex']), ends: { gemini: 8 }, boardDone: new Set(['claude']) })), [{ ai: 'codex', deps: ['claude', 'gemini'] }], 'done in an earlier round counts');
// backup for an AI that ran anyway and ended waiting: compare with when its turn STARTED (the race from that day)
assert.deepStrictEqual(L.readyToResume(W, R({ starts: { codex: 3 }, ends: { claude: 2, codex: 9, gemini: 8 } })), [{ ai: 'codex', deps: ['claude', 'gemini'] }], 'gemini ended at 8, during codex turn 3..9');
assert.deepStrictEqual(L.readyToResume(W, R({ starts: { codex: 9 }, ends: { claude: 2, codex: 10, gemini: 8 } })), [], 'started after its deps: it saw them');
assert.deepStrictEqual(L.readyToResume(W, R({ starts: { codex: 3 }, ends: { claude: 2, codex: 9, gemini: 8 } }), a => a === 'codex'), [], 'busy AIs are left alone');
// a turn that ended without finishing (stopped, failed, broke off) releases nobody
assert.deepStrictEqual(L.readyToResume(W, R({ held: new Set(['codex']), ends: { claude: 5, gemini: 8 }, finished: { gemini: 8 } })), [], 'claude broke off: codex stays held');
assert.deepStrictEqual(L.readyToResume(W, R({ held: new Set(['codex']), ends: { claude: 5, gemini: 8 }, finished: { gemini: 8 }, boardDone: new Set(['claude']) })).length, 1, 'its | done board line still releases');
// released by claude's board line at 10 (finished counted as 9); claude's turn ends at 12, codex's at 15: no 2nd release
assert.deepStrictEqual(L.readyToResume(new Map([['codex', ['claude']]]), R({ starts: { claude: 1, codex: 10 }, ends: { claude: 12, codex: 15 }, finished: { claude: 9 }, boardDone: new Set(['claude']) })), [], 'no double release');
// edit warnings: a task waiting AFTER the editor is not a conflict; an open task of someone else is
{
  const ms3 = ['claude', 'codex', 'gemini'];
  const bd = '- claude: wave | files: wave/wave.cjs | doing\n- codex: AFTER claude, add --speed | files: wave/wave.cjs | doing\n- gemini: tests | files: test/a.cjs | doing';
  assert.strictEqual(L.conflictOwner(bd, ms3, 'claude', 'C:\\x\\wave\\wave.cjs'), null, 'codex waits after claude: no warning');
  assert.strictEqual(L.conflictOwner(bd, ms3, 'claude', 'a.cjs'), 'gemini', 'someone else\'s open task');
  assert.strictEqual(L.conflictOwner(bd, ms3, 'gemini', 'wave.cjs'), 'claude');
  assert.strictEqual(L.conflictOwner(bd.replace('test/a.cjs | doing', 'test/a.cjs | done'), ms3, 'claude', 'a.cjs'), null, 'done frees the file');
}
// board paths match by trailing segments, not by basename (2026-12-03 review)
{
  const bd = '- gemini: x | files: lib/a.cjs | doing';
  assert.strictEqual(L.conflictOwner(bd, ['claude', 'gemini'], 'claude', 'C:\\p\\src\\a.cjs'), null, 'src/a.cjs is not lib/a.cjs');
  assert.strictEqual(L.conflictOwner(bd, ['claude', 'gemini'], 'claude', 'C:\\p\\Lib\\a.cjs'), 'gemini', 'same file, other case/slashes');
  assert.ok(L.samePath('a.cjs', 'C:/p/lib/a.cjs') && L.samePath('C:\\p\\lib\\a.cjs', 'lib/a.cjs') && !L.samePath('b/a.cjs', 'lib/a.cjs'));
}
assert.ok(L.finishedTurn({ ok: true, text: 'all good\ndone: built x (a.cjs)' }));
assert.ok(L.finishedTurn({ ok: true, text: '**done:** built x' }), 'markdown bold');
assert.ok(!L.finishedTurn({ ok: true, text: 'Now wiring the tests.' }), 'broke off mid-work');
assert.ok(!L.finishedTurn({ ok: false, cancelled: true, text: 'done: x' }), 'cancelled');
assert.deepStrictEqual([...L.doneOnBoard(chain, ms)], ['claude', 'codex']);

// issues: lines for me (or all) from others; the hook reads only what is new
const live2 = [
  '﻿12:00:01 codex issue → claude: readyToResume ignores held AIs [lib/live.cjs]',
  '12:00:02 gemini issue -> all: npm test fails on node 18',
  '12:00:03 claude issue → codex: wrong file',
  '12:00:04 codex working: issue → claude in a status line does not count',
  '12:00:05 gemini done: fixed the issue → claude thing',
].join('\n');
assert.deepStrictEqual(L.issuesFor(live2, 'claude'), ['12:00:01 codex issue → claude: readyToResume ignores held AIs [lib/live.cjs]', '12:00:02 gemini issue -> all: npm test fails on node 18']);
assert.deepStrictEqual(L.issuesFor(live2, 'gemini'), []);
const lf = path.join(dir, 'live2.md'); fs.writeFileSync(lf, 'a\n');
assert.deepStrictEqual(L.readFrom(lf, 0), { text: 'a\n', size: 2 });
fs.appendFileSync(lf, 'b\n'); assert.deepStrictEqual(L.readFrom(lf, 2), { text: 'b\n', size: 4 });
assert.deepStrictEqual(L.readFrom(lf, 4), { text: '', size: 4 });
assert.strictEqual(L.readFrom(path.join(dir, 'nope'), 7).size, 7);
assert.ok(L.leadOnlyLine('codex', 'claude').includes('unless the user or the board names you'));

// once-only actions belong to the lead
assert.ok(L.leadOnlyLine('claude', 'claude').includes('You are the lead'));
assert.ok(/The lead is claude: leave them to claude/.test(L.leadOnlyLine('codex', 'claude')));
assert.ok(L.leadOnlyLine('codex', 'claude').includes('git commit, push'));
assert.strictEqual(L.leadOnlyLine('codex', undefined), '');

// board in prompts: finished tasks and "no part" lines fold into one line; the last 4 finished stay; open tasks stay
const big = ['- claude: open | files: a | doing', ...Array.from({ length: 6 }, (_, i) => `- claude: t${i} | files: x | done`), '- gemini: no part (not in this jam)', '- gemini: no part (not in this jam)', '- codex: AFTER claude, review | files: none | doing'].join('\n');
const fb = L.boardForPrompt(big).split('\n');
assert.strictEqual(fb[0], '(4 earlier finished tasks not shown; the board file has them all)');
assert.ok(fb.includes('- claude: open | files: a | doing') && fb.includes('- codex: AFTER claude, review | files: none | doing'));
assert.strictEqual(fb.filter(l => /no part/.test(l)).length, 2, 'last 4 finished: t4, t5 and both no-part lines');
assert.ok(!fb.includes('- claude: t3 | files: x | done'));

// codex reports running session totals: a turn is the difference to the last turn's totals
{
  const { _parse: P } = require('../lib/adapters.cjs');
  const s1 = { text: '', base: { in: 137415, cached: 91520, out: 624 } };
  P('codex', { type: 'turn.completed', usage: { input_tokens: 175379, cached_input_tokens: 122240, output_tokens: 762, reasoning_output_tokens: 49 } }, s1, process.cwd());
  assert.deepStrictEqual(s1.usage, { in: 37964, cached: 30720, out: 138 });
  assert.deepStrictEqual(s1.sessionUsage, { in: 175379, cached: 122240, out: 762 });
  const s2 = { text: '', base: { in: 379678, cached: 317824, out: 900 } };          // new session: totals restart
  P('codex', { type: 'turn.completed', usage: { input_tokens: 20811, cached_input_tokens: 12416, output_tokens: 300 } }, s2, process.cwd());
  assert.deepStrictEqual(s2.usage, { in: 20811, cached: 12416, out: 300 });
  const s3 = { text: '' };                                                            // fresh: no base
  P('codex', { type: 'turn.completed', usage: { input_tokens: 5000, cached_input_tokens: 0, output_tokens: 10 } }, s3, process.cwd());
  assert.deepStrictEqual(s3.usage, { in: 5000, cached: 0, out: 10 });
}

fs.rmSync(dir, { recursive: true, force: true });
console.log('live ok');

// A finished go turn closes the AI's first open board line whose AFTER deps are done (2026-12-03)
{
  const ms = ['claude', 'copilot', 'opencode'];
  const bd = '- claude: fix x | files: a.cjs | doing\n- copilot: AFTER claude, review | files: none | doing\n- claude: AFTER copilot, commit | files: none | doing';
  const b1 = L.markDone(bd, 'claude', ms);
  assert.ok(b1.split('\n')[0].endsWith('| done') && b1.split('\n')[2].endsWith('| doing'), 'first line only; AFTER copilot stays open');
  assert.strictEqual(L.markDone(b1, 'claude', ms), b1, 'nothing more for claude until copilot is done');
  const b2 = L.markDone(b1, 'copilot', ms);
  assert.ok(b2.split('\n')[1].endsWith('| done'));
  assert.ok(L.markDone(b2, 'claude', ms).split('\n')[2].endsWith('| done'), 'now the commit line closes');
  assert.strictEqual(L.markDone('- opencode: no task | files: none', 'opencode', ms), '- opencode: no task | files: none | done', 'a line without a status gets one');
  assert.strictEqual(L.markDone(bd, 'opencode', ms), bd, 'no line: unchanged');
}
