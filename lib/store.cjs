// Durable, inspectable jam session: ~/.jam/sessions/<id>/{meta.json, events.ndjson, decisions.ndjson, brief.md}
// Every event has a sequence number. Generated summaries are only proposals; a decision exists once the user accepts it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const project = require('./project.cjs');

const ROOT = process.env.JAM_HOME || path.join(os.homedir(), '.jam');   // JAM_HOME: tests
const SESS = path.join(ROOT, 'sessions');
const PREFS = path.join(ROOT, 'prefs.json');

function readJson(p, dflt) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return dflt; } }
// Write to a temp file and rename, so a reader never sees a half-written file (and a following prefs.set never
// mistakes it for empty prefs and drops keys like `last`).
function writeJson(p, v) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2));
  try { fs.renameSync(tmp, p); } catch { fs.writeFileSync(p, JSON.stringify(v, null, 2)); try { fs.unlinkSync(tmp); } catch {} }
}

// A jam's project: stored, or (older jams) the git repo of the folder it started in, or else the first repo its
// activity log (actions.ndjson) shows an AI writing or committing in.
function projectOfMeta(meta, dir) {
  if (!meta) return null;
  if (meta.project !== undefined) return meta.project;
  const p = meta.cwd ? project.projectOf(meta.cwd) : null;
  if (p || !dir) return p;
  let text = '';
  try { const fd = fs.openSync(path.join(dir, 'actions.ndjson'), 'r'); const b = Buffer.alloc(2e6); text = b.toString('utf8', 0, fs.readSync(fd, b, 0, b.length, 0)); fs.closeSync(fd); } catch { return null; }
  for (const l of text.split(/\r?\n/)) {
    let e; try { e = JSON.parse(l); } catch { continue; }
    const a = project.adoptFrom(e);
    if (a) return a;
  }
  return null;
}

const prefs = {
  get: () => readJson(PREFS, {}),
  set: patch => writeJson(PREFS, { ...readJson(PREFS, {}), ...patch }),
};

class Session {
  constructor(dir) {
    this.dir = dir;
    this.id = path.basename(dir);
    this.meta = readJson(path.join(dir, 'meta.json'), null);
    this.events = [];
    try {
      for (const l of fs.readFileSync(path.join(dir, 'events.ndjson'), 'utf8').split('\n')) if (l.trim()) this.events.push(JSON.parse(l));
    } catch {}
  }
  static create(cwd, members) {
    const d = new Date(), p2 = n => String(n).padStart(2, '0');
    let id = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
    for (let n = 2; fs.existsSync(path.join(SESS, id)); n++) id = id.replace(/(-\d{6})(-\d+)?$/, `$1-${n}`);   // two jams in one second
    const dir = path.join(SESS, id);
    fs.mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, 'meta.json'), { id, cwd, created: d.toISOString(), members, lead: members[0], providers: {}, project: project.projectOf(cwd) });
    const s = new Session(dir);
    s.renderBrief();
    prefs.set({ last: id });
    return s;
  }
  // The jam you last wrote in: newest events.ndjson. Not the last one opened: with two windows (or one closed without
  // /quit) "last opened" pointed at the wrong jam. Jams opened and left empty have no events file and are skipped.
  static last() {
    let best = null, t = 0;
    try {
      for (const d of fs.readdirSync(SESS)) {
        try {
          const m = fs.statSync(path.join(SESS, d, 'events.ndjson')).mtimeMs;
          if (m > t && fs.existsSync(path.join(SESS, d, 'meta.json'))) { t = m; best = d; }
        } catch {}
      }
    } catch {}
    return best ? new Session(path.join(SESS, best)) : null;
  }
  static find(prefix) {
    let dirs = [];
    try { dirs = fs.readdirSync(SESS).filter(d => d.startsWith(prefix) && fs.existsSync(path.join(SESS, d, 'meta.json'))).sort(); } catch {}
    return dirs.length ? new Session(path.join(SESS, dirs[dirs.length - 1])) : null;
  }
  // Every jam, cheaply (meta and last activity, no events), newest activity first. Jams from before projects get
  // theirs from their start folder at read time; their meta is not rewritten.
  static index() {
    const out = [];
    let dirs = [];
    try { dirs = fs.readdirSync(SESS); } catch {}
    for (const d of dirs) {
      const meta = readJson(path.join(SESS, d, 'meta.json'), null);
      if (!meta) continue;
      let activity = 0;
      try { activity = fs.statSync(path.join(SESS, d, 'events.ndjson')).mtimeMs; } catch {}
      out.push({ id: d, dir: path.join(SESS, d), meta, activity, project: projectOfMeta(meta, path.join(SESS, d)) });
    }
    return out.sort((a, b) => b.activity - a.activity || (a.id < b.id ? 1 : -1));
  }
  // The last jam of one project (root), or null.
  static lastIn(root) {
    const hit = Session.index().find(s => s.activity && s.project && project.samePath(s.project.root, root));
    return hit ? new Session(hit.dir) : null;
  }
  get project() { return projectOfMeta(this.meta, this.dir); }
  // Adopt a project once (a jam started outside any repo); false when it already has one.
  adopt(p) {
    if (!p || this.meta.project) return false;
    this.meta.project = p;
    this.saveMeta();
    return true;
  }
  static list(n = 10) {
    let dirs = [];
    try { dirs = fs.readdirSync(SESS).filter(d => fs.existsSync(path.join(SESS, d, 'meta.json'))).sort().reverse().slice(0, n); } catch {}
    return dirs.map(d => new Session(path.join(SESS, d)));
  }
  saveMeta() { writeJson(path.join(this.dir, 'meta.json'), this.meta); }
  get seq() { return this.events.length ? this.events[this.events.length - 1].seq : 0; }
  add(ev) {
    const e = { seq: this.seq + 1, ts: new Date().toISOString(), ...ev };
    this.events.push(e);
    fs.appendFileSync(path.join(this.dir, 'events.ndjson'), JSON.stringify(e) + '\n');
    return e;
  }
  provider(ai) { return (this.meta.providers[ai] ||= { sessionId: null, lastSeq: 0 }); }

  decisions() {
    try { return fs.readFileSync(path.join(this.dir, 'decisions.ndjson'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); }
    catch { return []; }
  }
  decide(text, source = 'user') {
    const ev = this.add({ kind: 'decision', text, source });
    fs.appendFileSync(path.join(this.dir, 'decisions.ndjson'), JSON.stringify({ seq: ev.seq, ts: ev.ts, text, source }) + '\n');
    this.renderBrief();
  }
  renderBrief() {
    const ds = this.decisions();
    const goal = this.meta.goal ? `## Goal\n${this.meta.goal}\n\n` : '';
    const body = `# jam brief\n\n${goal}## Decisions (accepted by the user)\n${ds.length ? ds.map(d => `- ${d.text}  (#${d.seq})`).join('\n') : '- none yet'}\n`;
    fs.writeFileSync(path.join(this.dir, 'brief.md'), body);
    return body;
  }
  brief() { try { return fs.readFileSync(path.join(this.dir, 'brief.md'), 'utf8'); } catch { return this.renderBrief(); } }
}

module.exports = { Session, prefs, ROOT };
