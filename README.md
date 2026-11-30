# jam

**New here? See [INSTALL.md](INSTALL.md)** (Windows; it also has steps for AI agents installing jam for you).
Check a machine with `jam --doctor`.

One terminal, one conversation, several AI CLIs, each with its **full native powers**: own tools, MCP servers
(TouchDesigner too), instructions and memory, no approval prompts (Claude bypassPermissions, Codex from its own
full-access config, agy yolo). One safety net: `lib/guard.cjs` (Claude PreToolUse hook) blocks wiping drives,
system folders or the whole user folder; Windows already protects System32 without admin rights. Codex and agy have
no hook, only the prompt rule. `@all`, `/deep` and `/debate` ask the AIs not to edit (two writers at once). Installed with `npm link` (command `jam`, shim in `%APPDATA%\npm`).

```
jam                  picker: who's in (space / enter), r = resume last jam
jam --resume [id]    continue the last jam, or one by id prefix (also: jam r)
jam sessions         list recent jams
jam +claude +codex   skip the picker
jam --cwd <dir>      folder the AIs look at (default: current folder)
jam --plain          no colours / animation
```

In the conversation: plain message → lead AI · `@codex …` · `@all …` · `/deep <q>` (blind round on one frozen
packet with fresh sessions, reveal, one discussion round) · `/in /out /only /lead /who` · `/decide <text>` ·
`/propose` (lead suggests decisions, you accept) · `/brief` · `/color codex #e8e8e8` (saved; `reset`) · `esc` stops
working AIs · `/quit`.

Open debate: `/debate <topic>`, no options on purpose. Two AIs (random order, each in its own fresh session) pick
the position they actually find convincing, may change it, decide themselves when to push or give ground, and end
a turn with `[done]` when they think it has run its course (the other gets the last word). Safety cap 10 turns per
run (usage); `/debate continue [something to add]` goes on. Type during a debate and press Enter to step in:
they hear it at the next turn (a command or @name pauses the debate instead); esc pauses. When they end it themselves, a neutral recap follows (also `/debate recap`): written by a
third AI in the jam if there is one, else by a fresh session of one debater, alternating, that only sees "Alpha" and
"Beta" (names put back afterwards); it ends with "Moved more: …" (whose position changed most, not who is right).
The debate lands in the jam transcript, so `@all what did you take from that?` works.
Note: Codex's resumed session re-reads its whole history each turn, so its input grows per turn (19k → 81k over 4
turns in a test); Claude's stays ~20-24k.

Footer (like Claude Code): the input band stays anchored under the output, also while the AIs work, with the
equalizers above it; Enter while working queues the message. Input bar: own line editor (`ui.input`), a wide shaded bar whose left edge takes the colour of whoever will receive
the message, with a live label above ("→ codex · GPT-6 Astra (medium)"). Multi-line paste, history (↑/↓), esc
clears, ctrl+c quits. Every answer shows the model that produced it and its tokens (in/out); the input bar shows
running token totals per AI on the right; `/tokens` gives the breakdown. Counted = new input + output; cached
re-reads (same context re-sent on every tool call, cheap) only appear in `/tokens`. Most of each
turn's input is the CLI's own system prompt (~19-21k), mostly cached. Tests: `node test/input.test.cjs`, `render`, `picker`, `guard`.

## How it works
- `lib/adapters.cjs`: one headless turn per CLI, normalized activity events. Claude `-p --output-format stream-json`
  (`--strict-mcp-config`, edit/shell tools disallowed); Codex `exec --json` with `sandbox_mode="read-only"` and every
  MCP server from `~/.codex/config.toml` disabled (the global config is full-access!); Gemini via `agy -p
  stream-json` with a read-only allowlist. Each AI keeps one resumable session and gets only what is new since its
  last turn.
- `lib/store.cjs`: `~/.jam/sessions/<id>/` holds `meta.json`, `events.ndjson` (sequence numbers), `decisions.ndjson`,
  `brief.md`, `packets/` (frozen /deep packets). Decisions exist only when the user accepts them.
- `lib/ui.cjs`: picker, calm equalizer per working AI, `render()` for answers (readable width, hanging list
  indents, verbatim code blocks).
- Usage (optional): if `~/memory/usage.cjs` exists, the picker and every turn call `usage.cjs check`; quota errors are marked there.
- The AIs follow their usual AGENTS.md/CLAUDE.md (asked to keep the start routine quick). Full MCP loading makes
  Claude's turn input ~90k (mostly cached) instead of ~20k.

## Known limits (v1)
- Gemini/agy is experimental: in tests it ignored the jam framing (ran the start routine, answered something
  else) and drops its whole answer when a tool is denied. See `spike/`.
- Design and research: `BRIEF.md`, `research/SYNTHESIS.md`; council: `memory/council/sessions/2026-11-29-jam-v1-plan`.
