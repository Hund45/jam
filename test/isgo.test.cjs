'use strict';
// isGo (bin/jam.cjs): which user messages start a go round. Loaded from the source (jam.cjs runs on require).
// 2026-12-05: "how did this round go" counted as go and re-armed parked tasks several times.
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'bin', 'jam.cjs'), 'utf8');
const pick = name => src.split('\n').find(l => l.startsWith(`const ${name} = `));
const isGo = new Function([pick('GO'), pick('GO_END'), pick('QUESTION'), pick('isGo'), 'return isGo;'].join('\n'))();

test('go messages from real jams start a go round', () => {
  for (const t of ['go', 'okay go', 'go pool test 3', 'go test the pool', 'lets build it', 'yeah you guys figure it out go']) assert.strictEqual(isGo(t), true, t);
});

test('questions are never a go, with or without "?"', () => {
  for (const t of ['how did this round go', 'how did it go', 'did it go well', 'what did we learn', 'should we go?', 'go?', 'before i give the go'])
    assert.strictEqual(isGo(t), false, t);
});
