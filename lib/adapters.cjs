// One adapter per AI CLI. Each runs ONE headless turn with the CLI's full native powers and reports normalized events:
//   onEvent({kind:'activity'|'say', text}) while working ('say' = a message the AI wrote mid-turn), then resolves {ok, text, sessionId, error, limited}.
// Verified 2026-11-29 (jam/spike): claude -p stream-json, codex exec --json, agy -p stream-json; all resume by id.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { splitSteps } = require('./live.cjs');

const HOME = os.homedir();
// 2026-12-03: Gemini got --add-dir HOME, so the whole user folder counted as its workspace (a code review flagged
// it). Only ~/memory (NOW.md, CORE.md, PROJECT_STATE.md) is needed outside the project. This is not a sandbox:
// agy still runs with --dangerously-skip-permissions and agy's own settings.json trusts the whole home folder.
const MEM = path.join(HOME, 'memory');
// Where each CLI may live. Order: JAM_<NAME>_BIN env override, the usual install spots, then any .exe on PATH.
// (.cmd npm shims are skipped: Node will not spawn them without a shell, so we want the real executable.)
const APPDATA = process.env.APPDATA || path.join(HOME, 'AppData/Roaming');
const LOCAL = process.env.LOCALAPPDATA || path.join(HOME, 'AppData/Local');
const BIN = {
  claude: [path.join(APPDATA, 'npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe'), path.join(HOME, '.local/bin/claude.exe'), path.join(LOCAL, 'Programs/claude/claude.exe')],
  codex: [path.join(LOCAL, 'Programs/OpenAI/Codex/bin/codex.exe'), path.join(APPDATA, 'npm/node_modules/@openai/codex/vendor/x86_64-pc-windows-msvc/codex/codex.exe'), path.join(APPDATA, 'npm/node_modules/@openai/codex/vendor/aarch64-pc-windows-msvc/codex/codex.exe'), path.join(HOME, '.local/bin/codex.exe')],
  agy: [path.join(LOCAL, 'agy/bin/agy.exe'), path.join(HOME, '.local/bin/agy.exe')],
  copilot: [path.join(LOCAL, 'GitHubCopilotCLI/copilot.exe'), path.join(HOME, '.local/bin/copilot.exe')],
  opencode: [path.join(APPDATA, 'npm/node_modules/@opencode/cli/bin/opencode.exe'), path.join(HOME, '.opencode/bin/opencode.exe')],
};
const binCache = {};
function findBin(ai) {
  if (ai in binCache) return binCache[ai];
  const env = process.env[`JAM_${ai.toUpperCase()}_BIN`] || (ai === 'agy' ? process.env.JAM_GEMINI_BIN : '');
  let hit = env && fs.existsSync(env) ? env : (BIN[ai] || []).find(p => fs.existsSync(p));
  if (!hit) {
    try {
      const out = require('child_process').execFileSync('where.exe', [ai], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      const found = out.split(/\r?\n/).map(s => s.trim()).filter(s => s && fs.existsSync(s));
      hit = found.find(s => /\.exe$/i.test(s)) || found.map(shimTarget).find(Boolean);
    } catch {}
  }
  return (binCache[ai] = hit || null);
}
// An npm shim (claude.cmd, codex.cmd from nvm, fnm or a custom npm prefix) names the real program after %dp0%:
// follow it. Node won't spawn .cmd files without a shell, so jam runs the target itself (.exe, or .js via node).
function shimTarget(cmdPath) {
  if (!/\.cmd$/i.test(cmdPath)) return null;
  try {
    const m = /%~?dp0%?\\([^"%\r\n]+\.(?:exe|js|cjs|mjs))/i.exec(fs.readFileSync(cmdPath, 'utf8'));
    const t = m && path.join(path.dirname(cmdPath), m[1]);
    return t && fs.existsSync(t) ? t : null;
  } catch { return null; }
}
// [command, ...leading args] for spawn: a .js launcher runs under this node.
function launch(ai) { const p = bin(ai); return /\.[cm]?js$/i.test(p) ? [process.execPath, p] : [p]; }
function bin(ai) {
  const hit = findBin(ai);
  if (!hit) throw new Error(`${ai} CLI not found: install it, or set JAM_${ai === 'agy' ? 'GEMINI' : ai.toUpperCase()}_BIN to its .exe (jam --doctor checks)`);
  return hit;
}

const AIS = {
  claude: { label: 'claude', name: 'Claude', color: [217, 119, 87] },
  codex: { label: 'codex', name: 'Codex', color: [16, 163, 127] },
  gemini: { label: 'gemini', name: 'Gemini', color: [66, 133, 244], experimental: 'agy ignores jam framing and drops answers when a tool is denied' },
  copilot: { label: 'copilot', name: 'Copilot', color: [126, 87, 194] },
  opencode: { label: 'opencode', name: 'OpenCode', color: [236, 178, 72], hooks: false },
  // Extra seats on an installed CLI with another model: their own session, context, tokens and @name, same CLI
  // underneath (cli). A light Claude for reviews and small tasks; usage is shared with the claude seat (one plan).
  haiku: { label: 'haiku', name: 'Haiku', color: [235, 170, 140], cli: 'claude', model: 'claude-haiku-5-5' },
  sonnet: { label: 'sonnet', name: 'Sonnet', color: [196, 140, 110], cli: 'claude', model: 'claude-sonnet-5-5' },
  // More seats of the flagship for parallel work (2026-12-05, scale step 3): same plan, so they share its usage.
  claude2: { label: 'claude2', name: 'Claude 2', color: [232, 140, 105], cli: 'claude', model: 'claude-opus-5-5' },
  claude3: { label: 'claude3', name: 'Claude 3', color: [200, 100, 75], cli: 'claude', model: 'claude-opus-5-5' },
};
// The CLI a seat runs on (haiku -> claude); the seat name itself everywhere else (session, tokens, board, hooks).
// Numbered seats for every CLI family (2026-12-05): "claude2", "codex2", "gemini3", "opencode2" … are made on demand
// from their base seat: same CLI and model, their own session, @name, colour and board lines. Names stay \w+ (the
// board parser reads the owner as (\w+)). Usage is shared with the base seat: same account.
function ensureSeat(name) {
  name = String(name || '');
  // Exact names only: callers store the raw name as a member, so "CLAUDE4" would become a seat with no adapter
  // (opencode issue 2026-12-05). /in CLAUDE was "unknown" before numbered seats, and stays so.
  if (name !== name.toLowerCase()) return false;
  if (AIS[name]) return true;
  const m = /^([a-z]+?)(\d+)$/.exec(name), base = m && AIS[m[1]];
  if (!base || Number(m[2]) < 2) return false;
  const shade = (c, k) => c.map(v => Math.max(0, Math.min(255, Math.round(v * (1 - 0.12 * ((k % 3) + 1)) + 30))));
  AIS[name] = { ...base, label: name, name: `${base.name} ${m[2]}`, color: shade(base.color, Number(m[2])), cli: base.cli || m[1] };
  return true;
}
const cliOf = ai => (AIS[ai] && AIS[ai].cli) || ai;
const USAGE_NAME = { claude: 'claude', codex: 'codex', gemini: 'gemini', copilot: 'copilot', opencode: 'opencode' };

// Full access, like the native CLIs (the user's choice): each CLI keeps its own tools, MCP servers and
// instructions and runs without approval prompts, since a headless turn cannot ask. One safety net: Claude gets a
// PreToolUse hook (lib/guard.cjs) that blocks wiping drives, system folders or the whole user folder.
function claudeGuardSettings() {
  const f = path.join(HOME, '.jam', 'claude-guard.json');
  const guard = path.join(__dirname, 'guard.cjs').split(path.sep).join('/');
  const issues = path.join(__dirname, 'issuehook.cjs').split(path.sep).join('/');   // jam live-note issues, mid-turn
  const claim = path.join(__dirname, 'claimhook.cjs').split(path.sep).join('/');     // file claims (lib/claims.cjs)
  const want = JSON.stringify({ hooks: {
    PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: `node "${guard}"` }] },
      { matcher: 'Edit|Write|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: `node "${claim}"` }] }],
    PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${issues}"` }] }],
  } }, null, 2);
  try { if (fs.readFileSync(f, 'utf8') === want) return f; } catch {}
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, want);
  return f;
}

