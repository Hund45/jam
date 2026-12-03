'use strict';
// Claude Code PreToolUse hook for file edits in a jam (lib/claims.cjs): refuses an edit to a file another AI holds
// (exit 2, the reason goes back to Claude), and claims the file for Claude otherwise. jam sets JAM_SESSION (the
// session folder) and JAM_AI; outside a jam, or with JAM_CLAIMS=off, it allows everything.
const fs = require('fs'), path = require('path');
const claims = require('./claims.cjs');

function decide(input, env = process.env) {
  const dir = env.JAM_SESSION, ai = (env.JAM_AI || 'claude').toLowerCase();
  if (!dir || !fs.existsSync(dir)) return null;
  const ti = input.tool_input || {};
  const file = ti.file_path || ti.notebook_path || ti.path;
  if (!file) return null;
  const cwd = input.cwd || process.cwd();
  let board = '', members = [];
  try { board = fs.readFileSync(path.join(dir, 'board.md'), 'utf8'); } catch {}
  try { members = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')).members || []; } catch {}
  const h = env.JAM_CLAIMS === 'off' ? null : claims.holder(dir, { board, members, ai, file, cwd });
  if (h) return claims.refusal(h, file);
  if (env.JAM_CLAIMS !== 'off' && !claims.claim(dir, ai, file, cwd)) return claims.refusal(claims.holder(dir, { board, members, ai, file, cwd }) || { owner: 'another AI', why: 'claim' }, file);   // lost a race
  return null;
}

if (require.main === module) {
  let s = '';
  process.stdin.on('data', d => s += d).on('end', () => {
    let why = null;
    try { why = decide(JSON.parse(s)); } catch {}
    if (why) { process.stderr.write(why); process.exit(2); }
    process.exit(0);
  });
}
module.exports = { decide };
