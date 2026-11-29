// Safety net for full-access jams: blocks only catastrophic commands (wiping a drive, the system folders or the
// whole user folder). Everything else is allowed. Used as a Claude Code PreToolUse hook (exit 2 = blocked) and
// exported for tests. Windows already protects System32 when the terminal is not elevated.
const ROOT = new RegExp('^(?:' + [
  String.raw`[a-z]:[\\/]?\*?`,                                   // C:  C:\  C:/*
  String.raw`/\*?`, String.raw`/[a-z]/?\*?`,                       // /  /*  /c  /c/
  String.raw`~[\\/]?\*?`, String.raw`\$home[\\/]?\*?`,
  String.raw`\$env:(?:userprofile|systemroot|windir|homedrive)[\\/]?\*?`, String.raw`%(?:userprofile|systemroot|windir)%[\\/]?\*?`,
  String.raw`(?:[a-z]:|/[a-z])?[\\/](?:windows|users|program files(?: \(x86\))?|programdata)[\\/]?\*?`,
  String.raw`(?:[a-z]:|/[a-z])?[\\/]users[\\/][^\\/]+[\\/]?\*?`,  // a whole user folder
].join('|') + ')$', 'i');
const DELETE = /^(?:rm|remove-item|ri|del|erase|rd|rmdir)$/i;
const RECURSE = /^(?:-[a-z]*r[a-z]*|--recursive|-recurse|\/s)$/i;
const DISK = /\b(?:format(?:\.com)?\s+[a-z]:|format-volume|clear-disk|initialize-disk|diskpart|remove-partition|cipher\s+\/w|vssadmin\s+delete|bcdedit\b|reg(?:\.exe)?\s+delete\s+hklm)/i;

// Split a command line into simple commands and words, honouring quotes.
function commands(cmd) {
  const list = []; let words = [], w = '', q = null, has = false;
  const push = () => { if (has) words.push(w); w = ''; has = false; };
  const next = () => { push(); if (words.length) list.push(words); words = []; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) { if (c === q) q = null; else { w += c; has = true; } continue; }
    if (c === '"' || c === "'") { q = c; has = true; continue; }
    if (/\s/.test(c)) { push(); continue; }
    if (c === ';' || c === '|' || c === '&' || c === '\n') { next(); continue; }
    w += c; has = true;
  }
  next();
  return list;
}

function check(cmd) {
  const c = String(cmd || '');
  for (const words of commands(c)) {
    const i = words.findIndex(x => DELETE.test(x));
    if (i < 0) continue;
    const rest = words.slice(i + 1);
    const recursive = rest.some(x => RECURSE.test(x)) || /^(?:rd|rmdir)$/i.test(words[i]);
    const targets = rest.filter(x => !/^-/.test(x) && !/^\/[a-z]$/i.test(x)).map(x => x.replace(/^-path:?/i, ''));
    if (recursive && targets.some(x => ROOT.test(x))) return 'recursive delete of a drive, system folder or whole user folder';
    if (/^(?:del|erase)$/i.test(words[i]) && targets.some(x => ROOT.test(x))) return 'delete across a drive or system folder';
  }
  if (DISK.test(c)) return 'disk, partition or boot change';
  return null;
}
module.exports = { check };

if (require.main === module) {
  let s = '';
  process.stdin.on('data', d => s += d).on('end', () => {
    let cmd = '';
    try { const j = JSON.parse(s); cmd = (j.tool_input && (j.tool_input.command || j.tool_input.script)) || ''; } catch {}
    const why = check(cmd);
    if (why) { process.stderr.write(`jam guard blocked this (${why}). Never wipe drives, system folders or the whole user folder; target the specific files instead.`); process.exit(2); }
    process.exit(0);
  });
}
