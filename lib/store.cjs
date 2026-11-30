// Durable, inspectable jam session: ~/.jam/sessions/<id>/{meta.json, events.ndjson, decisions.ndjson, brief.md}
// Every event has a sequence number. Generated summaries are only proposals; a decision exists once the user accepts it.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(os.homedir(), '.jam');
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
    const id = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
    const dir = path.join(SESS, id);
    fs.mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, 'meta.json'), { id, cwd, created: d.toISOString(), members, lead: members[0], providers: {} });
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
