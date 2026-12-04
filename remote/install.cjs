#!/usr/bin/env node
'use strict';
// jam remote, opt-in installer. Nothing of the remote runs until you run this.
//   node remote/install.cjs              copy the extension + hub into ~/.jam (JAM_HOME wins); /remote in jam starts it
//   node remote/install.cjs --startup    also start the hub hidden at Windows login (Startup folder)
//   node remote/install.cjs --uninstall  remove all of it again (the PIN and sign-ins too)
// The firewall rules are printed, not run: they need an admin shell, and you should see what you allow.
const fs = require('fs'), os = require('os'), path = require('path');

const args = process.argv.slice(2);
const ROOT = process.env.JAM_HOME || path.join(os.homedir(), '.jam');
const EXT = path.join(ROOT, 'extensions'), HUB = path.join(ROOT, 'hub');
const STARTUP = process.env.APPDATA ? path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'jam-hub.vbs') : null;
const PORT = Number(process.env.JAM_REMOTE_PORT) || 7777;
const rm = f => { try { fs.rmSync(f, { recursive: true, force: true }); return true; } catch { return false; } };

if (args.includes('--uninstall')) {
  const st = (() => { try { return JSON.parse(fs.readFileSync(path.join(HUB, 'state.json'), 'utf8')); } catch { return null; } })();
  if (st && st.pid) try { process.kill(st.pid); } catch {}
  rm(path.join(EXT, 'remote.cjs')); rm(HUB);
  if (STARTUP && !args.includes('--keep-startup')) rm(STARTUP);
  console.log('jam remote removed (extension, hub, PIN, sign-ins' + (STARTUP ? ', login start' : '') + ').');
  console.log(`Firewall rules, if you added them: netsh advfirewall firewall delete rule name="jam remote (${PORT}, LAN only)" and name="jam remote (${PORT}, Tailscale only)"`);
  process.exit(0);
}

fs.mkdirSync(EXT, { recursive: true }); fs.mkdirSync(HUB, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'remote.cjs'), path.join(EXT, 'remote.cjs'));
for (const f of ['hub.cjs', 'page.html']) fs.copyFileSync(path.join(__dirname, f), path.join(HUB, f));
console.log(`jam remote installed: ${path.join(EXT, 'remote.cjs')} and ${HUB}`);

if (args.includes('--startup')) {
  if (!STARTUP) { console.log('--startup: no Windows Startup folder here; start the hub yourself: node ' + path.join(HUB, 'hub.cjs')); }
  else {
    const q = s => '""' + s + '""';
    fs.mkdirSync(path.dirname(STARTUP), { recursive: true });
    fs.writeFileSync(STARTUP, `CreateObject("WScript.Shell").Run "${q(process.execPath)} ${q(path.join(HUB, 'hub.cjs'))}", 0, False\r\n`);
    console.log('hub starts hidden at login: ' + STARTUP);
  }
}

console.log(`
Next:
  1. In a jam, type /remote: it starts the hub and shows the address(es) and a 6-digit PIN.
  2. Open the address on your phone (same Wi-Fi, or Tailscale on both devices) and enter the PIN.
  3. Let only your own networks in. In an ADMIN PowerShell (adjust to your network):
     netsh advfirewall firewall add rule name="jam remote (${PORT}, LAN only)" dir=in action=allow protocol=TCP localport=${PORT} remoteip=localsubnet
     netsh advfirewall firewall add rule name="jam remote (${PORT}, Tailscale only)" dir=in action=allow protocol=TCP localport=${PORT} remoteip=100.64.0.0/10

Read remote/README.md first: whoever is signed in can make your AIs do anything they can do on this PC.`);
