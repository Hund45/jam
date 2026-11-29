# Council: plan v1 of `jam` (a pure-terminal shared conversation for several AI coding CLIs)

We want critics, not yes-sayers. Attack the design where it is weak. Disagree with each other and with the user
where you have reasons. Propose concrete alternatives.

## The idea (user's own, refined in conversation)
A Windows command `jam` that runs ONE conversation in ONE terminal with several AI coding CLIs at once:
Claude Code, Codex CLI, Gemini via Antigravity CLI (agy) first; DeepSeek and other models later.
- `jam` alone opens a checkbox picker: which AIs are in, live usage/limit state per AI (greyed out when out of
  quota, with reset time), Enter = last selection, `r` = resume last jam. Flags (`jam +codex`) optional.
- Mid-conversation: `/in gemini`, `/out claude`, `/who`, `/only codex`.
- The user's words go DIRECTLY to every active AI. No AI relays or re-briefs another (avoids telephone effect;
  each AI thinks for itself).
- Blind first round (each answers without seeing the others), then reveal + discussion. Quick mode (one AI
  answers) vs deep mode (blind + discussion), because deep mode multiplies usage.
- The user settles disagreements; AIs recommend.
- Hot swap / handover with three context layers: (1) state = files/projects, the new AI inspects them directly
  (files, MCP tools like a live TouchDesigner bridge); (2) why = goals, decisions, rejected ideas, taste, kept in a
  rolling brief/decision log maintained by jam; (3) in-flight = last ~10 turns verbatim. jam keeps its own
  neutral transcript (user msgs + AI replies, tool calls compressed to one line). A joining AI gets brief +
  recent turns + path to full transcript. When an AI hits its usage limit, jam offers handover.
- Not interfering: shared thinking, split doing. Plan together, explicit ownership, mandatory file leases.
  Code: one git worktree per agent. TouchDesigner (one live process, edited by all): separate containers per
  agent, or role split (one builds, one reviews) as default.
- The user wants to SEE the agents work.

## Existing local infra jam should build on (Node.js scripts)
- council.cjs: structured blind multi-AI decisions (this council).
- mailbox.cjs: messages between agents + advisory file leases (check/lease/release).
- usage.cjs: per-AI usage check (GO/STOP + reset time), mark/clear on quota refusals.
- A shared memory folder with a live board (NOW.md) that all agents read at start = manual handover today.
- Headless invocations already proven: `claude -p` (resume possible), `codex exec` (and `codex exec resume`),
  `agy -p` with a JSON permission allowlist (headless agy auto-denies shell commands).
- Native transcripts on disk: Claude ~/.claude/projects/**/*.jsonl, Codex ~/.codex/sessions/**/*.jsonl,
  agy location unknown. Raw transcripts are 0.2-20 MB and mostly tool noise.

## Research done (GitHub, 2026-11-29, three blind passes)
Many near-matches, none does it all, and none is a pure terminal tool on Windows:
- Clowder AI (4k stars): web UI, agents headless via stream-json, quota handoff, think-apart-then-vote; many
  open Windows bugs.
- agentchattr (1.6k): BROWSER chat + real agent terminals; server types "read the chat via MCP" into each agent
  TUI (Win32 console injection); agents pull history themselves (not identical context); loop guard after N
  AI-to-AI hops; dormant since July, broke on mcp 2.x.
- Runner (586, Rust): real PTYs in a desktop app + one append-only NDJSON event feed per mission; crew/role
  model; mostly one developer.
- Vibeyard: "handover" = pass the old transcript path to the next agent.
- initech: pure terminal TUI, Unix only.
The user REJECTED the browser UI: jam must be pure CLI/terminal.

## The core tension we need you to resolve
"Watch the real agent TUIs" vs "one terminal". Options we see:
A. Headless per turn (claude -p / codex exec / agy -p with stream-json), jam renders all output in one terminal,
   with its own approval prompts. Simple, identical context, but you lose each CLI's own UI and interactive
   approvals.
B. Real TUIs in PTYs (node-pty/ConPTY) in split panes inside one terminal (or Windows Terminal split panes via
   wt.exe), jam injects messages by typing into them. Watchable, but fragile injection and hard to read replies back.
C. Hybrid: headless for discussion, real TUI only when one AI is handed a build task.
D. Something else.

## Your task (round 1)
Propose the v1 plan: architecture choice (A/B/C/D) with reasons, the smallest useful v1 scope (what to cut),
and the biggest risks. Include at least one criticism of the design above that you believe the user has not
considered. Be concrete (commands, file formats, components), and say what you would test first.
