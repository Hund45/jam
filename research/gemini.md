## Part 1 — Does jam already exist?

No single tool implements the full `jam` vision. The open-source landscape is currently fragmented: specialized agent multiplexers solve PTY persistence and byte monitoring, Git-worktree managers solve parallel file conflicts for solo tools, and research frameworks handle multi-model debate via raw APIs. None stitch together live interactive agent TUIs, a shared conversational thread, blind debate rounds, and mid-flight hot-swapping.

### Existing Projects & Closeness

#### 1. [nmelo/initech](https://github.com/nmelo/initech)
* **Stats:** ~32 stars | Active (late 2025/2026)
* **What it does:** A Go-based agent runtime and terminal UI designed specifically as a `tmux` alternative for running multiple coding agents (Claude Code, Codex, Amp, CLI). Provides PTY-backed panes, reliable socket IPC messaging (preventing the silent message drops common in `tmux send-keys`), live terminal byte-flow monitoring (active, idle, stalled), and parses Claude JSONL logs.
* **Closeness to jam:** **55%**
* **What it does better:** Solves the core IPC reliability and agent state-detection problem without depending on external terminal emulators.
* **What is missing:** No shared conversation thread or prompt broadcaster; no rolling brief, decision log, or handover memory; no blind-then-discuss council protocol; no Git worktree orchestration.
* **Windows support:** **Poor / Untested.** Built entirely on Unix domain sockets and Unix PTY mechanisms; no native ConPTY or Windows named pipes.

#### 2. [ClickHouse/multiagent-terminal](https://github.com/ClickHouse/multiagent-terminal)
* **Stats:** ~14 stars | Active (late 2025/2026)
* **What it does:** An Electron/xterm.js developer environment built to run multiple Claude Code instances simultaneously, automatically isolating each agent in its own `git worktree`. Features scrollback protection, named-pipe status notifications, auxiliary manual shell tabs, diff inspectors, and token spend tracking.
* **Closeness to jam:** **45%**
* **What it does better:** Fully automates the `git worktree` isolation lifecycle per agent and features native named-pipe status tracking.
* **What is missing:** Hard-coded strictly to Claude Code (cannot orchestrate Codex, Gemini CLI, etc.); instances run completely isolated tasks with zero shared conversation thread, handover memory, or multi-agent debate.
* **Windows support:** **Good.** Built with cross-platform named pipes and Electron.

#### 3. [herdrdev/herdr](https://github.com/herdrdev/herdr)
* **Stats:** ~53k stars (ecosystem/project) | Active (late 2025/2026)
* **What it does:** A high-performance Rust terminal multiplexer and background server built specifically as the runtime home for AI coding agents. Keeps terminals alive across disconnects/reboots, tracks agent idle/blocked states, and exposes a CLI/socket API so agents can programmatically drive panes.
* **Closeness to jam:** **35%**
* **What it does better:** Exceptional background daemon persistence, session layout restoration, and low-level agent-driven pane management.
* **What is missing:** It is a low-level multiplexer/substrate, not an orchestration controller: no unified conversation thread, no prompt injection layer, no context handoffs, and no consensus mechanism.
* **Windows support:** **Partial.** Offers a native Windows PowerShell installer, but daemon/socket IPC is optimized primarily for macOS/Linux.

#### 4. [Azzamubaidillah/ai-council](https://github.com/Azzamubaidillah/ai-council) / [ncoetzee/llm-council](https://github.com/ncoetzee/llm-council)
* **Stats:** ~10–50 stars each | Active (2025/2026)
* **What they do:** Multi-agent deliberation and adversarial debate frameworks where multiple models (Claude, GPT, Gemini, DeepSeek) review proposals, challenge assumptions, and synthesize agreement.
* **Closeness to jam:** **25%**
* **What they do better:** Formalized structured debate protocols (advocate, adversary, synthesizer) and blind consensus scoring.
* **What is missing:** Pure API-level script wrappers. They do not run or interact with real terminal coding agents (Claude Code, Codex CLI), lack tool execution, and have no filesystem or PTY awareness.
* **Windows support:** **Full** (standard Python/Node scripts).

---

