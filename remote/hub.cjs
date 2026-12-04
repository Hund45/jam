'use strict';
// jam hub (opt-in: node remote/install.cjs). Runs from Windows login (Startup folder, hidden, if you installed it
// with --startup) so the phone can list, open, resume and start jams while no jam is open.
//
// Reach: listens on the home-network address and the Tailscale address (100.64.0.0/10), port 7777. Never 0.0.0.0,
// never Tailscale Funnel. The Windows firewall rules "jam remote (7777, ...)" only let the LAN / Tailscale in.
// Locks: a 6-digit PIN (~/.jam/hub/pin.txt; 5 wrong tries burn it, /remote new in jam makes a new one), then a
// 30-day cookie (only its hash is stored). Host header checked (no DNS rebinding), custom header on every POST.
// Scope: it starts nothing but `jam`, with AIs from a fixed list and folders from past jams, or --resume <an
// existing session id>. No free commands.
// Running jams register themselves (~/.jam/extensions/remote.cjs writes hub/jams/<pid>.json with a 127.0.0.1 port
// and a secret); the hub passes the phone's requests through to them.
const http = require('http');
const crypto = require('crypto');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = process.env.JAM_HOME || path.join(os.homedir(), '.jam');
const HUB = path.join(ROOT, 'hub');
const JAMS = path.join(HUB, 'jams');
const SESSIONS = path.join(ROOT, 'sessions');
const PORT = Number(process.env.JAM_REMOTE_PORT) || 7777;
const AIS = ['claude', 'codex', 'gemini', 'copilot', 'opencode'];
const MAX_TRIES = 5, COOKIE_DAYS = 30;
fs.mkdirSync(JAMS, { recursive: true });

const log = m => { try { fs.appendFileSync(path.join(HUB, 'hub.log'), new Date().toISOString() + ' ' + m + '\n'); } catch {} };
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// One hub at a time.
const me = readJson(path.join(HUB, 'state.json'));
if (me && me.pid !== process.pid && alive(me.pid)) { console.log('jam hub already running (pid ' + me.pid + ')'); process.exit(0); }

// ---- PIN and cookies ------------------------------------------------------------------------------------------
const PIN_FILE = path.join(HUB, 'pin.txt'), TOKENS = path.join(HUB, 'tokens.json');
const newPin = () => { const p = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); fs.writeFileSync(PIN_FILE, p); return p; };
const readPin = () => { try { return fs.readFileSync(PIN_FILE, 'utf8').trim(); } catch { return ''; } };
if (!/^\d{6}$/.test(readPin())) newPin();
let tries = 0, triesPin = readPin();
const hash = t => crypto.createHash('sha256').update(t).digest('hex');
function tokens() { const t = readJson(TOKENS, {}), now = Date.now(); for (const k of Object.keys(t)) if (t[k] < now) delete t[k]; return t; }
function authed(req) {
  const m = /(?:^|;\s*)jamh=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  return !!m && !!tokens()[hash(m[1])];
}

// ---- addresses ------------------------------------------------------------------------------------------------
function lanAddress() {
  return new Promise(resolve => {
    const s = dgram.createSocket('udp4');
    s.on('error', () => { try { s.close(); } catch {} resolve(null); });
    s.connect(53, '1.1.1.1', () => { const a = s.address().address; s.close(); resolve(a); });
  });
}
function tailscaleAddress() {
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || [])
    if (a.family === 'IPv4' && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address)) return a.address;
  return null;
}
const servers = new Map();              // ip -> { s, host, label }
const hosts = () => new Set([...servers.values()].map(x => x.host));
function writeState() { try { writeStateNow(); } catch (e) { log('state.json: ' + e.message); } }
function writeStateNow() { fs.writeFileSync(path.join(HUB, 'state.json'), JSON.stringify({ pid: process.pid, urls: [...servers.values()].map(x => ({ url: 'http://' + x.host, label: x.label })) }, null, 1)); }
async function rescan() {
  const want = [];
  const ts = tailscaleAddress(), lan = await lanAddress();
  if (lan && !lan.startsWith('127.') && lan !== ts) want.push([lan, 'Wi-Fi']);
  if (ts) want.push([ts, 'Tailscale']);
  for (const [ip, x] of servers) if (!want.some(([w]) => w === ip)) { x.s.close(); servers.delete(ip); log('stopped ' + ip); }
  for (const [ip, label] of want) {
    if (servers.has(ip)) continue;
    const s = http.createServer((req, res) => route(req, res).catch(e => { log('error ' + e.stack); try { json(res, 500, { error: e.message }); } catch {} }));
    servers.set(ip, { s, host: `${ip}:${PORT}`, label });
    s.on('error', e => { log(`listen ${ip} failed: ${e.code}`); servers.delete(ip); writeState(); });
    s.listen(PORT, ip, () => { log(`listening http://${ip}:${PORT} (${label})`); writeState(); });
  }
  writeState();
}

