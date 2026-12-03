'use strict';
// Participation (MISSION.md): what each seat's corrections changed.
const test = require('node:test');
const assert = require('assert');
const live = require('../lib/live.cjs');

test('issueScore: issues per raising seat, and their fixed / rejected answers', () => {
  const notes = [
    '10:00:00 codex issue → claude: race in claims [lib/claims.cjs]',
    '10:00:30 codex working: reviewing',
    '10:01:00 claude fixed → codex: lock file (abc123)',
    '10:02:00 opencode issue -> claude: tokens always 0',
    '10:03:00 claude rejected -> opencode: already counted',
    '10:04:00 opencode issue → claude: another one',
    'not a live line: codex issue → claude: ignored',
  ].join('\n');
  assert.deepStrictEqual(live.issueScore(notes), {
    codex: { raised: 1, fixed: 1, rejected: 0 },
    opencode: { raised: 2, fixed: 0, rejected: 1 },
  });
});
