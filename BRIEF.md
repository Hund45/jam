# jam — design brief (draft, 2026-11-29)

One terminal conversation shared by several AI coding agents (Claude Code, Codex, Gemini/agy first;
DeepSeek and others later). The user toggles who is "in" at any time; everyone keeps the same context.

## Agreed so far
- `jam` with no flags opens a picker: checkboxes per AI, live usage/limit state, Enter = last selection,
  `r` = resume last jam. Flags (`jam +codex`) are optional shortcuts. Mid-chat: `/in`, `/out`, `/who`.
- The user wants to SEE the agents work (not a hidden backend).
- The user's words go to every active AI directly. No AI relays or re-briefs another (avoids telephone
  effect; each AI thinks for itself).
- Blind first round (each answers without seeing the others), then reveal + discussion. Quick mode
  (one AI answers) vs deep mode (blind + discussion) because deep mode multiplies usage.
- The user decides disagreements; AIs recommend (council = agreement, not contests).

## Hot swap / shared context
Three layers:
1. State (files, TD network): new AI inspects it directly (files, TD MCP).
2. Why (goals, decisions, rejected ideas, taste): jam keeps a rolling brief.md / decision log.
3. In-flight: last ~10 turns verbatim.
jam keeps its own neutral transcript (user msgs + AI replies, tool calls compressed to one line).
Joining AI gets brief + recent turns + path to the full transcript. Usage limit hit -> offer handover.
Raw native transcripts exist on disk (Claude ~/.claude/projects/*.jsonl, Codex ~/.codex/sessions/**.jsonl;
Gemini/agy location unknown) but are too noisy to hand over raw.

## Not interfering
Shared thinking, split doing. Plan together, then explicit ownership (who edits what), mandatory leases
(existing mailbox.cjs leases, today advisory). Code: one git worktree per agent, merge after.
TouchDesigner (one live process): separate containers per agent joined at out1, or role split
(one builds, one reviews) — default mode.

## Builds on existing local infra
C:\Users\RMG\memory: council.cjs (multi-AI decisions), mailbox.cjs (messages + leases), usage.cjs
(limits), NOW.md (manual handoff board).

## Open questions
- Does this already exist (or 80% of it)? Use/fork instead of build if so.
- Name `jam` — check clashes.
- How do the real interactive TUIs get shown side by side (tmux-like panes on Windows? embedded PTYs?)
  while jam injects messages into them?
