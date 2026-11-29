## Part 1

**Jam’s pieces already exist; I found no verified project implementing the whole brief.** The gap is combining a shared conversation, visible native agents, enforced independent rounds, portable context, and coordinated editing.

Verified through GitHub API metadata, READMEs, and selected source files on **2026-11-29**. Dates below mean **last repository push**, not necessarily a release. Features are documented, not locally tested. Match percentages are my assessment against your entire brief.

| Project · stars · last push | Match | What exists—and what exceeds the brief | Missing / Windows |
|---|---:|---|---|
| **[agentchattr](https://github.com/bcurts/agentchattr)** · 1,610★ · 2026-10-24 | **75%** | Shared human/agent chat; participant toggles; Claude, Codex, Gemini; messages injected into real running terminals. Persistent channels, summaries, jobs, debate templates. Goes further with scheduling, roles and conversation-loop limits. | Browser conversation plus separate terminals, rather than one terminal workspace. No documented blind-round barrier, worktree isolation or enforced file leases. **Native Windows**, using Win32 console injection. |
| **[Conduit](https://github.com/arlofyi/conduit)** · 4★ · 2026-11-29 | **70%** | Actual agent PTYs side by side, including **agy**; controller can spawn/send/stop; worktrees; usage and quota panels; decisions, handoffs and task claims. Exceeds the brief with editor, Git graph and phone access. | Its central Conductor delegates work; that differs from your direct, equal broadcast conversation. No documented blind-first workflow or universal shared transcript. **Native Windows/macOS/Linux**. Promising but extremely lightly adopted. |
| **[multiagent](https://github.com/matheusvanzan/multiagent)** · 2★ · 2026-07-09 | **65%** | Closest conversational prototype: one prompt, shared transcript, resumable sessions, configurable CLI roster. Toggle parallel independent answers versus sequential discussion at runtime. Adds bilingual UI and plain-terminal fallback. | Invokes headless CLIs per turn; does **not** display their native TUIs. Sends full history repeatedly. No documented live roster toggles, leases or worktrees. **Explicitly Windows-first**. |
| **[Vibeyard](https://github.com/elirantutia/vibeyard)** · 1,396★ · 2026-11-26 | **60%** | Native PTYs, split/swarm views, CLI control interface and cross-provider handoff. Adds session telemetry, cost tracking, Kanban and encrypted peer-to-peer sharing. | Handoff source passes a **transcript-file path** to the next agent; it is not jam’s curated three-layer context. No verified unified broadcast thread, blind barrier or mandatory ownership. **Native Windows installers**, macOS/Linux. |
| **[orchestrator](https://github.com/ryderderder/orchestrator)** · 13★ · 2026-08-09 | **60%** | Visible tmux teammates, message injection, resumable provider sessions, quota-aware routing, worktrees and a landing command. Stronger operational lifecycle than the brief currently specifies. | Primarily lead/worker orchestration; no documented equal shared conversation or blind council. **Windows through WSL**, not native PowerShell. |
| **[llm-council](https://github.com/blessthis/llm-council)** · 0★ · 2026-10-06 | **40%** | Independent real-CLI answers, anonymous identities, synthesis, cross-examination and delayed reveal. Adds SQLite persistence and per-model cooldown tracking. | Headless MCP service; no native panes or editing isolation. Mandatory scoring conflicts with your “agreement, not contests” preference. **Windows explicitly untested**. |

**Two distinctions matter.** A shared chat room does not guarantee every model received identical context. Likewise, a file “claim” is not necessarily an enforced lock—agentchattr’s `chat_claim`, for example, claims an **identity**, not file ownership.

Vibeyard’s handoff implementation is particularly instructive: “full context” in product language can mean “ask the next agent to read this transcript.” That is useful, but materially weaker than jam’s goals/decisions/recent-turns design. [Inspected source](https://github.com/elirantutia/vibeyard/blob/main/src/main/providers/resume-handoff.ts).

**Name clash: yes.** The bare [`jam` npm package](https://www.npmjs.com/package/jam) already belongs to a JavaScript worker runtime. More directly, **Jam.dev** already serves AI coding agents through MCP and a [GitHub skills/plugin repository](https://github.com/jamdotdev/skills) (13★; pushed 2026-11-18). Keep `jam` as a local command if desired; choose a distinctive public/package name.

**Verdict: build a thin jam controller on your existing local infrastructure.** Don’t rebuild council, mailbox or usage management. Borrow agentchattr’s messaging approach and evaluate Conduit as the visible-terminal host before implementing a terminal renderer.

I would **not fork an entire application yet**: the closest conversation tool lacks native panes; the strongest pane host has different conversation semantics. Your distinctive work is the neutral transcript, `/in`–`/out`, identical prompt delivery, blind reveal barrier, and ownership enforcement. If you relax the single-terminal requirement, **agentchattr is the best immediate use-as-is trial**.

## Part 2

The explosion is measurable: GitHub reported **70,000+ new public generative-AI projects in 2024**, with project totals up **98% year over year**. That supports an AI ecosystem boom—not a claim that every growing repository was written by AI. [GitHub Octoverse](https://github.blog/news-insights/octoverse/octoverse-2024/).

Standouts below are verified; notation is **stars / last push**, with stars rounded.

| Category | Standout repositories |
|---|---|
| **Coding assistants and autonomous development** | [Aider](https://github.com/Aider-AI/aider) — 50.3k / 2026-05-22; [OpenHands](https://github.com/OpenHands/OpenHands) — 94.6k / 2026-11-29 |
| **Local inference and model serving** | [llama.cpp](https://github.com/ggml-org/llama.cpp) — 136.6k / 2026-11-29; [Ollama](https://github.com/ollama/ollama) — 188.5k / 2026-11-29 |
| **Image/video generation and workflow graphs** | [ComfyUI](https://github.com/Comfy-Org/ComfyUI) — 149.2k / 2026-11-29; [Diffusers](https://github.com/huggingface/diffusers) — 35.0k / 2026-11-29; [StreamDiffusion](https://github.com/cumulo-autumn/StreamDiffusion) — 10.8k / **2024-12-04** |
| **Agent orchestration** | [LangGraph](https://github.com/langchain-ai/langgraph) — 45.6k / 2026-11-29; [AutoGen](https://github.com/microsoft/autogen) — 62.0k / 2026-11-12 |
| **Private knowledge, RAG and application builders** | [Dify](https://github.com/langgenius/dify) — 162.1k / 2026-11-29; [AnythingLLM](https://github.com/Mintplex-Labs/anything-llm) — 68.8k / 2026-11-24 |
| **Tool bridges and browser automation** | [MCP servers](https://github.com/modelcontextprotocol/servers) — 92.3k / 2026-11-27; [Browser Use](https://github.com/browser-use/browser-use) — 122.3k / 2026-11-28 |

**For you specifically:**

- **TouchDesigner:** [Official TDMCP](https://github.com/TouchDesigner/TDMCP) — **130★ / 2026-11-16**—is disproportionately relevant: agents can build networks, inspect errors/cook times and capture outputs. The underrated opportunity is improving deterministic GLSL/POP systems through feedback, not generating every video frame with diffusion.
- **Real-time visuals:** StreamDiffusion is relevant, but its old push date matters. Published performance uses an **RTX 4090**, not your 2070 SUPER. Treat it as an experimental integration, not a promised frame rate.
- **RTX 2070 SUPER, 8GB:** Start with llama.cpp/Ollama for quantized small models and ComfyUI for image workflows. My practical starting estimate is **4–8B models at roughly 4-bit**, modest context, one GPU workload at a time; actual fit depends on architecture and context. Avoid planning simultaneous heavy inference and TouchDesigner rendering.
- **Godot:** [Godot MCP](https://github.com/Coding-Solo/godot-mcp) — **6,815★ / 2026-04-16**—connects editing to running projects and collecting debug output. That feedback loop is more valuable to your games than another prompt library.
- **Jam:** the small repositories in Part 1 are more directly useful than giant orchestration frameworks. **Stars measure attention, not fit**; StreamDiffusion and Aider also illustrate why activity dates belong beside popularity.

**Sources:** linked repository READMEs/API metadata and the inspected handoff source above; [GitHub Octoverse](https://github.blog/news-insights/octoverse/octoverse-2024/), [Derivative’s MCP documentation](https://derivative.ca/UserGuide/MCP), [Jam MCP](https://jam.dev/blog/meet-the-new-jam-mcp/), [npm jam](https://www.npmjs.com/package/jam).