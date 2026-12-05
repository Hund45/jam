'use strict';
// One builder per request (lib/live.cjs builderFor/oneBuilderLine): a build asked of several AIs in one round is
// done by one of them, so they do not make two versions of one component (TouchDesigner, 2026-12-03).
const test = require('node:test');
const assert = require('assert');
const L = require('../lib/live.cjs');

const members = ['claude', 'copilot', 'opencode', 'gemini', 'codex'];

test('builderFor: the lead when it is in the round, else the first addressed member', () => {
  assert.strictEqual(L.builderFor(['claude', 'codex'], 'claude', members), 'claude');
  assert.strictEqual(L.builderFor(['codex', 'claude'], 'claude', members), 'claude', 'order of addressing does not matter');
  assert.strictEqual(L.builderFor(['codex', 'copilot'], 'claude', members), 'codex', 'no lead: the first one the user addressed (codex review)');
  assert.strictEqual(L.builderFor(['copilot', 'codex'], 'claude', members), 'copilot');
});

test('builderFor: nothing to decide with one AI or none', () => {
  assert.strictEqual(L.builderFor(['codex'], 'claude', members), null);
  assert.strictEqual(L.builderFor([], 'claude', members), null);
  assert.strictEqual(L.builderFor(undefined, 'claude', members), null);
  assert.strictEqual(L.builderFor(['codex', 'ghost'], 'claude', members), null, 'unknown names do not count');
});

test('oneBuilderLine: the builder builds alone and hands over; the others wait for it', () => {
  assert.match(L.oneBuilderLine('claude', 'claude'), /you build it alone/);
  assert.match(L.oneBuilderLine('claude', 'claude'), /hand over on the board/);
  const other = L.oneBuilderLine('codex', 'claude');
  assert.match(other, /claude builds it; you do not build a second version/);
  assert.match(other, /once claude hands over/);
  assert.strictEqual(L.oneBuilderLine('codex', null), '');
});

test('board lines with a note after the name ("codex (light model): AFTER claude") still count', () => {
  const b = '- claude: effect | files: a | done\n- codex (light model): AFTER claude, panel | files: none | doing\n- copilot (light model): AFTER codex, check | files: none | doing';
  assert.deepStrictEqual([...L.waits(b, members)], [['codex', ['claude']], ['copilot', ['codex']]]);
  assert.ok(L.doneOnBoard(b.replace(/panel \| files: none \| doing/, 'panel | files: none | done'), members).has('codex'));
});

test('doneOnBoard: an old done line does not make an AI done while a new task of its own is open', () => {
  const b = '- claude: old task | files: a | done\n- claude: Tint knob | files: TD | doing\n- codex (light model): AFTER claude, slider | files: TD | doing';
  assert.ok(!L.doneOnBoard(b, members).has('claude'));
  assert.ok(L.doneOnBoard(b.replace('Tint knob | files: TD | doing', 'Tint knob | files: TD | done'), members).has('claude'));
  const loop = '- claude: effect | files: a | done\n- codex: AFTER claude, panel | files: b | doing\n- claude: AFTER codex, final review | files: none | doing';
  assert.ok(L.doneOnBoard(loop, members).has('claude'), 'a waiting line of its own does not hold the others');
});

test('doneOnBoard: a waiting task whose deps are done is open (kaleidoscope run, 2026-12-04)', () => {
  const b = ['- codex: old panel | files: TD | done', '- copilot: old check | files: none | done',
    '- claude: kaleidoscope | files: TD | done',
    '- codex (light model): AFTER claude, on-screen panel | files: TD | doing',
    '- copilot (light model): AFTER codex, glow pass | files: TD | doing'].join('\n');
  const d = L.doneOnBoard(b, members);
  assert.ok(d.has('claude'));
  assert.ok(!d.has('codex'), 'old done lines do not make codex done while its panel is open');
  assert.ok(d.has('copilot'), 'copilot still waits for codex, so its line is not open yet');
  const ready = L.readyToResume(L.waits(b, members), { finished: {}, ends: {}, starts: {}, held: new Set(['copilot']), boardDone: d });
  assert.deepStrictEqual(ready, [], 'copilot is not released');
  const d2 = L.doneOnBoard(b.replace('on-screen panel | files: TD | doing', 'on-screen panel | files: TD | done'), members);
  assert.ok(d2.has('codex') && !d2.has('copilot'), 'once codex is done, copilot\'s task is open');
});

