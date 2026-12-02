'use strict';
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), os = require('os');
const h = require('../lib/handoff.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'jam-handoff-'));
const NOW = '# NOW\n\n## Active focus\n- x\n\n## Handoff log (newest first)\n- 2026-12-01 codex: older line\n';

test('handoffFile: only a file with a Handoff log section; off switch', () => {
  const d = tmp(); fs.mkdirSync(path.join(d, 'memory'));
  assert.strictEqual(h.handoffFile({}, d), null);                                         // missing
  fs.writeFileSync(path.join(d, 'memory', 'NOW.md'), '# notes\n');
  assert.strictEqual(h.handoffFile({}, d), null);                                         // no section
  fs.writeFileSync(path.join(d, 'memory', 'NOW.md'), NOW);
  assert.strictEqual(h.handoffFile({}, d), path.join(d, 'memory', 'NOW.md'));
  assert.strictEqual(h.handoffFile({ JAM_HANDOFF_FILE: 'off' }, d), null);
});

test('doneTasks / shortTask read board task lines', () => {
  const b = '- claude: build X | files: a | done\n- codex (light model): review | files: none | doing\n## Agreed\n- agreed: y';
  assert.deepStrictEqual(h.doneTasks(b), ['- claude: build X | files: a | done']);
  assert.strictEqual(h.shortTask('- codex (light model): review it | files: none | done'), 'codex: review it');
});

test('writeOnExit: writes the session\'s new done tasks under the header, newest first', () => {
  const d = tmp(), f = path.join(d, 'NOW.md'); fs.writeFileSync(f, NOW);
  const start = h.snapshot(f, '- claude: old task | files: a | done');
  const board = '- claude: old task | files: a | done\n- claude: new task | files: b | done\n- codex: later | files: none | doing';
  const line = h.writeOnExit(start, board, { lead: 'claude', date: '2026-12-02', cwd: '/x/jam' });
  assert.strictEqual(line, '- 2026-12-02 claude (jam auto in jam): claude: new task');
  const out = fs.readFileSync(f, 'utf8');
  assert.ok(out.includes('## Handoff log (newest first)\n' + line + '\n- 2026-12-01 codex: older line'));
});

test('writeOnExit: nothing when an AI already wrote, or nothing new is done', () => {
  const d = tmp(), f = path.join(d, 'NOW.md'); fs.writeFileSync(f, NOW);
  const board = '- claude: task | files: a | done';
  assert.strictEqual(h.writeOnExit(h.snapshot(f, board), board), '');                    // nothing new
  const start = h.snapshot(f, '');
  const later = new Date(Date.now() + 5000); fs.utimesSync(f, later, later);               // touched during the session
  assert.strictEqual(h.writeOnExit(start, board), '');
  assert.strictEqual(fs.readFileSync(f, 'utf8'), NOW);
});

test('handoffLine: only with a file', () => {
  assert.strictEqual(h.handoffLine(null), '');
  assert.ok(h.handoffLine('C:/m/NOW.md').includes('C:/m/NOW.md'));
});
