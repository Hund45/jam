// Answer renderer: wrapping width, hanging indents, code blocks verbatim, blank lines collapsed.
const assert = require('assert');
process.stdout.columns = 60;
const ui = require('../lib/ui.cjs');
const F = '`'.repeat(3);
const out = ui.render([
  '## Plan', 'A long paragraph that has to wrap because it is clearly much longer than the sixty columns we allow here.',
  '', '', '',
  '- **First** point, long enough to wrap onto a second line so the hanging indent shows',
  '  - nested', '1. numbered `code` item',
  F + 'js', 'const x = 1; // a very long code line that must NOT be wrapped, no matter how long it gets', F,
  'Done.',
].join('\n'));
const lines = out.split('\n');
const vis = s => s.replace(/\x1b\[[0-9;]*m/g, '');
assert.ok(lines.filter(l => !l.includes('const x')).every(l => vis(l).length <= 58), 'prose wraps within width');
assert.ok(lines.some(l => vis(l).includes('const x = 1; // a very long code line that must NOT be wrapped, no matter how long it gets')), 'code kept verbatim');
assert.ok(!/\n\n\n/.test(out), 'blank lines collapsed');
const bullet = lines.findIndex(l => vis(l).includes('• First'));
assert.ok(vis(lines[bullet + 1]).startsWith('     '), 'hanging indent under the bullet');
assert.ok(lines.some(l => vis(l).startsWith('     • nested')), 'nested list indented');
assert.ok(!out.includes(F), 'fences removed');
process.stderr.write('ok: render wraps prose, keeps code verbatim, hanging + nested indents, collapses blank lines\n' + out + '\n');