test('readyToResume with the board: a dep with a pending task holds, a review loop does not', () => {
  const b = ['- codex: old | files: TD | done', '- copilot: old | files: none | done', '- claude: kaleido | files: TD | done',
    '- codex (light model): AFTER claude, panel | files: TD | doing',
    '- copilot (light model): AFTER codex, glow | files: TD | doing',
    '- opencode: AFTER copilot, review | files: none | doing'].join('\n');
  const r = { finished: { copilot: 5 }, ends: { copilot: 5 }, starts: {}, held: new Set(['codex', 'copilot', 'opencode']), board: b, members };
  assert.deepStrictEqual(L.readyToResume(L.waits(b, members), r).map(x => x.ai), ['codex'], 'only codex; a finished copilot turn does not release opencode');
  const loop = '- claude: effect | files: a | done\n- codex: AFTER claude, panel | files: b | doing\n- claude: AFTER codex, final review | files: none | doing';
  const r2 = { finished: {}, ends: {}, starts: {}, held: new Set(['codex', 'claude']), board: loop, members };
  assert.deepStrictEqual(L.readyToResume(L.waits(loop, members), r2).map(x => x.ai), ['codex'], 'claude\'s review waiting on codex does not hold codex');
});

test('chain with a later check by the first AI: a waiting dep is still pending, at launch and on resume (Unreal 2026-12-05)', () => {
  const m = ['claude', 'codex', 'opencode', 'haiku'];
  const b = ['- opencode: HUD | files: UI | done',
    '- haiku: AFTER opencode, PIE test | files: none | todo',
    '- claude: AFTER haiku, weapon seam | files: BP | doing',
    '- codex: AFTER claude, pickup | files: Pickups | todo',
    '- opencode: AFTER codex, impact FX | files: FX | todo',
    '- haiku: AFTER opencode, check v2 | files: none | todo'].join('\n');
  const W = L.waits(b, m);
  assert.deepStrictEqual(L.heldAtLaunch(W, ['codex', 'opencode'], L.doneOnBoard(b, m), b, m), ['codex', 'opencode'],
    'opencode waits: codex has not built its pickup yet');
  const r = { finished: { codex: 2 }, ends: { codex: 2, opencode: 1 }, starts: { codex: 1, opencode: 1 }, held: new Set(), board: b, members: m };
  assert.deepStrictEqual(L.readyToResume(W, r, a => a === 'claude'), [], 'a "waiting" turn of codex does not release opencode');
  const b2 = b.replace('weapon seam | files: BP | doing', 'weapon seam | files: BP | done').replace('PIE test | files: none | todo', 'PIE test | files: none | done');
  const r2 = { finished: { claude: 3 }, ends: {}, starts: {}, held: new Set(['codex', 'opencode']), board: b2, members: m };
  assert.deepStrictEqual(L.readyToResume(L.waits(b2, m), r2).map(x => x.ai), ['codex'], 'claude done: codex goes, opencode still waits');
});

test('readyToResume: a dep that is still running is not done', () => {
  const r = { finished: { codex: 1 }, ends: { codex: 1 }, starts: {}, held: new Set(['copilot']), boardDone: new Set(['codex']) };
  assert.deepStrictEqual(L.readyToResume(new Map([['copilot', ['codex']]]), r, a => a === 'codex'), []);
  assert.strictEqual(L.readyToResume(new Map([['copilot', ['codex']]]), r, () => false).length, 1);
});