// Command deny list for the AIs without Claude's guard hook (2026-12-03). Enforced by each CLI itself, not by the
// prompt: Copilot --deny-tool shell(<prefix>) (overrides --allow-all-tools), OpenCode permission.bash "deny" rules
// via OPENCODE_CONFIG_CONTENT (merged over the user's config; later rules win). Deletes, disk tools and git push
// (only the lead pushes). A seatbelt against accidents, not a sandbox: a wrapped command (pwsh -c, python) passes.
const DENY_CMDS = ['rm', 'rmdir', 'rd', 'del', 'erase', 'ri', 'Remove-Item', 'format', 'Format-Volume', 'Clear-Disk', 'diskpart', 'git push'];
const COPILOT_DENY = DENY_CMDS.flatMap(c => ['--deny-tool', `shell(${c})`]);
// OpenCode globs also catch "git -C <dir> push" (copilot review 2026-12-03); Copilot's prefix match cannot express it.
const OPENCODE_GUARD = JSON.stringify({ permission: { bash: Object.fromEntries([...DENY_CMDS.flatMap(c => [[c, 'deny'], [c + ' *', 'deny']]), ['git * push', 'deny'], ['git * push *', 'deny']]) } });
const guardEnv = ai => ai === 'opencode' && process.env.JAM_GUARD !== 'off' ? { OPENCODE_CONFIG_CONTENT: OPENCODE_GUARD } : {};

