#!/usr/bin/env node
// PostToolUse hook for Claude in a jam: issue lines other AIs add to live.md ("12:00:01 codex issue → claude: ...")
// reach Claude after its next tool call instead of a turn later. jam sets JAM_LIVE (the live.md path) and JAM_AI and
// writes <live.md>.<ai>.seen (byte offset) at turn start; outside a jam the hook does nothing.
'use strict';
const fs = require('fs');
const { issuesFor, readFrom } = require('./live.cjs');

const file = process.env.JAM_LIVE, ai = (process.env.JAM_AI || 'claude').toLowerCase();
if (!file) process.exit(0);
const mark = `${file}.${ai}.seen`;
let seen = null;
try { seen = Number(fs.readFileSync(mark, 'utf8')) || 0; } catch {}
const { text, size } = readFrom(file, seen ?? Infinity);
try { fs.writeFileSync(mark, String(size)); } catch {}
const issues = seen === null ? [] : issuesFor(text, ai);
if (issues.length) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext:
    `[jam] Another AI just raised this in the live notes for you:\n${issues.join('\n')}\nCheck it against your work now, before your next edit or commit: fix what is right, and say in your answer what you reject and why.` } }));
}