test('board states: hold never starts and holds its followers; go arms it; jam writes doing; done closes todo', () => {
  const b = ['- claude: effect | files: TD | done',
    '- codex: AFTER claude, panel | files: TD | hold',
    '- copilot: AFTER codex, glow | files: TD | todo'].join('\n');
  assert.deepStrictEqual([...L.waits(b, members).keys()], ['copilot'], 'a hold line is never started');
  assert.ok(!L.doneOnBoard(b, members).has('codex'), 'a parked task is still open');
  const r = { finished: {}, ends: {}, starts: {}, held: new Set(['copilot']), board: b, members };
  assert.deepStrictEqual(L.readyToResume(L.waits(b, members), r), [], 'copilot waits for the parked codex');
  const armed = L.armHolds(b);
  assert.match(armed, /panel \| files: TD \| todo$/m);
  assert.deepStrictEqual(L.readyToResume(L.waits(armed, members), { ...r, held: new Set(['codex', 'copilot']), board: armed }).map(x => x.ai), ['codex']);
  const doing = L.markDoing(armed, 'codex', members);
  assert.match(doing, /panel \| files: TD \| doing$/m);
  assert.strictEqual(L.markDoing(doing, 'copilot', members), doing, 'copilot\'s dep is not done: no doing yet');
  assert.match(L.markDone(doing, 'codex', members), /panel \| files: TD \| done$/m);
  assert.match(L.markDone(L.markDone(doing, 'codex', members), 'copilot', members), /glow \| files: TD \| done$/m, 'todo -> done, no "todo | done"');
  assert.strictEqual(L.markDone(b, 'codex', members), b, 'a parked task is not closed by a turn ending');
});

test('go arms only the current plan; a stopped turn is parked, not stuck at doing (opencode review)', () => {
  const b = ['- codex: AFTER claude, tint on the old project | files: TD | hold', '- claude: old effect | files: TD | done',
    '- claude: kaleido | files: TD | done', '- codex: AFTER claude, panel | files: TD | hold'].join('\n');
  const armed = L.armHolds(b);
  assert.match(armed, /old project \| files: TD \| hold$/m, 'a leftover above the last done line stays parked');
  assert.match(armed, /panel \| files: TD \| todo$/m);
  const stuck = '- codex: AFTER claude, panel | files: TD | doing\n- copilot: AFTER codex, glow | files: TD | todo';
  assert.strictEqual(L.parkStopped(stuck, 'codex'), stuck.replace('| doing', '| hold'));
  assert.strictEqual(L.parkStopped(stuck, 'copilot'), stuck, 'only the stopped AI');
});

test('resolveMention: punctuation, model names, two seats on one model, unknown names', () => {
  const m = ['claude', 'opencode', 'codex'], models = { claude: 'claude-opus-5-5', opencode: 'opencode/deepseek-v4.1-flash-free', codex: 'gpt-6-luna' };
  assert.deepStrictEqual(L.resolveMention('@opencode,', m, models), { ai: 'opencode' }, 'the comma the user typed');
  assert.deepStrictEqual(L.resolveMention('@deepseek', m, models), { ai: 'opencode' });
  assert.deepStrictEqual(L.resolveMention('@ALL:', m, models), { all: true });
  assert.match(L.resolveMention('@luna', [...m, 'copilot'], { ...models, copilot: 'gpt-6-luna' }).error, /matches @codex and @copilot/);
  assert.match(L.resolveMention('@bob', m, models).error, /nobody here is called @bob/);
});