// Windows caps a command line at ~32k characters: a longer prompt goes to a temp file that agy is told to read.
// The file is deleted when the turn ends (2026-12-03: they were never cleaned up and piled up in %TEMP%).
const GEMINI_TMP = new Set();
let geminiTmpN = 0;
// Each turn deletes only its own file: the set is shared, and another AI's turn ending must not delete a prompt
// file agy has not read yet (claude review 2026-12-03). No argument = all (tests, shutdown).
function dropGeminiTmp(files = [...GEMINI_TMP]) {
  for (const f of files) { try { fs.unlinkSync(f); } catch {} GEMINI_TMP.delete(f); }   // already gone is fine
}
// Also Copilot: it takes the prompt as a -p argument too, and long board prompts hit Windows' ~32K command line
// (spawn ENAMETOOLONG, 2026-12-03: none of its board tasks ever started). --allow-all-paths lets it read the file.
function geminiPrompt(prompt = '', ai = 'gemini') {
  if (prompt.length < 24000) return prompt;
  const f = path.join(os.tmpdir(), `jam-${ai}-${process.pid}-${Date.now()}-${++geminiTmpN}.md`);   // n: two in one ms
  fs.writeFileSync(f, prompt);
  GEMINI_TMP.add(f);
  return 'Your full instructions for this turn are in the file ' + f + ' . Read that whole file first, then follow it exactly as if it were this message.';
}
function argv(ai, { sessionId, cwd, effort, images, prompt }) {
  const seat = AIS[ai] || {}; ai = cliOf(ai);
  if (ai === 'claude') return ['-p', '--output-format', 'stream-json', '--verbose',
    '--permission-mode', 'bypassPermissions', '--settings', claudeGuardSettings(), ...(seat.model ? ['--model', seat.model] : []),
    ...(sessionId ? ['--resume', sessionId] : [])];
  if (ai === 'codex') return ['exec', ...(sessionId ? ['resume', sessionId] : []), '--json', '--skip-git-repo-check',
    '-c', 'approval_policy="never"', '-c', 'notify=[]',          // sandbox and MCP servers come from ~/.codex/config.toml
    ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []),
    ...(images && images.length ? [`--image=${images.join(',')}`] : []), '-'];   // = form: the variadic flag must not eat '-'   // effort: per-turn override (jam: low for chat)
  // agy 1.5+: -p/--print takes the prompt itself (no stdin; '-p -' sends a literal dash), and --approval-mode is gone.
  // --add-dir MEM, not HOME (2026-12-03 code review: HOME put the whole user folder in Gemini's workspace). ~/AGENTS.md
  // sits in HOME, not in MEM, so it is no longer part of the workspace: agy's own ~/.gemini/GEMINI.md still tells it
  // to read that file, and --dangerously-skip-permissions lets the read through.
  if (ai === 'gemini') return ['--output-format', 'stream-json', '--dangerously-skip-permissions',
    '--add-dir', cwd, ...(fs.existsSync(MEM) ? ['--add-dir', MEM] : []), ...(effort ? ['--effort', effort] : []), ...(sessionId ? ['--conversation', sessionId] : []), '--print=' + geminiPrompt(prompt)];
  if (ai === 'copilot') return ['-p', geminiPrompt(prompt, 'copilot'), '--output-format', 'json', '--allow-all-tools', '--allow-all-paths',
    '--allow-all-urls', '--no-ask-user', '--add-dir', cwd, ...(process.env.JAM_GUARD === 'off' ? [] : COPILOT_DENY), ...(sessionId ? ['--resume', sessionId] : [])];
  // OpenCode: the prompt goes on stdin; --auto approves its tools (full access, like the others); the model is
  // OpenCode's own default unless JAM_OPENCODE_MODEL names one (see configModel).
  // --standalone: a private server per run. The shared background service wedged after ~10 min idle (4 hangs on
  // 2026-12-03); a run's own server can't be left stuck by an earlier one. Sessions still resume.
  if (ai === 'opencode') return ['run', '--standalone', '--format', 'json', '--auto', '-m', configModel('opencode'), ...(sessionId ? ['--session', sessionId] : [])];
  throw new Error('unknown ai ' + ai);
}


