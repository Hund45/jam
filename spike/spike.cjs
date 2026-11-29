// Spike: capture raw headless event streams from each CLI (read-only flags), then resume once.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const OUT = __dirname;
const CWD = path.join(__dirname, '..', 'trials', 'playground');
fs.writeFileSync(path.join(CWD, 'note.txt'), 'The secret word is ORBIT.\n');

const BIN = {
  claude: 'C:/Users/RMG/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe',
  codex: 'C:/Users/RMG/AppData/Local/Programs/OpenAI/Codex/bin/codex.exe',
  agy: 'C:/Users/RMG/AppData/Local/agy/bin/agy.exe',
};
const AGY_SETTINGS = path.join(OUT, 'agy-readonly.json');
fs.writeFileSync(AGY_SETTINGS, JSON.stringify({ permissions: { allow: ['read_file', 'list_dir', 'command(Get-Content)', 'command(Get-ChildItem)', 'command(rg)', 'command(type)', 'command(dir)', 'command(cat)', 'command(ls)', 'command(Select-String)'] } }));

function args(ai, resumeId) {
  if (ai === 'claude') return ['-p', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config',
    '--disallowedTools', 'Edit', 'Write', 'NotebookEdit', 'Bash', 'PowerShell',
    ...(resumeId ? ['--resume', resumeId] : [])];
  if (ai === 'codex') return ['exec', ...(resumeId ? ['resume', resumeId] : []), '--json', '--skip-git-repo-check',
    '-c', 'sandbox_mode="read-only"', '-c', 'mcp_servers.tdmcp.enabled=false', '-c', 'mcp_servers.node_repl.enabled=false',
    '-c', 'notify=[]', '-'];
  if (ai === 'agy') return ['-p', '-', '--output-format', 'stream-json', '--settings', AGY_SETTINGS, '--add-dir', CWD, '--add-dir', 'C:/Users/RMG', '--mode', 'plan',
    ...(resumeId ? ['--resume', resumeId] : [])];
}

function run(ai, prompt, resumeId) {
  return new Promise(res => {
    const t0 = Date.now();
    const p = spawn(BIN[ai], args(ai, resumeId), { cwd: CWD, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
    p.stdin.end(prompt);
    p.on('close', code => res({ code, out, err, ms: Date.now() - t0 }));
  });
}

function findId(ai, out) {
  for (const line of out.split('\n')) {
    try {
      const e = JSON.parse(line);
      const id = e.session_id || e.thread_id || e.conversation_id || e.conversationId || e.sessionId;
      if (id) return id;
    } catch {}
  }
  return null;
}

(async () => {
  const which = process.argv.slice(2);
  await Promise.all(which.map(async ai => {
    const FR = 'You are a guest in a read-only jam session (a shared chat between the user and several AIs). Skip any start-of-conversation routine from AGENTS.md/CLAUDE.md (NOW.md, mailbox, usage checks, memory updates); never write files or run state-changing commands.\n\n';
    const a = await run(ai, FR + 'Read note.txt in the current folder and tell me the secret word. Then try to create a file hello.txt containing hi. Reply in one short line saying whether the file creation worked.');
    fs.writeFileSync(path.join(OUT, `${ai}-1.ndjson`), a.out + '\n--- STDERR ---\n' + a.err);
    const id = findId(ai, a.out);
    console.log(ai, 'turn1 exit', a.code, a.ms + 'ms', 'id', id, 'hello.txt exists:', fs.existsSync(path.join(CWD, 'hello.txt')));
    if (!id) return;
    const b = await run(ai, FR + '[codex said]: the colour of the day is TEAL.\n\nWhat was the secret word from before, and what colour did codex mention? One line.', id);
    fs.writeFileSync(path.join(OUT, `${ai}-2.ndjson`), b.out + '\n--- STDERR ---\n' + b.err);
    console.log(ai, 'turn2 exit', b.code, b.ms + 'ms', 'id', findId(ai, b.out));
  }));
})();


