'use strict';
// isGo (bin/jam.cjs): the fast path that starts a go round at once. Loaded from the source (jam.cjs runs on require).
// 2026-12-05: word rules kept misfiring ("how did this round go", "okay how did it go" started go rounds and re-armed
// parked tasks). Now only a message that opens with a go starts one; anything else goes to the lead, who decides.
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'bin', 'jam.cjs'), 'utf8');
const pick = name => src.split('\n').find(l => l.startsWith(`const ${name} = `));
const isGo = new Function([pick('GO'), pick('isGo'), 'return isGo;'].join('\n'))();

test('a message that opens with a go starts a go round at once', () => {
  for (const t of ['go', 'okay go', 'go!', 'go pool test 3', 'go test the pool', 'go and push', 'do it, go', 'alright let\'s go', 'yeah do it', 'ship it'])
    assert.strictEqual(isGo(t), true, t);
});

test('a go verb inside a longer message is the lead\'s call (claude2 review of 5c9e8a5)', () => {
  for (const t of ['build me a plan for the throughput test', 'start thinking about unreal', 'do it later, first tell me', 'lets build it',
    'go if no other objections from other AIs are valid', 'go if no objections', 'go unless haiku objects', 'go after the review', 'go, but first tell me'])
    assert.strictEqual(isGo(t), false, t);
});

test('questions and chat never start one by themselves (the lead decides those)', () => {
  for (const t of ['how did this round go', 'okay how did it go', 'and how did it go', 'so how did it go', 'how did it go', 'did it go well',
    'what did we learn', 'should we go?', 'go?', 'before i give the go', 'how about push AND go', 'yeah you guys figure it out go'])
    assert.strictEqual(isGo(t), false, t);
});

test('the lead gets the decide rule in normal rounds', () => {
  assert.ok(/const LEAD_DECIDES = /.test(src));
  assert.ok(/\(mode === 'parallel' \|\| \(mode === 'quick' && ai === S\.meta\.lead\)\) \? \(ai === S\.meta\.lead \? LEAD_DECIDES/.test(src));   // also when the message goes to the lead alone
  assert.ok(/\(mode === 'parallel' \|\| mode === 'quick'\) && targets\.includes\(S\.meta\.lead\).*watchRelease/.test(src));   // and jam watches its release
});

test('a lock wake is not called a pool task, and a seat with nothing left is not woken (haiku, final check 2026-12-05)', () => {
  assert.ok(/kind: 'resume', ai, deps: \[\], pool: true/.test(src));
  assert.ok(/e\.kind === 'resume' && e\.pool\) return .*you took a pool task/.test(src));
  assert.ok(/if \(live\.nextTask\(bNow, ai, S\.meta\.members\) < 0\) \{ goRound\.held\.delete\(ai\); continue; \}/.test(src));
});