### Name Clash Check: "jam"
The name **`jam` clashes heavily** across developer tooling:
1. **[jam.dev](https://jam.dev):** Major, widely used developer bug-reporting tool with deep GitHub integration, hundreds of thousands of users, and official packages under `@jam.dev` on npm.
2. **`jam` on npm:** The legacy JavaScript front-end package manager ([jamjs](https://www.npmjs.com/package/jam)) permanently occupies the un-scoped `jam` package name on npm.
3. **Perforce Jam:** The classic C/C++ build tool (`FTJam` / `Jam`), still prevalent in systems programming.
4. **Developer ambiguity:** Clashes conceptually with "Jamstack" and "Game Jam" utilities.

> **Recommendation:** Rename the CLI to avoid collisions in path resolution, package registries, and documentation. Strong alternatives: **`band`** (jamming together, distinct), **`consul`**, **`ensemble`**, or **`cadence`**.

---

### Verdict: Build our own on top of local infra
**Do not use or fork an external project.** Build `jam` natively on top of the existing machine infrastructure (`C:\Users\RMG\memory`).

**Why:**
1. **Windows PTY Reality:** Tools like `initech` and `herdr` are deeply anchored in Unix PTYs and sockets. Porting or wrestling them on Windows is high-friction compared to writing a focused Node/TypeScript controller utilizing `node-pty` (ConPTY) or Windows Terminal CLI splits (`wt.exe`).
2. **Local Foundation Already Exists:** The user already owns and runs the hardest orchestration primitives in `C:\Users\RMG\memory`:
   - `council.cjs`: Blind multi-AI consensus and scoring.
   - `mailbox.cjs`: Agent IPC messaging and advisory file leases.
   - `usage.cjs`: Real-time quota and limit tracking.
   - `NOW.md`: Proven handoff memory convention.
3. **Architecture Path:** Build `jam` as a lightweight Node controller. It multiplexes the user prompt to the selected agents, enforces advisory file leases and `git worktree` isolation, invokes `council.cjs` logic for blind rounds, and manages a shared rolling brief in memory.

---

## Part 2 — The GitHub explosion since AI

Since ~2023, software development on GitHub underwent a seismic shift: moving from raw model weights and basic chatbot wrappers to autonomous coding agents, quantized local runtimes, and node-based generative media.

### Standout Categories & Verified Repos

1. **Local LLM Inference & Quantization Runtimes**
   - [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp) (~75k stars | highly active): The foundation of edge AI, enabling fast GGUF inference on consumer CPUs/GPUs.
   - [ollama/ollama](https://github.com/ollama/ollama) (~120k stars | highly active): Standardized, zero-config model serving and distribution with OpenAI-compatible endpoints.
   - [vllm-project/vllm](https://github.com/vllm-project/vllm) (~35k stars | highly active): Industrial-grade PagedAttention serving for high-throughput concurrency.

2. **Autonomous Coding Agents & TUI Pair Programmers**
   - [paul-gauthier/aider](https://github.com/paul-gauthier/aider) (~28k stars | highly active): The pioneer of git-aware terminal pair programming with repository mapping and auto-commits.
   - [All-Hands-AI/OpenHands](https://github.com/All-Hands-AI/OpenHands) (~45k stars | highly active): Full-stack autonomous software development platform running inside Docker sandboxes.
   - [cline/cline](https://github.com/cline/cline) (~40k stars | highly active): Human-in-the-loop autonomous coding agent integrating terminal, browser, and MCP tooling.

3. **Multi-Agent Orchestration & Simulation**
   - [microsoft/autogen](https://github.com/microsoft/autogen) (~38k stars | highly active): Event-driven multi-agent conversation patterns and distributed agent architectures.
   - [crewAIInc/crewAI](https://github.com/crewAIInc/crewAI) (~25k stars | highly active): Production multi-agent role-playing framework.
   - [OpenBMB/ChatDev](https://github.com/OpenBMB/ChatDev) (~26k stars | active): Virtual multi-agent software organization simulator.

4. **Modular Generative Media & Real-Time Pipelines**
   - [comfyanonymous/ComfyUI](https://github.com/comfyanonymous/ComfyUI) (~65k stars | highly active): Node-based visual graph runtime for diffusion pipelines; now the industry standard.
   - [cumulo-autumn/StreamDiffusion](https://github.com/cumulo-autumn/StreamDiffusion) (~10.8k stars | active): Streamlined diffusion pipeline achieving real-time 30–100+ fps frame generation on consumer GPUs.

---

### What Matters for THIS User

1. **TouchDesigner / Creative Coding / Real-Time Visuals**
   - [8beeeaaat/touchdesigner-mcp](https://github.com/8beeeaaat/touchdesigner-mcp) (~300+ stars | active): Model Context Protocol bridge linking Claude/agents directly into a live TouchDesigner session via a WebServer DAT. Agents can inspect operator parameters, query network hierarchies, write GLSL/Python scripts, and grab frame previews.
   - **Real-Time Synthesis:** Coupling [cumulo-autumn/StreamDiffusion](https://github.com/cumulo-autumn/StreamDiffusion) via Spout/NDI into TouchDesigner TOPs allows zero-latency interactive neural texturing and caustic transformations.

2. **AI Agent Tooling & Multi-Agent Orchestration**
   - Multiplexers like [ClickHouse/multiagent-terminal](https://github.com/ClickHouse/multiagent-terminal) and [nmelo/initech](https://github.com/nmelo/initech) show that terminal-native agent fleets require dedicated worktree sandboxes and byte-level status monitoring.
   - Adoption of [modelcontextprotocol/servers](https://github.com/modelcontextprotocol/servers) has made standard tool integration universal across Claude Code, Codex, and Gemini.

3. **Local AI on an RTX 2070 SUPER (8GB VRAM / 64GB RAM)**
   - The 8GB VRAM ceiling makes 70B models non-viable on GPU, but the 64GB system RAM allows hybrid CPU/GPU offloading via `llama.cpp`.
   - **Sweet Spot Models:** Qwen 2.5 Coder 7B (Q4/Q5 fits 100% in VRAM with full 32k context) or Qwen 2.5 Coder 14B Q4_K_M (partial offload).
   - [hexgrad/kokoro](https://github.com/hexgrad/kokoro) (~10k stars | active): Outstanding 82M parameter text-to-speech model requiring <400MB VRAM while rendering natural voices faster than real-time.
   - [SYSTRAN/faster-whisper](https://github.com/SYSTRAN/faster-whisper) (~14k stars | active): CTranslate2 Whisper implementation running `medium` or `large-v3` on CUDA in under 1.5GB VRAM.

4. **Game Dev (Godot 4.x / GDScript)**
   - [hi-godot/godot-ai](https://github.com/hi-godot/godot-ai) (~3.2k stars | active): MCP server and editor plugin connecting Claude Code, Codex, or Cursor directly to the live Godot engine for scene tree inspections and GDScript generation.
   - [minosvasilias/godot-copilot](https://github.com/minosvasilias/godot-copilot) (~291 stars | active): In-editor code generation and context assistance.

---

### Surprising and Underrated Trends
1. **The Efficiency Inversion (Kokoro-82M):** The biggest breakthrough in audio/speech was not scaling up to 10B parameters, but demonstrating that an 82M parameter model running locally in milliseconds can outperform massive commercial TTS APIs.
2. **Git Worktrees as the Ultimate Agent Sandbox:** While frameworks attempted complicated filesystem sandboxes and Docker containers, standard `git worktree` commands emerged as the cleanest, zero-overhead way to run parallel coding agents without collision.
3. **MCP Replacing Terminal Scraping:** The fragile era of scraping terminal panes and injecting keystrokes via `tmux send-keys` is being rapidly superseded by structured, bidirectional JSON-RPC via Model Context Protocol servers.

---

### Sources
* [ClickHouse/multiagent-terminal](https://github.com/ClickHouse/multiagent-terminal)
* [nmelo/initech](https://github.com/nmelo/initech)
* [herdrdev/herdr](https://github.com/herdrdev/herdr)
* [pereljon/claude-mux](https://github.com/pereljon/claude-mux)
* [Azzamubaidillah/ai-council](https://github.com/Azzamubaidillah/ai-council)
* [8beeeaaat/touchdesigner-mcp](https://github.com/8beeeaaat/touchdesigner-mcp)
* [cumulo-autumn/StreamDiffusion](https://github.com/cumulo-autumn/StreamDiffusion)
* [hexgrad/kokoro](https://github.com/hexgrad/kokoro)
* [hi-godot/godot-ai](https://github.com/hi-godot/godot-ai)
* [paul-gauthier/aider](https://github.com/paul-gauthier/aider)
* [All-Hands-AI/OpenHands](https://github.com/All-Hands-AI/OpenHands)
* [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp)
* [ollama/ollama](https://github.com/ollama/ollama)
