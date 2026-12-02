'use strict';
// Project-aware jams: which project a jam belongs to, the index of known projects, the PROJECT_STATE.md paragraph,
// the handoff line, and the store (create / lastIn / old jams). All in temp folders with made-up projects.
const test = require('node:test');
const assert = require('assert');
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jam-proj-'));
process.env.JAM_HOME = path.join(TMP, 'jamhome');                 // the store reads it when first required
const project = require('../lib/project.cjs');
const handoff = require('../lib/handoff.cjs');
const { Session } = require('../lib/store.cjs');

const mk = (...p) => { const d = path.join(TMP, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const gitInit = d => { execFileSync('git', ['init', '-q', d], { stdio: 'ignore' }); return d; };
const real = p => fs.realpathSync.native(p);
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const PROJECTS = mk('projects');
const REPO = gitInit(mk('projects', 'demo-repo'));
mk('projects', 'demo-repo', 'src');
const GAME = mk('projects', 'games', 'demo-game');                 // a project that is not a git repo
mk('projects', 'Sandbox');                                         // a folder no notes or jam know
const SCRATCH = mk('scratch');

test('projectOf: git root of a folder or of a file inside it; null outside any repo', () => {
  assert.strictEqual(real(project.projectOf(REPO).root), real(REPO));
  assert.strictEqual(project.projectOf(path.join(REPO, 'src')).name, 'demo-repo');
  assert.strictEqual(project.projectOf(path.join(REPO, 'src', 'not-yet.js')).name, 'demo-repo');
  assert.strictEqual(project.projectOf(SCRATCH), null);
});

test('adoptFrom: edits and commits in a repo count, reads and plain commands do not', () => {
  const file = path.join(REPO, 'src', 'a.js');
  assert.strictEqual(project.adoptFrom({ k: 'tool', tool: 'Edit', text: file }).name, 'demo-repo');
  assert.strictEqual(project.adoptFrom({ k: 'tool', tool: 'edit', text: 'update ' + file }).name, 'demo-repo');   // codex file_change
  assert.strictEqual(project.adoptFrom({ k: 'tool', tool: 'Bash', text: `cd "${REPO}" && git commit -m x` }).name, 'demo-repo');
  assert.strictEqual(project.adoptFrom({ k: 'tool', tool: 'Read', text: file }), null);
  assert.strictEqual(project.adoptFrom({ k: 'tool', tool: 'Bash', text: `ls "${REPO}"` }), null);
  assert.strictEqual(project.adoptFrom({ k: 'tool', tool: 'Write', text: path.join(SCRATCH, 'x.txt') }), null);
  if (process.platform === 'win32') assert.strictEqual(project.nativePath('/c/Users/alice/x'), 'C:/Users/alice/x');
});

const STATE = ['# Project state', '', '## Storage', 'disk notes', '',
  '## demo-repo first round (2026-10-01)', 'old text', '',
  '## demo-repo round 2', 'newer text', '',
  '## Other project', `lives in ${path.join(TMP, 'elsewhere')}`, ''].join('\n');

test('writeState: newest section of the project, replaced not appended, others untouched', () => {
  const f = path.join(mk('notes1'), 'PROJECT_STATE.md');
  fs.writeFileSync(f, STATE);
  const p = { name: 'demo-repo', root: REPO };
  assert.ok(project.writeState(f, p, 'first paragraph'));
  let t = fs.readFileSync(f, 'utf8');
  assert.ok(t.includes(`## demo-repo round 2\n${project.OPEN}\nfirst paragraph\n${project.CLOSE}\nnewer text`));
  assert.ok(t.includes('## demo-repo first round (2026-10-01)\nold text\n'));
  assert.ok(project.writeState(f, p, 'second paragraph'));
  t = fs.readFileSync(f, 'utf8');
  assert.strictEqual(t.split(project.OPEN).length, 2, 'one block only');
  assert.ok(t.includes('second paragraph') && !t.includes('first paragraph'));
  // everything outside the block is byte for byte what it was
  const strip = s => s.replace(new RegExp(`${project.OPEN}\\n[^]*?${project.CLOSE}\\n`), '');
  assert.strictEqual(strip(t), STATE);
});

test('writeState: a project without a section gets a new one at the end; CRLF stays CRLF', () => {
  const f = path.join(mk('notes2'), 'PROJECT_STATE.md');
  fs.writeFileSync(f, STATE.replace(/\n/g, '\r\n'));
  assert.ok(project.writeState(f, { name: 'fresh-tool', root: SCRATCH }, 'made it'));
  const t = fs.readFileSync(f, 'utf8');
  assert.ok(t.startsWith(STATE.replace(/\n/g, '\r\n').trimEnd()));
  assert.ok(t.trimEnd().endsWith(`## fresh-tool\r\n${project.OPEN}\r\nmade it\r\n${project.CLOSE}`));
  assert.ok(!/[^\r]\n/.test(t), 'no bare LF');
});

test('findSection: by the root folder named in the text when the title does not match', () => {
  const s = project.findSection(STATE, { name: 'renamed', root: path.join(TMP, 'elsewhere') });
  assert.strictEqual(s.heading, 'Other project');
  assert.strictEqual(project.findSection(STATE, { name: 'demo', root: SCRATCH }), null, 'a prefix of a word is no match');
});

test('buildIndex + mentioned + hint: moved folders, sections, plain-word folders', () => {
  const notes = mk('notes3');
  const now = path.join(notes, 'NOW.md');
  fs.writeFileSync(now, ['# NOW', '', '## Active focus', `- **demo-board probe** (2026-11-30): ${path.join(PROJECTS, 'demo-board')} (log in notes.md).`,
    '  Next: read the flash.', '- **Other thing**: no folder', '', '## Handoff log', ''].join('\n'));
  mk('projects', 'demo-board');
  fs.writeFileSync(path.join(notes, 'PROJECT_STATE.md'), [
    '## demo-game prototype (2026-10-23)', `Folder: ${path.join(TMP, 'old-place', 'demo-game')}.`, '',
    '## demo-game polish round', 'more', '',
    '## Notes folder', `${notes}`, ''].join('\n'));
  const sessions = [{ id: '2026-11-01-100000', activity: 5, project: { name: 'demo-repo', root: REPO } }];
  const idx = project.buildIndex({ handoffFile: now, sessions, env: {}, home: TMP });
  const game = idx.get('demo-game');
  assert.ok(game, 'demo-game indexed');
  assert.strictEqual(real(game.root), real(GAME), 'found again under the projects folder after it moved');
  assert.deepStrictEqual(game.notes.map(x => x.heading), ['demo-game prototype (2026-10-23)', 'demo-game polish round']);
  assert.ok(game.stale);
  assert.ok(!idx.has('notes3'), 'the notes folder is no project');
  assert.strictEqual(idx.get('demo-repo').lastJam, '2026-11-01-100000');
  const board = idx.get('demo-board');                              // from NOW.md's "- **Name**" entries
  assert.ok(board && real(board.root) === real(path.join(PROJECTS, 'demo-board')));
  assert.deepStrictEqual(board.notes, [{ heading: 'demo-board probe', file: now }]);

  const hits = project.mentioned("let's work more on Demo-Game, then demo-repo", idx);
  assert.deepStrictEqual(hits.map(p => p.name), ['demo-game', 'demo-repo']);
  const h = project.hint(hits[0]);
  assert.ok(h.includes(GAME) && h.includes('2 sections') && h.includes('demo-game polish round') && h.includes('old folder'));

  // a folder that no notes section and no jam know is not a project to point at
  const idx2 = project.buildIndex({ handoffFile: now, sessions, env: { JAM_PROJECTS: PROJECTS }, home: TMP });
  assert.ok(!idx2.has('sandbox'));
  assert.deepStrictEqual(project.mentioned('tidy the Sandbox', idx2), []);
});

test('handoff: the line names the project; PROJECT_STATE paragraph only with new done tasks and a notes file', () => {
  const notes = mk('notes4');
  const now = path.join(notes, 'NOW.md');
  fs.writeFileSync(now, '# NOW\n\n## Handoff log\n- older line\n');
  const before = '- claude: old task | done\n';
  const start = handoff.snapshot(now, before);
  const board = before + '- claude: build lookup | files: a | done\n- codex (light model): review lookup | files: a\n';
  const p = { name: 'demo-repo', root: REPO };
  const line = handoff.writeOnExit(start, board, { lead: 'claude', date: '2026-12-02', cwd: SCRATCH, project: p });
  assert.ok(line.includes('(jam auto in demo-repo)') && line.includes('build lookup'));
  assert.strictEqual(handoff.stateOnExit(start, board, { project: p }), '', 'no PROJECT_STATE.md: nothing');
  const sf = path.join(notes, 'PROJECT_STATE.md');
  fs.writeFileSync(sf, '## demo-repo\nnotes\n');
  assert.strictEqual(handoff.stateOnExit(start, before, { project: p }), '', 'no new done task: nothing');
  assert.strictEqual(handoff.stateOnExit(start, board, { project: p, lead: 'claude', date: '2026-12-02' }), sf);
  const t = fs.readFileSync(sf, 'utf8');
  assert.ok(t.includes('2026-12-02 claude (jam auto): done: claude: build lookup. Next: codex: review lookup.'));
  assert.ok(!t.includes('old task'));
  assert.strictEqual(handoff.stateOnExit(null, board, { project: p }), '', 'handoff off (no snapshot file): nothing');
});

test('store: a jam stores its project; lastIn picks the newest jam of a project; old jams still list', () => {
  const a = Session.create(REPO, ['claude']);
  assert.strictEqual(a.meta.project.name, 'demo-repo');
  a.add({ kind: 'user', text: 'one' });
  const b = Session.create(SCRATCH, ['claude', 'codex']);
  assert.strictEqual(b.meta.project, null);
  b.add({ kind: 'user', text: 'two' });
  // an old jam (no project key) that started in the repo: found from its start folder, meta not rewritten
  const oldDir = path.join(process.env.JAM_HOME, 'sessions', '2025-01-01-000000');
  fs.mkdirSync(oldDir, { recursive: true });
  fs.writeFileSync(path.join(oldDir, 'meta.json'), JSON.stringify({ id: '2025-01-01-000000', cwd: path.join(REPO, 'src'), members: ['claude'], lead: 'claude', providers: {} }));
  fs.writeFileSync(path.join(oldDir, 'events.ndjson'), JSON.stringify({ seq: 1, kind: 'user', text: 'old' }) + '\n');
  const t = Date.now() + 5000;
  fs.utimesSync(path.join(oldDir, 'events.ndjson'), t / 1000, t / 1000);   // the newest activity
  assert.strictEqual(Session.lastIn(REPO).id, '2025-01-01-000000');
  assert.ok(!('project' in JSON.parse(fs.readFileSync(path.join(oldDir, 'meta.json'), 'utf8'))));
  assert.strictEqual(Session.lastIn(GAME), null);
  // b (no project) adopts one once
  assert.ok(b.adopt({ name: 'demo-repo', root: REPO }));
  assert.ok(!b.adopt({ name: 'other', root: SCRATCH }));
  assert.strictEqual(new Session(b.dir).meta.project.name, 'demo-repo');
  assert.strictEqual(Session.index().length, 3);
});

test('buildIndex: a moved folder whose name exists twice stays unresolved (no guessing)', () => {
  const other = mk('more-projects');
  mk('more-projects', 'demo-game');                                 // a second demo-game somewhere else
  const notes = mk('notes5');
  const now = path.join(notes, 'NOW.md');
  fs.writeFileSync(now, '# NOW\n\n## Handoff log\n');
  fs.writeFileSync(path.join(notes, 'PROJECT_STATE.md'), `## demo-game prototype\nFolder: ${path.join(TMP, 'gone', 'demo-game')}\n`);
  const idx = project.buildIndex({ handoffFile: now, sessions: [], env: { JAM_PROJECTS: [PROJECTS, other].join(path.delimiter) }, home: TMP });
  const game = idx.get('demo-game');
  assert.ok(game && !game.root, 'no root picked');
  assert.ok(project.hint(game).includes('folder unknown'));
});
