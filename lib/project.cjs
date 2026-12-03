'use strict';
// Projects. A jam's project is the folder the AIs actually work in: the git repo of the start folder, or, when the
// start folder is not a repo (a scratch folder), the first repo an AI writes or commits in during the jam.
// Stored in the session meta as { name, root }.
//
// The user's own notes (NOW.md and PROJECT_STATE.md next to the handoff file) and earlier jams also make an index of
// known projects, so "let's work more on demo-game" can point the AIs at the right folder and notes section.
// Nothing here knows any real project: everything is read from the machine at run time.
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');

// ---- paths -----------------------------------------------------------------------------------------------------
// Git Bash paths (/c/Users/alice) to Windows ones (C:/Users/alice) on Windows; everything else as is.
function nativePath(p) {
  p = String(p || '').trim().replace(/^["']|["']$/g, '');
  if (process.platform === 'win32') { const m = /^\/([a-zA-Z])(\/.*)?$/.exec(p); if (m) p = `${m[1].toUpperCase()}:${m[2] || '/'}`; }
  return p;
}
const norm = p => { const r = path.resolve(nativePath(p)).replace(/[\\/]+$/, ''); return process.platform === 'win32' ? r.toLowerCase().replace(/\\/g, '/') : r; };
const samePath = (a, b) => !!a && !!b && norm(a) === norm(b);
const isInside = (child, parent) => { const c = norm(child), p = norm(parent); return c === p || c.startsWith(p + '/') || c.startsWith(p + path.sep); };

// ---- which project a folder belongs to ---------------------------------------------------------------------------
const rootCache = new Map();
// The git root of dir (or of its nearest existing parent), or null. Cached: a jam asks often.
function gitRoot(dir) {
  let d = path.resolve(nativePath(dir));
  while (!fs.existsSync(d)) { const up = path.dirname(d); if (up === d) return null; d = up; }
  try { if (!fs.statSync(d).isDirectory()) d = path.dirname(d); } catch { return null; }
  const k = norm(d);
  if (rootCache.has(k)) return rootCache.get(k);
  let r = null;
  try {
    const out = execFileSync('git', ['-C', d, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
    if (out) r = path.resolve(out);
  } catch {}
  // The home folder as a repo (dotfiles) is not a project.
  if (r && samePath(r, os.homedir())) r = null;
  rootCache.set(k, r);
  return r;
}
function projectOf(dir) {
  const r = dir ? gitRoot(dir) : null;
  return r ? { name: path.basename(r), root: r } : null;
}

// Paths an AI's activity entry (lib/actlog.cjs) writes to: edited files, and folders git commits in. Reads do not
// count: an AI that looks at its notes folder does not move the jam there.
const WRITE_TOOLS = /^(edit|write|create|multiedit|notebookedit|replace|write_file|edit_file|apply_patch|str_replace_editor)$/i;
const PATH_RE = /(?:[A-Za-z]:[\\/]|\/[a-zA-Z]\/|\/(?:home|Users|tmp|srv|opt)\/)[^\s"'`;|&<>()]*/g;
function writtenPaths(entry) {
  if (!entry || entry.k !== 'tool') return [];
  const text = String(entry.text || '');
  if (WRITE_TOOLS.test(entry.tool || '')) return [text.replace(/^(add|update|delete|create)\s+/i, '')];
  if (/\bgit\b[^\n]*\bcommit\b/.test(text)) return text.match(PATH_RE) || [];
  return [];
}
// Files an activity entry edits (edit tools only, full paths): file claims use these (lib/claims.cjs).
const editedPaths = entry => entry && entry.k === 'tool' && WRITE_TOOLS.test(entry.tool || '') ? writtenPaths(entry) : [];
// The project to adopt from one activity entry, or null.
function adoptFrom(entry) {
  for (const p of writtenPaths(entry)) { const pr = projectOf(p); if (pr) return pr; }
  return null;
}

// ---- the user's notes ----------------------------------------------------------------------------------------------
// PROJECT_STATE.md lives next to the handoff file (NOW.md). null when there is none.
function stateFile(handoffFile) {
  if (!handoffFile) return null;
  const f = path.join(path.dirname(handoffFile), 'PROJECT_STATE.md');
  return fs.existsSync(f) ? f : null;
}
// "## Name (2026-10-23)" -> sections [{ heading, title, start, end }] (line indexes; end exclusive)
function sections(text) {
  const lines = String(text || '').split(/\r?\n/), out = [];
  lines.forEach((l, i) => {
    const m = /^##\s+(.+?)\s*$/.exec(l);
    if (m) { if (out.length) out[out.length - 1].end = i; out.push({ heading: m[1], title: m[1].replace(/\s*\(.*?\)\s*/g, ' ').trim(), start: i, end: lines.length }); }
  });
  return { lines, sections: out };
}
// Words as names are written: "demo-repo" stays one word, so a project "demo" does not claim "demo-repo" sections.
// "- **Name** (date): text" entries with their indented lines, each up to the next top-level bullet or heading:
// [{ heading, title, start, end }]
function entries(text) {
  const lines = String(text || '').split(/\r?\n/), out = [];
  let open = null;
  lines.forEach((l, i) => {
    if (open && (/^#/.test(l) || /^- /.test(l))) { open.end = i; open = null; }
    const m = /^- \*\*(.+?)\*\*/.exec(l);
    if (m) out.push(open = { heading: m[1], title: m[1], start: i, end: lines.length });
  });
  return { lines, sections: out };
}
const words = s => String(s || '').toLowerCase().split(/[^a-z0-9_.-]+/).map(w => w.replace(/^[._-]+|[._-]+$/g, '')).filter(Boolean);
// The section of a project: its title starts with the project's name (any case), or its
// text names the project's root folder.
function findSection(text, project) {
  const { lines, sections: ss } = sections(text);
  const nw = words(project.name).join(' ');
  if (!nw) return null;
  // several sections can start with the name (one per round): the last one is the newest
  let hit = ss.filter(s => (words(s.title).join(' ') + ' ').startsWith(nw + ' ')).pop();
  if (!hit && project.root) {
    const r = norm(project.root);
    hit = ss.filter(s => lines.slice(s.start, s.end).some(l => (l.match(PATH_RE) || []).some(p => norm(p.replace(/[.,:]+$/, '')) === r))).pop();   // the newest
  }
  return hit || null;
}

// Folders a projects folder holds: one and two levels down (a game folder can hold several builds).
function projectFolders(roots) {
  const out = [];
  for (const r of roots) {
    let top = [];
    try { top = fs.readdirSync(r, { withFileTypes: true }).filter(d => d.isDirectory() && !/^[.$]|^node_modules$/.test(d.name)); } catch { continue; }
    for (const d of top) {
      const p = path.join(r, d.name);
      out.push(p);
      try { for (const e of fs.readdirSync(p, { withFileTypes: true })) if (e.isDirectory() && !/^[.$_]|^node_modules$/.test(e.name)) out.push(path.join(p, e.name)); } catch {}
    }
  }
  return out;
}

// Known projects: name (lower case) -> { name, root, section, file, stale, lastJam }.
//  - sessions: the project each jam stored (root + last jam);
//  - PROJECT_STATE.md sections: folders their text names; a folder that moved is found again by its name under the
//    projects folders (the folders that hold the projects of earlier jams, plus JAM_PROJECTS);
//  - a folder under those projects folders that has a section in the notes.
function buildIndex({ handoffFile = null, sessions = [], env = process.env, home = os.homedir() } = {}) {
  const idx = new Map();
  const notes = handoffFile ? path.dirname(handoffFile) : null;
  const put = (name, v) => {
    const k = String(name || '').toLowerCase();
    if (k.length < 3) return;
    if (v.root && notes && isInside(v.root, notes)) return;                 // the notes folder itself is no project
    const old = idx.get(k) || {};
    const { section, file, ...rest } = v;
    const nts = [...(old.notes || [])];
    if (section && !nts.some(x => x.heading === section && x.file === file)) nts.push({ heading: section, file });
    idx.set(k, { ...old, ...Object.fromEntries(Object.entries(rest).filter(([, x]) => x != null)), name: old.name || name, notes: nts });
  };
  const roots = new Set((env.JAM_PROJECTS || '').split(path.delimiter).filter(Boolean).map(p => path.resolve(nativePath(p))));
  const bySession = [...sessions].sort((a, b) => (a.activity || 0) - (b.activity || 0));
  for (const s of bySession) if (s.project) { put(s.project.name, { root: s.project.root, lastJam: s.id }); roots.add(path.dirname(s.project.root)); }

  const folders = projectFolders([...roots]);
  const folderByName = new Map();
  // a name found in two places is ambiguous (null): a moved folder is only found again when its name is unique
  for (const f of folders) { const k = path.basename(f).toLowerCase(); folderByName.set(k, folderByName.has(k) ? null : f); }

  // PROJECT_STATE.md by "## " section; NOW.md by its "- **Name**" entries (Active focus and the like)
  const sources = [[stateFile(handoffFile), sections], [handoffFile, entries]];
  for (const [file, split] of sources) {
    if (!file) continue;
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const { lines, sections: ss } = split(text);
    for (const s of ss) {
      const body = lines.slice(s.start, s.end).join('\n');
      const named = new Set();
      for (const raw of body.match(PATH_RE) || []) {
        const p = path.resolve(nativePath(raw.replace(/[.,:]+$/, '')));
        // keep folders under the home folder only; walk up from a file to its folder
        if (!isInside(p, home) || samePath(p, home)) continue;
        const base = path.basename(p);
        if (named.has(base.toLowerCase())) continue;
        const exists = fs.existsSync(p) && fs.statSync(p).isDirectory();
        const moved = !exists ? folderByName.get(base.toLowerCase()) : null;
        const firstWord = words(s.title)[0];
        // only a folder the section is about: its name is the section's first word, or it is a git repo
        if (firstWord !== base.toLowerCase() && !(exists && gitRoot(p) && samePath(gitRoot(p), p))) continue;
        named.add(base.toLowerCase());
        put(base, { root: exists ? p : moved || null, section: s.heading, file, stale: !exists ? raw.replace(/[.,:;]+$/, '') : null });
      }
      // a section without a path, whose first word is a folder under the projects folders
      const fw = words(s.title)[0];
      if (fw && !named.has(fw) && folderByName.get(fw)) put(path.basename(folderByName.get(fw)), { root: folderByName.get(fw), section: s.heading, file });
    }
  }
  return idx;
}

// Projects a user message names, in order of appearance. A name that is also a plain word ("engine") counts only
// when written the way the folder is, unless the notes or an earlier jam know the project.
function mentioned(text, idx) {
  const out = [], seen = new Set();
  for (const m of String(text || '').matchAll(/[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]/g)) {
    const tok = m[0], k = tok.toLowerCase();
    const p = idx.get(k);
    if (!p || seen.has(k)) continue;
    if (!p.notes?.length && !p.lastJam && tok !== p.name) continue;
    seen.add(k);
    out.push(p);
  }
  return out;
}
// One line for the AIs: where the project is and where its notes are.
function hint(p) {
  const bits = [`[jam] "${p.name}" is an existing local project`];
  bits.push(p.root ? `folder ${p.root}` : 'folder unknown (ask the user)');
  const byFile = new Map();
  for (const x of p.notes || []) { if (!byFile.has(x.file)) byFile.set(x.file, []); byFile.get(x.file).push(x.heading); }
  const parts = [...byFile].map(([f, hs]) => `${hs.length === 1 ? `"${hs[0]}"` : `${hs.length} sections, newest "${hs[hs.length - 1]}"`} in ${f}`);
  if (parts.length) bits.push(`notes: ${parts.join(' and ')}${p.stale ? ` (still naming the old folder ${p.stale})` : ''}`);
  if (p.lastJam) bits.push(`last jam ${p.lastJam}`);
  return bits.join(' · ') + '. Read the notes section before you start.';
}

// ---- PROJECT_STATE.md: one auto paragraph per project ------------------------------------------------------------
// A project with several sections gets it in the newest (last) one.
const OPEN = '<!-- jam:auto -->', CLOSE = '<!-- /jam:auto -->';
// The project's section gets (or has replaced) one marked paragraph; a project without a section gets a new one at
// the end. Other sections stay byte for byte. Returns true when the file changed.
function writeState(file, project, paragraph) {
  if (!file || !project || !project.name || !paragraph) return false;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return false; }
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const block = [OPEN, paragraph.trim(), CLOSE];
  const sec = findSection(text, project);
  const lines = text.split(/\r?\n/);
  let next;
  if (!sec) {
    const trail = lines.length && lines[lines.length - 1] === '' ? lines.slice(0, -1) : lines;
    next = [...trail, '', `## ${project.name}`, ...block, ''];
  } else {
    const body = lines.slice(sec.start + 1, sec.end);
    const a = body.indexOf(OPEN), b = body.indexOf(CLOSE);
    const newBody = a >= 0 && b > a ? [...body.slice(0, a), ...block, ...body.slice(b + 1)] : [...block, ...body];
    next = [...lines.slice(0, sec.start + 1), ...newBody, ...lines.slice(sec.end)];
  }
  const out = next.join(eol);
  if (out === text) return false;
  fs.writeFileSync(file, out, 'utf8');
  return true;
}

module.exports = { nativePath, samePath, isInside, gitRoot, projectOf, writtenPaths, editedPaths, adoptFrom, stateFile, sections, findSection,
  buildIndex, mentioned, hint, writeState, OPEN, CLOSE };
