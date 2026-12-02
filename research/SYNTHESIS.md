# jam research — synthesis of 3 blind passes (2026-11-29)

Reports: claude-report.md, codex.md, gemini.md (same PROMPT.md, answered blind).

## Biggest finding
The three AIs found almost entirely DIFFERENT top projects. The space ("agent workspaces/orchestrators")
is so crowded in 2026 that no single search covers it. Blind rounds proved their value on day one.

## Candidates (stars/last push verified via gh api 2026-11-29)
| Project | ★ | Found by | Why it matters |
|---|---|---|---|
| zts212653/clowder-ai | 4073 | Claude | Shared thread + memory, quota handoff, think-apart then vote, Win .exe. Closest overall. |
| bcurts/agentchattr | 1610 | Codex | Shared chat with participant toggles; injects into REAL running terminals; native Windows. Best use-as-is trial. |
| yicheng47/runner | 586 | Claude | Real TUIs in PTYs + shared mission feed; Claude/Codex/agy; Windows x64. |
| elirantutia/vibeyard | 1396 | Codex | Real PTYs + cross-provider handoff; but handoff = "read this transcript path" (weak). |
| herdrdev/herdr | 53493 | Gemini | Agent terminal multiplexer/daemon (substrate, not controller). |
| nmelo/initech, arlofyi/conduit, matheusvanzan/multiagent | tiny | Gemini/Codex | Prototypes very close to the idea; good to read, not to depend on. |

## Agreement
- Nobody implements the whole brief. Missing everywhere: enforced blind round with quick/deep switch,
  curated 3-layer handover (state / why / in-flight), enforced ownership, TouchDesigner conventions,
  link to our memory/usage/mailbox.
- Name: `jam` clashes publicly (npm `jam`, Jam.dev which ships an MCP for agents). Fine as a local command;
  needs another name if ever published.

## Disagreement
- Claude: try Clowder AI / Runner first, build only if they don't fit.
- Codex + Gemini: build a thin controller on the existing local infra (council/mailbox/usage/NOW);
  borrow agentchattr's terminal injection, maybe Conduit/node-pty for panes.

## Suggested path (reconciled)
1. Short trial (~1 h, user drives): Clowder AI and agentchattr on one real task. Note what feels right/wrong.
2. Then build thin `jam` on local infra, stealing the parts that felt right.

## Maturity check (gh api, 2026-11-29)
| | Clowder AI | agentchattr | Runner | Vibeyard | Conduit |
|---|---|---|---|---|---|
| Age / version | 8.5 mo, v0.14.1 | 9 mo, v0.5.0 | 7 mo, nightlies | 8 mo, v0.3.11 | 5 mo, v0.56 |
| Commits / contributors | 629 / 40 | 175 / 11 | 2840 / 6 (one dev) | 563 / 15 | 1094 / 4 |
| Last 30 days | 17 commits | **0** (last release Jul) | 100+ | 16 | 100+ |
| Open issues+PRs (Windows) | 424 (80 Windows) | 31 (2) | 92 (45) | 41 (7) | 3 |
| Stack | TS web app + desktop | Python server + MCP | Rust/GPUI daemon | Electron | Tauri/Rust |
| How agents run | headless stream-json, web UI renders | real TUIs; server types "read chat" into them | real PTYs; agents post to NDJSON feed via `runner` CLI | real PTYs | real PTYs + Conductor |

How they differ from jam:
- Clowder: agents headless (no live TUIs), AI-to-AI @mention routing + persistent "cat" personas; big and
  heavy (1.6 GB repo, Chinese-first community); Windows desktop has many open bugs (blank pages, Codex timeouts).
- agentchattr: simplest and closest to "your words, toggles, real terminals", but AIs pull history via MCP
  (each reads what it chooses, not identical context), no blind round, loop guard instead; looks dormant.
- Runner: best engineering for watching real TUIs; one shared append-only feed = close to our neutral
  transcript; crew/mission model is task-oriented (roles + missions), not a free conversation; one developer.
- Common gap: nobody forces a blind first round, curated why-layer handover, or enforced file ownership.

## Side findings for the user (Part 2)
TouchDesigner/TDMCP (official, 130★) and 8beeeaaat/touchdesigner-mcp (642★); hi-godot/godot-ai (3745★)
and Coding-Solo/godot-mcp (6815★) for a Godot game project; local AI on 8 GB: llama.cpp/Ollama with 4-8B Q4 models,
ComfyUI; kokoro (tiny TTS) and faster-whisper (already used in Relentless Arnold).
Note: Gemini's star counts for big repos are stale (no gh access); Codex's are verified.