// ---- data -----------------------------------------------------------------------------------------------------
function running() {
  let files = [];
  try { files = fs.readdirSync(JAMS).filter(f => f.endsWith('.json')); } catch {}
  const out = [];
  for (const f of files) {
    const j = readJson(path.join(JAMS, f));
    if (!j || !alive(j.pid)) { try { fs.unlinkSync(path.join(JAMS, f)); } catch {} continue; }
    out.push(j);
  }
  return out;
}
function tail(file, bytes) {
  try {
    const fd = fs.openSync(file, 'r');
    try { const size = fs.fstatSync(fd).size, n = Math.min(size, bytes), buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, size - n); return buf.toString('utf8'); }
    finally { fs.closeSync(fd); }
  } catch { return ''; }
}
function sessions() {
  let names = [];
  try { names = fs.readdirSync(SESSIONS); } catch {}
  const out = [];
  for (const id of names) {
    const meta = readJson(path.join(SESSIONS, id, 'meta.json'));
    if (!meta) continue;
    const ev = path.join(SESSIONS, id, 'events.ndjson');
    let when = 0; try { when = fs.statSync(ev).mtimeMs; } catch { continue; }
    let last = '';
    for (const l of tail(ev, 30000).split('\n').reverse()) { try { const e = JSON.parse(l); if (e.kind === 'user' && e.text) { last = e.text.slice(0, 120); break; } } catch {} }
    out.push({ id, cwd: meta.cwd || '', members: meta.members || [], lead: meta.lead || '', when, last });
  }
  return out.sort((a, b) => b.when - a.when);
}
const folders = all => [...new Set(all.map(s => s.cwd).filter(Boolean))].slice(0, 12);

// Start jam in a new Windows Terminal window (visible and stoppable at the PC). Arguments are checked by the caller.
function launch(args) {
  const child = spawn('wt.exe', ['-w', 'new', '--title', 'jam', 'cmd', '/k', 'jam', ...args], { detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', e => log('launch failed: ' + e.message));
  child.unref();
  log('launched jam ' + args.join(' '));
}

// ---- http -----------------------------------------------------------------------------------------------------
const send = (res, code, type, data, headers = {}) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', ...headers }); res.end(data); };
const json = (res, code, obj, headers) => send(res, code, 'application/json', JSON.stringify(obj), headers);
function body(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > 100000) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
  });
}
// Pass a request through to a running jam (its own server on 127.0.0.1, with its secret).
function toJam(j, method, p, data) {
  return new Promise(resolve => {
    const payload = data ? JSON.stringify(data) : '';
    const r = http.request({ host: '127.0.0.1', port: j.port, path: p, method, timeout: 8000, headers: { 'x-jam-secret': j.secret, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } }, res => {
      let s = ''; res.on('data', c => { s += c; }); res.on('end', () => { try { resolve([res.statusCode, JSON.parse(s)]); } catch { resolve([502, { error: 'bad answer from jam' }]); } });
    });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', e => resolve([502, { error: 'jam not reachable: ' + e.message }]));
    r.end(payload);
  });
}

