'use strict';
// jam remote, jam side (opt-in: node remote/install.cjs copies it to ~/.jam/extensions). Every jam registers with the jam hub
// (~/.jam/hub/hub.cjs, started at Windows login): a server on 127.0.0.1 only, behind a random secret, that the hub
// passes the phone's requests to. The phone itself only ever talks to the hub (PIN, cookie, LAN/Tailscale).
// /remote shows the hub's address and PIN (and starts the hub if it is not running), /remote new makes a new PIN,
// /remote stop stops the hub.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = process.env.JAM_HOME || path.join(os.homedir(), '.jam');
const HUB = path.join(ROOT, 'hub');
const JAMS = path.join(HUB, 'jams');

function tail(file, bytes) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size, n = Math.min(size, bytes), buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, size - n);
      const s = buf.toString('utf8');
      return n < size ? s.slice(s.indexOf('\n') + 1) : s;
    } finally { fs.closeSync(fd); }
  } catch { return ''; }
}
const ndjson = s => s.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const mtime = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
const cut = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n) + '\n…(cut)' : s; };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function hubState() { const s = readJson(path.join(HUB, 'state.json')); return s && alive(s.pid) ? s : null; }
function startHub() {
  const c = spawn(process.execPath, [path.join(HUB, 'hub.cjs')], { detached: true, stdio: 'ignore', windowsHide: true });
  c.unref();
}

module.exports = function remote(api) {
  const secret = crypto.randomBytes(32).toString('hex');
  const regFile = path.join(JAMS, process.pid + '.json');

  function state() {
    const d = api.dir;
    const events = ndjson(tail(path.join(d, 'events.ndjson'), 400000))
      .filter(e => e.kind === 'user' || e.kind === 'reply' || e.kind === 'review')
      .slice(-60).map(e => ({ kind: e.kind, ai: e.ai || '', mode: e.mode || '', ts: e.ts, text: cut(e.text, 12000) }));
    const actions = ndjson(tail(path.join(d, 'actions.ndjson'), 60000))
      .filter(a => a.k !== 'think' || a.text).slice(-40)
      .map(a => ({ t: a.t, ai: a.ai, k: a.k, tool: a.tool || '', text: cut(a.note || a.text, 300) }));
    const read = f => { try { return fs.readFileSync(path.join(d, f), 'utf8'); } catch { return ''; } };
    return { cwd: api.cwd(), members: api.members, lead: api.lead, busy: api.busy(), events, actions, live: read('live.md').split('\n').filter(Boolean).slice(-40).join('\n'), board: read('board.md') };
  }
  const version = () => [api.busy(), ...['events.ndjson', 'actions.ndjson', 'live.md', 'board.md'].map(f => mtime(path.join(api.dir, f)))].join('|');
  const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const body = req => new Promise(resolve => { let s = ''; req.on('data', c => { s += c; if (s.length > 100000) req.destroy(); }); req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { resolve({}); } }); });

  const server = http.createServer(async (req, res) => {
    const given = String(req.headers['x-jam-secret'] || '');
    if (given.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret))) return json(res, 403, { error: 'no' });
    const u = new URL(req.url, 'http://127.0.0.1');
    try {
      if (u.pathname === '/state' && req.method === 'GET') {
        const v = version();
        return u.searchParams.get('v') === v ? json(res, 200, { same: true, v }) : json(res, 200, { v, ...state() });
      }
      if (u.pathname === '/send' && req.method === 'POST') {
        const text = String((await body(req)).text || '').trim();
        if (!text) return json(res, 400, { error: 'empty' });
        api.send(text);
        return json(res, 200, { ok: true });
      }
      if (u.pathname === '/stop' && req.method === 'POST') return json(res, 200, { ok: api.stop() });
      json(res, 404, { error: 'not found' });
    } catch (e) { json(res, 500, { error: e.message }); }
  });
  server.on('error', () => {});
  server.listen(0, '127.0.0.1', () => {
    server.unref();
    try {
      fs.mkdirSync(JAMS, { recursive: true });
      fs.writeFileSync(regFile, JSON.stringify({ pid: process.pid, port: server.address().port, secret, id: path.basename(api.dir), cwd: api.cwd(), members: api.members, lead: api.lead, started: Date.now() }));
    } catch {}
  });
  process.on('exit', () => { try { fs.unlinkSync(regFile); } catch {} });

  function show() {
    const s = hubState();
    if (!s) { startHub(); api.log('remote: hub was not running; started it · /remote again in a moment for the address'); return; }
    const pin = (() => { try { return fs.readFileSync(path.join(HUB, 'pin.txt'), 'utf8').trim(); } catch { return ''; } })();
    api.log(`remote: ${(s.urls || []).map(x => `${x.url} (${x.label})`).join(' · ') || 'no address yet'} · PIN ${pin || 'used up: /remote new'}`);
  }
  function fresh() {
    const p = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    fs.mkdirSync(HUB, { recursive: true });
    fs.writeFileSync(path.join(HUB, 'pin.txt'), p);
    api.log(`remote: new PIN ${p} (phones already signed in stay signed in)`);
  }
  function stopHub() {
    const s = hubState();
    if (!s) return api.log('remote: hub not running');
    try { process.kill(s.pid); api.log('remote: hub stopped until next login (/remote starts it again)'); } catch (e) { api.log('remote: could not stop hub: ' + e.message); }
  }
  return { commands: { '/remote': arg => (/^new$/i.test(arg) ? fresh() : /^(stop|off)$/i.test(arg) ? stopHub() : show()) } };
};