const short = (s, n = 90) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
function rel(p, cwd) {
  if (!p) return '';
  const r = path.relative(cwd, p);
  return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p;
}
function unwrapShell(cmd) {
  const m = /-Command\s+"([\s\S]*)"\s*$/.exec(cmd || '') || /-Command\s+'([\s\S]*)'\s*$/.exec(cmd || '');
  return m ? m[1].replace(/\\"/g, '"').replace(/''/g, "'") : cmd;
}
// How many commands one shell line runs: "a; b && c | d" = 3 (a pipe is one command). Quotes and $(…) are skipped.
// A multi-line command is a script (a heredoc, a PowerShell block): it counts as one, its lines are not commands.
function countCommands(cmd) {
  let n = 0, cur = '', q = null, depth = 0;
  const flush = () => { if (cur.trim()) n++; cur = ''; };
  const s = String(cmd || '').trim();
  if (s.includes('\n')) return 1;
  for (let i = 0; i < s.length; i++) {
    const c = s[i], two = s.slice(i, i + 2);
    if (q) { if (c === q) q = null; cur += c; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '(' || c === '{') depth++;
    if ((c === ')' || c === '}') && depth) depth--;
    if (!depth && (c === ';' || c === '\n' || two === '&&' || two === '||')) { flush(); if (two === '&&' || two === '||') i++; continue; }
    cur += c;
  }
  flush();
  return Math.max(1, n);
}

// Turn one raw JSON line into activity text and/or captured final state.
function parse(ai, e, st, cwd) {
  const acts = [];
  if (ai === 'claude') {
    if (e.type === 'system' && e.subtype === 'init') { st.sessionId = e.session_id; if (e.model) st.model = e.model; }
    if (e.type === 'assistant' && e.message?.model) st.model = e.message.model;
    // ctx: the context ONE model call read (the last one). The turn total hides it: 20 tool calls x 190k = 3.8M.
    if (e.type === 'assistant' && e.message?.usage) { const u = e.message.usage; st.ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); }
    if (e.type === 'assistant') for (const c of e.message?.content || []) {
      // Text written before a tool call ("open this link, then ...") is not in the final result: pass it on live.
      // The last text is the answer itself, so a text is only flushed once something follows it.
      if (c.type === 'text' && c.text.trim()) { if (st.say) acts.push({ say: st.say }); st.say = c.text; }
      if (c.type === 'tool_use') {
        if (st.say) { acts.push({ say: st.say }); st.say = null; }
        const i = c.input || {};
        // a shell command shows its plain-words description ("Check repo state"), not the raw command line
        const arg = i.file_path ? rel(i.file_path, cwd) : (i.command && i.description) || i.pattern || i.command || i.url || i.query || i.description || '';
        acts.push({ act: `${c.name.toLowerCase()}  ${short(arg)}`, cmds: i.command ? countCommands(i.command) : 1 });
      }
    }
    if (e.type === 'system' && e.subtype === 'permission_denied') acts.push(`denied  ${short(e.tool_name)}`);
    if (e.type === 'result') {
      st.sessionId = e.session_id || st.sessionId;
      if (e.is_error) st.error = e.result || e.subtype; else st.text = e.result;
      const u = e.usage || {};
      const cached = (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      st.usage = { in: (u.input_tokens || 0) + cached, cached: u.cache_read_input_tokens || 0, out: u.output_tokens || 0, ...(st.ctx ? { ctx: st.ctx } : {}) };
    }
  } else if (ai === 'codex') {
    if (e.type === 'thread.started') st.sessionId = e.thread_id;
    const it = e.item;
    if (it && e.type === 'item.started') {
      if (it.type === 'command_execution') { const c = unwrapShell(it.command); acts.push({ act: `run  ${short(c)}`, cmds: countCommands(c) }); }
      if (it.type === 'mcp_tool_call') acts.push(`mcp  ${it.server}.${it.tool}`);
      if (it.type === 'web_search') acts.push(`search  ${short(it.query)}`);
    }
    if (it && e.type === 'item.completed') {
      if (it.type === 'agent_message') { if (st.text) acts.push({ say: st.text }); st.text = it.text; }   // earlier messages show live, in full
      if (it.type === 'web_search' && it.query) acts.push(`search  ${short(it.query)}`);
      if (it.type === 'file_change') for (const c of it.changes || []) acts.push(`edit  ${short(c.path || '')}`);   // jam's board watch reads these
    }
    if (e.type === 'turn.completed' && e.usage) {
      // Codex reports the running total of its whole session (a resumed one too), not this turn: this turn is the
      // difference to the total after its last turn (st.base). output_tokens already includes reasoning.
      // (2026-12-02: jam added the totals up, 214k for a turn that read 39k; reasoning was counted twice.)
      const u = e.usage, b = st.base || { in: 0, cached: 0, out: 0 };
      st.sessionUsage = { in: u.input_tokens || 0, cached: u.cached_input_tokens || 0, out: u.output_tokens || 0 };
      const d = k => Math.max(0, st.sessionUsage[k] - (st.sessionUsage.in >= b.in ? b[k] || 0 : 0));   // smaller total = a new session
      st.usage = { in: d('in'), cached: d('cached'), out: d('out') };
    }
    if (e.type === 'error' || e.type === 'turn.failed') st.error = e.message || e.error?.message || 'codex turn failed';
  } else if (ai === 'gemini') {
    if (e.event === 'init') st.sessionId = e.conversation_id;
    const s = e.step_update;
    // agy streams its text as agent_response steps (text_delta chunks per step_index). Text before a tool step, or
    // before a newer response, is a status line; the last response is the answer. Flushing on DONE would leak the
    // answer into the steps, so it waits for what comes next.
    const flush = () => { const t = st.resp?.text.trim(); if (t) { acts.push({ say: t }); (st.said ||= []).push(t); } st.resp = null; };
    if (s && s.step_type === 'agent_response') {
      if (st.resp && st.resp.idx !== s.step_index) flush();
      st.resp ||= { idx: s.step_index, text: '' };
      st.resp.text += s.text_delta || '';
      st.streamed = true;
    }
    if (s && s.step_type === 'tool' && s.state === 'ACTIVE') {
      flush();
      const p = s.tool_info?.parameters || {};
      acts.push(`${s.tool_name}  ${short(rel(p.Path || p.AbsolutePath || p.CommandLine || p.Query || Object.values(p)[0] || '', cwd))}`);
    }
    if (s && s.state === 'ERROR') acts.push(`denied  ${s.tool_name || s.step_type}`);
    if (e.event === 'result') {
      st.sessionId = e.result?.conversation_id || st.sessionId;
      const last = st.resp?.text.trim();
      if (st.streamed && last) st.text = last;                          // status lines already went out live
      else if (st.streamed) {                                           // ended on a tool step: drop the lines already said
        let rest = String(e.result?.response || '').trim();
        for (const t of st.said || []) if (rest.startsWith(t)) rest = rest.slice(t.length).trim();
        st.text = rest || (st.said || []).slice(-1)[0] || '';
      } else {                                                          // fallback: nothing streamed, split the glued text
        const { steps, answer } = splitSteps(e.result?.response || '');
        for (const t of steps) acts.push({ say: t });
        st.text = answer;
      }
      st.resp = null;
      const u = e.result?.usage || {};
      st.usage = { in: (u.input_tokens || 0) + (u.cache_read_tokens || 0), cached: u.cache_read_tokens || 0, out: (u.output_tokens || 0) + (u.thinking_tokens || 0) };
    }
  } else if (ai === 'opencode') {
    // ndjson: step_start / tool_use / text / step_finish (tokens per step) / error; sessionID on every event
    if (e.sessionID) st.sessionId = e.sessionID;
    const p = e.part || {};
    if (e.type === 'text' && p.text && p.text.trim()) { if (st.text) acts.push({ say: st.text }); st.text = p.text; }   // the last text is the answer
    if (e.type === 'tool_use') {
      if (st.text) { acts.push({ say: st.text }); st.text = ''; }
      const i = (p.state && p.state.input) || {};
      const file = i.filePath || i.path || i.file_path;
      const arg = file ? rel(file, cwd) : i.description || i.command || i.pattern || i.url || i.query || '';
      acts.push({ act: `${String(p.tool || 'tool').toLowerCase()}  ${short(arg)}`, cmds: i.command ? countCommands(i.command) : 1 });
    }
    if (e.type === 'step_finish' && p.tokens) {
      const t = p.tokens, c = t.cache || {}, u = st.usage || { in: 0, cached: 0, out: 0 };
      const ctx = (t.input || 0) + (c.read || 0) + (c.write || 0);   // this step = one model call
      st.usage = { in: u.in + ctx, cached: u.cached + (c.read || 0), out: u.out + (t.output || 0) + (t.reasoning || 0), ...(ctx ? { ctx } : {}) };
    }
    if (e.type === 'error') st.error = (e.error && (e.error.data?.message || e.error.message || e.error.name)) || 'opencode error';
    st.model = configModel('opencode');
  } else if (ai === 'copilot') {
    if (e.type === 'session.start') {
      st.sessionId = e.data?.sessionId || st.sessionId;
    }
    if (e.type === 'session.model_change' && e.data?.newModel) st.model = e.data.newModel;
    if (e.type === 'session.auto_mode_resolved' && e.data?.chosenModel) st.model = e.data.chosenModel;
    if (e.type === 'assistant.message_delta' && e.data?.deltaContent) {
      if (st.deltaId !== e.data.messageId) st.deltaId = e.data.messageId;
      st.deltaText = (st.deltaText || '') + e.data.deltaContent;
    }
    // Progress: only the final answer was read, so a 3.5-min Copilot board task showed nothing live (2026-12-04:
    // 21 commentary messages and 44 tool calls, all dropped). Commentary shows like the others' interim text.
    if (e.type === 'assistant.message' && e.data?.phase === 'commentary' && e.data.content?.trim()) acts.push({ say: e.data.content.trim() });
    if (e.type === 'tool.execution_start' && e.data?.toolName && e.data.toolName !== 'report_intent') {
      const a = e.data.arguments || {}, cmd = a.command;
      const arg = String(cmd || a.path || a.url || a.pattern || a.query || '');   // no other args: ids are noise (opencode review)
      acts.push({ act: `${e.data.toolName.toLowerCase()}  ${short(a.path ? rel(arg, cwd) : arg)}`, cmds: cmd ? countCommands(cmd) : 1 });
    }
    if (e.type === 'assistant.message' && e.data?.phase === 'final_answer') {
      st.text = e.data.content || st.deltaText || st.text;
      if (e.data.model) st.model = e.data.model;
      st.deltaText = '';
    }
    // Tokens (Copilot CLI 1.0.119): output per answer on assistant.message; input per model call inside
    // session.usage_checkpoint -> promptCacheBreakState[].models[model].{prompt_tokens, cache_read}. Older
    // builds sent tokenDetails instead (kept as a fallback). Free plans count premium requests (result.usage).
    if (e.type === 'assistant.message' && e.data?.outputTokens) {
      const u = st.usage || { in: 0, cached: 0, out: 0 };
      st.usage = { ...u, out: u.out + e.data.outputTokens };
    }
    if (e.type === 'model.call_start') st.calls = (st.calls || 0) + 1;
    // session.usage_record = one per model call, exact (inputTokens already includes cache read + write). When it
    // comes, it replaces the checkpoint estimate below. 2026-12-04: the estimate said 14.2M new for session
    // 2026-12-03-121155, the records 1.9M (stale model entries in the checkpoint, x calls).
    if (e.type === 'session.usage_record' && e.data?.usage) {
      const r = e.data.usage, u = st.records ? st.usage : { in: 0, cached: 0, out: st.usage?.out || 0 };
      st.records = true;
      st.usage = { in: u.in + (r.inputTokens || 0), cached: u.cached + (r.cacheReadTokens || 0), out: u.out, ctx: r.inputTokens || 0 };
    }
    if (e.type === 'session.usage_checkpoint' && e.data && !st.records) {
      const u = st.usage || { in: 0, cached: 0, out: 0 };
      // The checkpoint keeps an entry for every model the session ever used, stale ones too: count only the model
      // this turn ran (auto mode switches models; the old entry stayed and was added on every turn).
      const all = (e.data.promptCacheBreakState || []).flatMap(c => Object.values(c.models || {}));
      const models = all.filter(m => m.model && m.model === st.model).slice(0, 1);
      if (!models.length && all.length) models.push(all[all.length - 1]);
      if (models.length) {
        // one checkpoint per turn holds the LAST call's prompt only (2026-12-03: 2 calls, one checkpoint, 17k);
        // the calls of one turn send nearly the same prompt, so it counts once per call since the last checkpoint
        const n = Math.max(1, st.calls || 0); st.calls = 0;
        for (const m of models) { u.in += (m.prompt_tokens || 0) * n; u.cached += (m.cache_read || 0) * n; u.ctx = m.prompt_tokens || 0; }
        st.usage = u;
      } else if (e.data.tokenDetails) {
        const td = e.data.tokenDetails;
        st.usage = { in: (td.input?.tokenCount || 0) + (td.cache_read?.tokenCount || 0), cached: td.cache_read?.tokenCount || 0, out: td.output?.tokenCount || u.out };
      }
    }
    if (e.type === 'result') {
      st.sessionId = e.sessionId || st.sessionId;
      if (e.exitCode && e.exitCode !== 0) st.error = `exit code ${e.exitCode}`;
    }
  }
  return acts;
}

// Copilot writes one exact session.usage_record per model call into its own session log, whether or not its json
// stream carries them. This turn = the records stamped at or after the turn started (a little slack for clocks).
function copilotLogUsage(sessionId, sinceMs, dir = path.join(HOME, '.copilot', 'session-state')) {
  let text = '';
  try { text = fs.readFileSync(path.join(dir, String(sessionId), 'events.jsonl'), 'utf8'); } catch { return null; }
  let u = null;
  for (const line of text.split('\n')) {
    if (!line.includes('"session.usage_record"')) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (Date.parse(e.timestamp) < sinceMs - 2000 || !e.data?.usage) continue;
    const r = e.data.usage; u ||= { in: 0, cached: 0, out: 0 };
    u.in += r.inputTokens || 0; u.cached += r.cacheReadTokens || 0; u.out += (r.outputTokens || 0); u.ctx = r.inputTokens || 0;
  }
  return u;
}

// ---- models: shown next to every answer ------------------------------------------------------
function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } }
function configModel(ai) {
  if (AIS[ai] && AIS[ai].model) return AIS[ai].model;
  if (AIS[ai] && AIS[ai].cli && AIS[ai].cli !== ai) return configModel(AIS[ai].cli);   // codex2 -> codex's model
  if (ai === 'codex') {
    const t = readText(path.join(HOME, '.codex', 'config.toml'));
    const m = /^model\s*=\s*"([^"]+)"/m.exec(t), eff = /^model_reasoning_effort\s*=\s*"([^"]+)"/m.exec(t);
    return m ? m[1] + (eff ? ` (${eff[1]})` : '') : '';
  }
  if (ai === 'claude') { try { return JSON.parse(readText(path.join(HOME, '.claude', 'settings.json'))).model || ''; } catch { return ''; } }
  if (ai === 'gemini') { try { return JSON.parse(readText(path.join(HOME, '.gemini', 'antigravity-cli', 'settings.json'))).model || ''; } catch { return ''; } }
  if (ai === 'copilot') { try { return JSON.parse(readText(path.join(HOME, '.copilot', 'config.json'))).model || 'auto'; } catch { return 'auto'; } }
  // OpenCode: JAM_OPENCODE_MODEL, else its own config's model, else the free DeepSeek model (free models rotate:
  // opencode models lists the current ones)
  if (ai === 'opencode') {
    if (process.env.JAM_OPENCODE_MODEL) return process.env.JAM_OPENCODE_MODEL;
    try { const m = JSON.parse(readText(path.join(HOME, '.config', 'opencode', 'opencode.json'))).model; if (m) return m; } catch {}
    return 'opencode/deepseek-v4.1-flash-free';
  }
  return '';
}
// claude-opus-5-5 -> Opus 5.5 · gpt-6-astra (medium) -> GPT-6 Astra (medium)
function prettyModel(id) {
  if (!id) return '';
  let m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id);
  if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}`;
  m = /^gpt-([\d.]+)(?:-([a-z]+))?(.*)$/.exec(id);
  if (m) return `GPT-${m[1]}${m[2] ? ' ' + m[2][0].toUpperCase() + m[2].slice(1) : ''}${m[3]}`;
  return id;
}

// Out of usage = the CLI says so in words about limits. Bare "quota" and "insufficient" were enough before, so
// "insufficient permissions" or a token-count line with the word quota marked an AI as exhausted and moved the lead
// (2026-12-03 code review). Only limit wording counts now.
const LIMIT_RX = /(?:usage|rate)[\s_-]*limit|too many requests|(?:quota|limit)\s+(?:exceeded|exhausted|reached)|exceeded\s+(?:[\w-]+\s+){0,3}(?:quota|limit)|insufficient[_ ]quota|out of (?:usage|quota|credits)/i;
const looksLimited = text => LIMIT_RX.test(String(text || ''));

function runTurn(ai, prompt, { sessionId, cwd, onEvent, onRaw, effort, images, env, base }) {
  let child, cancelled = false;
  const promise = new Promise(resolve => {
    const st = { sessionId, text: '', error: '', model: configModel(ai), base: sessionId ? base : null };   // base: session totals after the last turn (codex)
    const cli = cliOf(ai);
    const turnStart = Date.now();
    let buf = '', err = '', tmp = [];
    try {
      // windowsHide (not detached) = its own console without a window, so shells and programs the AI starts cannot
      // change jam's console mode (raw input, cursor) and inherit that hidden console. detached on Windows means NO
      // console: every console program the CLI starts then gets a new, briefly visible window (2026-12-01: the flash
      // right after Enter; tested: hidden child gets its own console, detached child none).
      const [cmd, ...pre] = launch(cli === 'gemini' ? 'agy' : cli);
      const known = new Set(GEMINI_TMP), args = argv(ai, { sessionId, cwd, effort, images, prompt });
      tmp = [...GEMINI_TMP].filter(f => !known.has(f));             // this turn's long-prompt file, if any
      const extra = { ...(env || {}), ...guardEnv(cli) };   // the CLI's guard: opencode2 gets it too
      child = spawn(cmd, [...pre, ...args], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...(Object.keys(extra).length ? { env: { ...process.env, ...extra } } : {}) });
    } catch (e) { dropGeminiTmp(tmp); return resolve({ ok: false, error: e.message, text: '', sessionId }); }
    child.on('error', e => { st.error = e.message; });
    child.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        let e; try { e = JSON.parse(line); } catch { continue; }
        if (onRaw) try { onRaw(e); } catch {}                         // /log pane: the full event, read-only
        for (const a of parse(cli, e, st, cwd)) onEvent && onEvent(typeof a === 'string' ? { kind: 'activity', text: a, cmds: 1 } : a.act ? { kind: 'activity', text: a.act, cmds: a.cmds } : { kind: 'say', text: a.say });
      }
    });
    child.stderr.on('data', d => { err += d; });
    child.stdin.on('error', () => {});
    child.stdin.end(cli === 'gemini' || cli === 'copilot' ? '' : prompt);
    child.on('close', code => {
      dropGeminiTmp(tmp);                                              // this turn's long-prompt file has been read by now
      if (buf.trim().startsWith('{')) { try { parse(cli, JSON.parse(buf), st, cwd); } catch {} }
      if (cli === 'copilot' && st.sessionId) { const lu = copilotLogUsage(st.sessionId, turnStart); if (lu) st.usage = { ...lu, out: Math.max(lu.out, st.usage?.out || 0) }; }
      if (cancelled) return resolve({ ok: false, cancelled: true, error: 'cancelled', text: '', sessionId: st.sessionId, usage: st.usage || null, sessionUsage: st.sessionUsage || null });
      let error = st.error;
      if (!st.text && !error) error = short(err.split('\n').filter(Boolean).slice(-2).join(' '), 300) || `exit code ${code}`;
      const ok = !!st.text && !st.error;
      resolve({ ok, text: st.text, sessionId: st.sessionId, model: st.model, usage: st.usage || null, sessionUsage: st.sessionUsage || null, error: ok ? '' : error, limited: !ok && looksLimited(error + ' ' + err) });
    });
  });
  const cancel = () => {
    cancelled = true;
    if (child && child.pid) execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  };
  return { promise, cancel };
}

// Optional shared usage checker (~/memory/usage.cjs, only on machines that have one; otherwise always GO).
const USAGE = path.join(HOME, 'memory', 'usage.cjs');
// usage.cjs takes ~4.5 s per call, too slow to wait for before every message. A GO answer is remembered and
// refreshed in the background (a real limit still shows up: the CLI reports it and jam marks it). STOP or no
// answer yet: wait for a fresh check, so an AI that is out stays skipped until it has usage again.
const usageCache = {};
const USAGE_FRESH_MS = 10 * 60 * 1000;
function usageCheck(ai) {
  const c = usageCache[ai];
  const fresh = () => usageCheckNow(ai).then(r => { usageCache[ai] = { r, t: Date.now(), pending: null }; return r; });
  if (c && c.r.go) {
    if (Date.now() - c.t > 30 * 1000 && !c.pending) c.pending = fresh();           // quiet refresh
    if (Date.now() - c.t < USAGE_FRESH_MS) return Promise.resolve(c.r);
  }
  return fresh();
}
function usageForget(ai) { delete usageCache[ai]; }
function usageCheckNow(ai) {
  return new Promise(res => {
    if (!fs.existsSync(USAGE)) return res({ go: true, line: 'no usage tracker' });
    execFile(process.execPath, [USAGE, 'check', USAGE_NAME[cliOf(ai)]], { windowsHide: true, timeout: 20000 }, (e, out) => {
      const line = String(out || '').trim().split('\n').pop() || '';
      const rest = line.replace(/^(GO|STOP)\s+\w+:\s*/, '');
      res({ go: !/^STOP/.test(line), credits: /^GO/.test(line) && /^on credits\b/.test(rest), line: rest });
    });
  });
}
function usageMark(ai, why) {
  usageForget(ai);
  if (fs.existsSync(USAGE)) execFile(process.execPath, [USAGE, 'mark', USAGE_NAME[cliOf(ai)], '--why', why.slice(0, 200)], { windowsHide: true }, () => {});
}

// After a stalled turn: stop the CLI's shared background process if it has one. OpenCode runs every `opencode run`
// through one `opencode serve --service`; when that wedges, every later turn waits forever on it (2026-12-03). The
// next run starts a fresh one. Returns what was done, or '' when the seat has nothing to reset.
function resetBackend(ai) {
  if (ai !== 'opencode') return '';
  try {
    if (process.platform === 'win32') {
      require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='opencode.exe'\" | Where-Object { $_.CommandLine -match ' serve' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"],
        { stdio: 'ignore', timeout: 15000, windowsHide: true });
    } else require('child_process').execFileSync('pkill', ['-f', 'opencode serve'], { stdio: 'ignore', timeout: 5000 });
    return "stopped OpenCode's background server";
  } catch { return ''; }
}
module.exports = { ensureSeat, cliOf, _copilotLogUsage: copilotLogUsage, AIS, runTurn, usageCheck, usageMark, configModel, prettyModel, findBin, resetBackend, _parse: parse, _countCommands: countCommands, _argv: argv, _looksLimited: looksLimited, _dropGeminiTmp: dropGeminiTmp, _geminiTmp: GEMINI_TMP, MEM, DENY_CMDS, _guardEnv: guardEnv };