async function route(req, res) {
  if (!hosts().has(req.headers.host)) return send(res, 421, 'text/plain', 'wrong host');
  const u = new URL(req.url, 'http://' + req.headers.host);
  if (req.method === 'POST' && req.headers['x-jam'] !== '1') return send(res, 403, 'text/plain', 'missing header');
  if (u.pathname === '/' && req.method === 'GET') return send(res, 200, 'text/html; charset=utf-8', PAGE);
  if (u.pathname === '/login' && req.method === 'POST') {
    const pin = readPin();
    if (pin !== triesPin) { tries = 0; triesPin = pin; }               // a new PIN (/remote new) resets the count
    if (!/^\d{6}$/.test(pin)) return json(res, 403, { error: 'PIN used up: type /remote new in a jam on the PC' });
    const b = await body(req).catch(() => ({}));
    const ok = typeof b.pin === 'string' && b.pin.length === 6 && crypto.timingSafeEqual(Buffer.from(b.pin), Buffer.from(pin));
    if (!ok) {
      if (++tries >= MAX_TRIES) { fs.writeFileSync(PIN_FILE, ''); triesPin = ''; log('PIN burned after wrong tries'); return json(res, 401, { error: 'PIN used up: type /remote new in a jam on the PC' }); }
      return json(res, 401, { error: `wrong PIN (${MAX_TRIES - tries} tries left)` });
    }
    const t = crypto.randomBytes(32).toString('hex'), all = tokens();
    all[hash(t)] = Date.now() + COOKIE_DAYS * 864e5;
    fs.writeFileSync(TOKENS, JSON.stringify(all));
    log('signed in: ' + req.socket.remoteAddress);
    return json(res, 200, { ok: true }, { 'Set-Cookie': `jamh=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_DAYS * 86400}` });
  }
  if (!authed(req)) return json(res, 401, { error: 'sign in' });

  if (u.pathname === '/api/home' && req.method === 'GET') {
    const run = running(), all = sessions();
    const byId = Object.fromEntries(run.map(j => [j.id, j]));
    return json(res, 200, {
      running: run.map(j => ({ pid: j.pid, id: j.id, cwd: j.cwd, members: j.members, lead: j.lead })),
      sessions: all.slice(0, 15).map(s => ({ ...s, pid: byId[s.id]?.pid || null })),
      ais: AIS, selection: (readJson(path.join(ROOT, 'prefs.json'), {}) || {}).selection || ['claude'], folders: folders(all),
    });
  }
  if (u.pathname === '/api/new' && req.method === 'POST') {
    const b = await body(req).catch(() => ({}));
    const ais = Array.isArray(b.ais) ? b.ais.filter(a => AIS.includes(a)) : [];
    if (!ais.length) return json(res, 400, { error: 'pick at least one AI' });
    if (!folders(sessions()).includes(b.cwd)) return json(res, 400, { error: 'unknown folder' });
    launch(['--with', [...new Set(ais)].join(','), '--cwd', b.cwd]);
    return json(res, 200, { ok: true });
  }
  if (u.pathname === '/api/resume' && req.method === 'POST') {
    const b = await body(req).catch(() => ({}));
    const id = String(b.id || '');
    if (!/^[\w.-]+$/.test(id) || !fs.existsSync(path.join(SESSIONS, id, 'meta.json'))) return json(res, 400, { error: 'unknown jam' });
    const r = running().find(j => j.id === id);
    if (r) return json(res, 200, { ok: true, pid: r.pid, already: true });
    launch(['--resume', id]);
    return json(res, 200, { ok: true });
  }
  const m = /^\/j\/(\d+)\/(state|send|stop)$/.exec(u.pathname);
  if (m) {
    const j = running().find(x => String(x.pid) === m[1]);
    if (!j) return json(res, 404, { error: 'that jam has ended' });
    if (m[2] === 'state' && req.method === 'GET') { const [c, d] = await toJam(j, 'GET', '/state' + u.search); return json(res, c, d); }
    if (req.method === 'POST') { const b = await body(req).catch(() => ({})); const [c, d] = await toJam(j, 'POST', '/' + m[2], b); return json(res, c, d); }
  }
  return send(res, 404, 'text/plain', 'not found');
}

const PAGE = fs.readFileSync(path.join(__dirname, 'page.html'), 'utf8');
// A hiccup (a locked file, a network change during sleep) is logged, never fatal: the hub keeps running.
const safeRescan = () => rescan().catch(e => log('rescan failed: ' + e.message));
process.on('uncaughtException', e => log('uncaught: ' + (e.stack || e.message)));
process.on('unhandledRejection', e => log('unhandled: ' + (e && e.stack || e)));
safeRescan();
setInterval(safeRescan, 30000);             // Tailscale may come up after login; the Wi-Fi address may change
process.on('exit', () => { try { const s = readJson(path.join(HUB, 'state.json')); if (s && s.pid === process.pid) fs.unlinkSync(path.join(HUB, 'state.json')); } catch {} });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
log('hub started pid ' + process.pid);