// Locks (2026-12-05): "| lock: editor" lets independent tasks run in parallel while one shared resource stays serial.
test('a lock holds a second task with the same lock; another lock or none runs in parallel', () => {
  const M = ['claude', 'codex', 'opencode', 'haiku'];
  const b = [
    '- claude: seam | files: a | done',
    '- codex: AFTER claude, pickup assets | files: P/* | lock: editor | doing',
    '- opencode: AFTER claude, FX assets | files: F/* | lock: editor | todo',
    '- haiku: AFTER claude, docs | files: d.md | todo',
  ].join('\n');
  assert.strictEqual(L.lockedBy(b, M, 'opencode'), 'codex');
  assert.strictEqual(L.lockedBy(b, M, 'haiku'), null);                       // no lock: free to run
  assert.strictEqual(L.lockedBy(b.replace('lock: editor | doing', 'lock: pie | doing'), M, 'opencode'), null);
  assert.strictEqual(L.lockedBy(b.replace('lock: editor | doing', 'lock: editor | done'), M, 'opencode'), null);
  assert.strictEqual(L.lockOf('- x: y | lock: Level-Save | todo'), 'level-save');
  // held only for the lock (no AFTER deps left): readyToResume offers it again, the caller re-checks the lock
  const r = L.readyToResume(new Map(), { held: new Set(['haiku']), starts: {}, ends: {}, finished: {}, boardDone: new Set() });
  assert.deepStrictEqual(r, [{ ai: 'haiku', deps: [] }]);
});

test('a dep parked above the last done line is named as the blocker', () => {
  const M = ['claude', 'codex', 'opencode', 'haiku'];
  const b = [
    '- opencode: AFTER claude, old scratch test | files: none | hold',
    '- opencode: UI | files: U/* | done',
    '- haiku: AFTER opencode, PIE test | files: none | todo',
  ].join('\n');
  assert.deepStrictEqual(L.heldAtLaunch(L.waits(b, M), ['haiku'], L.doneOnBoard(b, M), b, M), ['haiku']);
  assert.deepStrictEqual(L.parkedBlockers(b, M, 'haiku'), ['opencode: AFTER claude, old scratch test | files: none | hold']);
  // a hold of the current plan (below the last done line) is not a leftover: go arms it
  const cur = b.split('\n').slice(1).concat('- opencode: new step | hold').join('\n');
  assert.deepStrictEqual(L.parkedBlockers(cur, M, 'haiku'), []);
});

test('out-of-order board: a dep written below its dependent still holds it until done (opencode review e4d19a6)', () => {
  const M = ['claude', 'codex', 'opencode', 'haiku'];
  const b = [
    '- codex: AFTER claude, pickup | files: P/* | todo',
    '- claude: seam | files: S | doing',
  ].join('\n');
  assert.deepStrictEqual(L.heldAtLaunch(L.waits(b, M), ['codex'], L.doneOnBoard(b, M), b, M), ['codex']);
  const d = b.replace('| doing', '| done');
  assert.deepStrictEqual(L.heldAtLaunch(L.waits(d, M), ['codex'], L.doneOnBoard(d, M), d, M), []);
});

// Stale doing (opencode review 42ef7ff): a "| doing" whose seat does not work holds no lock and is parked.
test('a doing line of an idle seat holds no lock; parkIdleDoing parks only idle seats', () => {
  const M = ['claude', 'codex', 'opencode', 'haiku'];
  const b = ['- codex: pickup | lock: editor | doing', '- opencode: fx | lock: editor | todo', '- claude: plan | doing'].join('\n');
  assert.strictEqual(L.lockedBy(b, M, 'opencode', a => a === 'codex'), 'codex');   // codex really works: held
  assert.strictEqual(L.lockedBy(b, M, 'opencode', () => false), null);             // Ctrl-C leftover: free
  const r = L.parkIdleDoing(b, M, a => a === 'claude');
  assert.deepStrictEqual(r.ais, ['codex']);
  assert.match(r.board, /codex: pickup \| lock: editor \| hold/);
  assert.match(r.board, /claude: plan \| doing/);
  assert.deepStrictEqual(L.parkIdleDoing(b, M).ais, ['codex', 'claude']);         // jam start: all are leftovers
});

