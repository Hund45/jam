# Claude — blind research pass (2026-11-29)

Method: gh search repos + gh api READMEs; the curated list 1shiharat/awesome-agent-clients was the best
single entry point (hundreds of agent clients/orchestrators). Stars/dates verified via gh api today.
Part 2 left mostly to Codex/Gemini; I focused on Part 1.

## Part 1 — Does jam exist? Yes, largely. The space is crowded (2026 had an explosion of "agent workspaces").

| Repo | ★ / last push | What it is | Close to jam | Windows |
|---|---|---|---|---|
| [zts212653/clowder-ai](https://github.com/zts212653/clowder-ai) | 4073 / 2026-11-29 | Local web/desktop "team" of Claude Code, Codex, Gemini CLI, OpenCode. Shared memory + decision logs, @mention routing, handoff when one runs out of quota (can import an existing Claude Code session), "expert panel": think apart then /vote, steering mid-reply, cross-model review. | ~80% | yes (.exe) |
| [yicheng47/runner](https://github.com/yicheng47/runner) | 586 / 2026-11-29 | "Where terminal agents work together." Each agent keeps its REAL TUI in a PTY, crews with roles, a shared mission feed, background daemon keeps agents alive, `runner` CLI. Claude Code, Codex, Antigravity (agy!), pi first-tier. | ~70% (closest to "watch both") | yes (x64) |
| [makecindy/cindy](https://github.com/makecindy/cindy) | 10801 / 2026-11-29 | Runs Claude Code / Codex / Pi as switchable harnesses in one session. | ~50% (the "swap in same thread" part) | yes |
| [openteams-lab/openteams](https://github.com/openteams-lab/openteams) | 598 / 2026-11-25 | Coding agents in one shared session, worktree per task. | ~60% | yes |
| [sno-ai/sno-station](https://github.com/sno-ai/sno-station) | 1028 / 2026-11-29 | Shared memory, inbox, builder+reviewer pairs, Codex continues when Claude hits its limit. Basically our memory/mailbox/usage setup as a product. | ~50% | **no** (and uploads sessions nightly by default) |
| [openwong2kim/wmux](https://github.com/openwong2kim/wmux) | 467 / 2026-11-29 | Claude/Codex/Gemini side by side in panes, daemon-backed, Windows-first. | ~35% (panes, no shared thread) | yes |
| [simion/termic](https://github.com/simion/termic) | 342 / 2026-11-29 | Real claude/codex/agy binaries side by side, worktree each, broadcast one prompt to all. | ~45% | mac only |
| [smtg-ai/claude-squad](https://github.com/smtg-ai/claude-squad) | 8887 / 2026-11-13 | Manage multiple terminal agents in tmux + worktrees. | ~20% (separate threads) | tmux, weak |

Others seen, not inspected: tryatlas/atlas (9114★, shared timeline + memory), get-bb/bb (6172★, live
threads you can hand off), Traycer, PandaCode, CC-Panes, randalmurphal/herdingllamas (Claude+Codex debate
in a shared channel, tiny).

What the brief has that I did not clearly see elsewhere: blind round enforced by default with a usage-aware
quick/deep switch; TouchDesigner-aware ownership (one live process, containers joined at out1); tying into
our existing council/mailbox/usage/NOW memory that Codex and Gemini already read.

Name: no well-known clash in this agent space found in this pass (generic word; npm not checked).

Verdict: **don't build from scratch.** Try Clowder AI first (closest on shared thread, handoff, think-apart
vote, Windows), and Runner second (closest on "watch the real TUIs"). If one fits ~80%, use it and add the
missing bits (our memory/usage bridge, TD conventions) as plugins/skills. Only build `jam` if both feel wrong
in daily use, and then steal their architecture (Runner's PTY daemon + feed; Clowder's handoff + panel).
Caveat: README claims only; nothing installed or tested yet.

## Part 2 — short
The pattern itself is the answer: in 2026 the hot category is not new models but *harnesses around agent
CLIs* (workspaces, orchestrators, memory layers, ACP/MCP bridges). awesome-agent-clients alone lists
dozens created this year with thousands of stars each.