test('worker seats sit out plain messages but answer when named, tasked, leading or on go', () => {
  const M = ['claude', 'claude2', 'codex'], w = ['claude2', 'codex'];
  const board = '- codex: AFTER claude, x | todo';
  assert.deepStrictEqual(L.answering(M, { text: 'how did it go', board, lead: 'claude', namedOnly: w }), ['claude', 'codex']);
  assert.deepStrictEqual(L.answering(M, { text: 'claude2 look', board: '', lead: 'claude', namedOnly: w }), ['claude', 'claude2']);
  assert.deepStrictEqual(L.answering(M, { text: 'go', board: '', lead: 'claude', go: true, namedOnly: w }), M);
});

// Scale step 3 (2026-12-05): task IDs and the pool.
test('AFTER #id waits for exactly that task; boards without ids parse as before', () => {
  const M = ['claude', 'claude2', 'codex'];
  const b = [
    '- claude: seam | id: seam | files: S | doing',
    '- claude: docs | files: D | todo',
    '- codex: AFTER #seam, pickup | files: P | todo',
  ].join('\n');
  assert.strictEqual(L.nextTask(b, 'codex', M), -1);                          // seam not done yet
  assert.strictEqual(L.hasTodo(b, 'codex'), true);
  const d = b.replace('| doing', '| done');
  assert.strictEqual(L.nextTask(d, 'codex', M), 2);                           // claude's docs line does not hold it
  assert.match(L.markDoing(d, 'codex', M), /codex: AFTER #seam, pickup \| files: P \| doing/);
  assert.deepStrictEqual(L.idDeps('- x: AFTER #a and #b-2, y | id: c | todo'), ['a', 'b-2']);
  assert.strictEqual(L.idOf('- x: y | id: Seam | todo'), 'seam');
  const old = '- claude: a | done\n- codex: AFTER claude, b | todo';            // no ids: unchanged behaviour
  assert.strictEqual(L.nextTask(old, 'codex', M), 1);
});

test('a free seat claims the first pool line of its level; deps, ids and locks are respected', () => {
  const M = ['claude', 'claude2', 'claude3', 'haiku'];
  const level = a => (a === 'haiku' ? 1 : 3);
  const b = [
    '- claude: seam | id: seam | doing',
    '- any(strong): pickup | files: P | lock: editor | todo',
    '- any(strong): AFTER #seam, fx | files: F | todo',
    '- any: notes | files: N | todo',
  ].join('\n');
  const c = L.claimPool(b, M, 'claude2', level);
  assert.strictEqual(c.line, 1);
  assert.match(c.board, /- claude2 \(from any strong\): pickup \| files: P \| lock: editor \| doing/);
  assert.strictEqual(L.claimPool(c.board, M, 'claude3', level, () => true).line, 3);   // fx waits on #seam, lock taken
  assert.strictEqual(L.claimPool(b, M, 'haiku', level).line, 3);                       // light seat: only "any"
  const seamDone = c.board.replace('seam | id: seam | doing', 'seam | id: seam | done');
  assert.strictEqual(L.claimPool(seamDone, M, 'claude3', level, () => true).line, 2);
  // the claimed line is the seat's own task now: its done: closes it
  assert.match(L.markDone(c.board, 'claude2', M), /claude2 \(from any strong\): pickup .*\| done/);
  assert.strictEqual(L.claimPool('- claude: x | done', M, 'claude2', level), null);
});

test('a light seat is not promised strong pool work (opencode issue on 38af462)', () => {
  const M = ['claude', 'haiku'], level = a => (a === 'haiku' ? 1 : 3);
  const b = '- any(strong): x | todo';
  assert.strictEqual(L.claimPool(b, M, 'haiku', level), null);                 // the go pre-check uses the real level now
  assert.strictEqual(L.claimPool(b, M, 'claude', level).line, 0);
});

test('hasDoing reads only the seat\'s own lines (live pool test: claude2 looked busy while opencode worked)', () => {
  const b = '- opencode: review | doing\n- any: b | todo\n- claude2 (from any): a | doing';
  assert.strictEqual(L.hasDoing(b, 'claude'), false);
  assert.strictEqual(L.hasDoing(b, 'claude2'), true);
  assert.strictEqual(L.hasDoing('- opencode: review | doing', 'claude2'), false);
});

// Pool test follow-ups (2026-12-05).
test('idReady: a seat waiting on AFTER #id becomes startable once the ids are done', () => {
  const M = ['claude', 'claude2', 'haiku'];
  const b = ['- claude (from any strong): A | id: pa | doing', '- claude2 (from any): B | id: pb | done', '- haiku: AFTER #pa and #pb, check | todo'].join('\n');
  assert.strictEqual(L.idReady(b, M, 'haiku'), -1);
  assert.strictEqual(L.idReady(b.replace('| doing', '| done'), M, 'haiku'), 2);
  assert.strictEqual(L.idReady('- haiku: AFTER claude, x | todo\n- claude: y | done', M, 'haiku'), -1);   // name deps: readyToResume's job
});

test('taskGoal picks the task whose files the commits changed, not the last done line', () => {
  const b = [
    '- claude: jam fix | files: jam lib/live.cjs, bin/jam.cjs, test/* | done when: npm test passes | done',
    '- claude: weapon seam v2 | files: BP_FirstPersonCharacter, JAM_CONTRACT.md | done when: PIE fires 10 shots | done',
  ].join('\n');
  assert.strictEqual(L.taskGoal(b, 'claude').doneWhen, 'PIE fires 10 shots');                  // old behaviour, no files
  assert.strictEqual(L.taskGoal(b, 'claude', ['lib/live.cjs']).doneWhen, 'npm test passes');
  assert.strictEqual(L.taskGoal(b, 'claude', ['test/builder.test.cjs']).doneWhen, 'npm test passes');   // dir/* matches
  assert.strictEqual(L.taskGoal(b, 'claude', ['README.md']), null);                              // none matches: no goal
});

test('taskGoal file match: dir/* needs whole segments; bare Unreal asset names match their .uasset (claude2 review)', () => {
  const b = '- claude: jam | files: test/* | done when: tests | done\n- claude: seam | files: BP_FirstPersonCharacter, JAM_CONTRACT.md | done when: PIE | done';
  assert.strictEqual(L.taskGoal(b, 'claude', ['contest/x.js']), null);
  assert.strictEqual(L.taskGoal(b, 'claude', ['src/latest/x.js']), null);
  assert.strictEqual(L.taskGoal(b, 'claude', ['test/a.test.cjs']).doneWhen, 'tests');
  assert.strictEqual(L.taskGoal(b, 'claude', ['Content/FirstPerson/Blueprints/BP_FirstPersonCharacter.uasset']).doneWhen, 'PIE');
});

test('taskGoal ignores the repo name at the start of files: (claude2 review of a04de74)', () => {
  const b = '- claude: old jam task | files: jam lib/review.cjs | done when: old goal | done';
  assert.strictEqual(L.taskGoal(b, 'claude', ['bin/jam.cjs'], 'jam'), null);                 // "jam" is the repo, not bin/jam.cjs
  assert.strictEqual(L.taskGoal(b, 'claude', ['lib/review.cjs'], 'jam').doneWhen, 'old goal');
});

test('a [jam #id] commit tag picks that task\'s goal, whoever owns it (opencode idea)', () => {
  const b = '- claude: old | files: jam lib/x.cjs | done when: old goal | done\n- claude2 (from any): b2 | id: pb2 | done when: b.txt has it | done';
  assert.strictEqual(L.commitTag('fix the pool [jam #pb2]'), 'pb2');
  assert.strictEqual(L.commitTag('no tag here'), null);
  assert.deepStrictEqual(L.goalById(b, 'PB2'), { task: 'b2', doneWhen: 'b.txt has it' });
  assert.strictEqual(L.goalById(b, 'nope'), null);
});
