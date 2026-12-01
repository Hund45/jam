# jam

**One terminal, one conversation, several AIs.** jam puts the AI command-line tools you already use (Claude Code,
Codex, Gemini) into a single shared chat. They read each other's answers, you talk to one, some or all of them, and
each keeps its own full powers: tools, MCP servers, instructions and memory. On real work they split the tasks on a
shared board, see each other's progress live, flag problems in each other's work mid-task and pick up where another
AI finished (see [Working together](#working-together)).

Optional extra: **audio-reactive visuals** behind the chat in Windows Terminal (`/vibe`).

> **New here?** Follow [INSTALL.md](INSTALL.md). It also has steps for an AI agent that installs jam for you.
> Check any machine with `jam --doctor`.

## Quick start

```
jam                  pick who's in (space toggles, enter starts; r resumes the last jam)
jam +claude +codex   skip the picker
jam --resume [id]    continue the last jam (or: jam r)
jam sessions         list recent jams
jam --cwd <dir>      folder the AIs work in (default: the current folder; jam-projects instead of your home folder)
jam --doctor         check this machine and how to fix gaps
jam --setup-glow     add the jam profile to Windows Terminal (--remove-glow takes it out again)
jam --plain          no colours or animation
```

## Talking

| You type | What happens |
|---|---|
| a plain message | everyone in the jam answers |
| `@codex …` | only Codex answers |
| `@all …` | everyone answers (asked not to edit files at the same time) |
| `/deep <question>` | blind round: each AI answers alone, then all answers are revealed and discussed once |
| `/debate <topic>` | two AIs debate, each taking the position it finds convincing; a neutral third AI recaps |
| `/in` `/out` `/only` `/lead` `/who` | change who's in the jam and who leads |
| `/decide <text>` · `/propose` · `/brief` | record decisions; the lead proposes, you accept |
| `/tokens` | token use per AI |
| `/color <user\|claude\|codex\|gemini> <#rrggbb>` | your colours (saved) |
| `esc` | stops the working AIs |
| `/quit` | leave (the jam is saved; resume it later) |

**Quota:** every AI that answers uses its own quota, so a plain message costs one answer per AI in the jam. To save
quota, write `@codex …` for a single AI, or narrow the jam with `/only codex`. `/tokens` shows what you've used.

**While the AIs work:** the input box stays at the bottom. Press Enter to queue a message, and use ↑/↓ for history.
Multi-line paste works. Every answer shows the model and its token count.

## Working together

Each jam has a session folder (`~/.jam/sessions/<id>/`) with three shared files:

- **`board.md`: who does what.** After a short `go`, the lead writes the split first, one line per task
  (`- codex: <task> | files: … | doing`), and the others start once it is there. jam warns when an AI edits a file
  the board gives to someone else.
- **`live.md`: what is happening right now.** One line per step of every AI: start, status lines, files it starts
  writing, and its `done:` line. On long tasks the AIs read it between steps and build on what the others finished.
- **`brief.md`: what you decided** (`/decide`, `/propose`). Only you put things here.

**Chains:** a board task that starts with `AFTER <ai>` waits for that AI. jam holds it back and starts it once the
other AI is done (or its board line says `| done`), so nobody spends a turn just waiting.

**Issues:** an AI that finds a real problem in another AI's finished work adds `HH:MM:SS codex issue → claude: …` to
`live.md`. Claude gets it after its next tool call, mid-task, through a Claude Code hook; Codex and Gemini get it
at the top of their next prompt.

**Once-only actions** (commit, push, pull request, deploy, sending something) belong to the lead, even when your
message goes to everyone. Change the lead with `/lead`.

**Long jams:** Codex and Gemini start a fresh session after a turn with more than 60k new (uncached) input tokens,
because resumed sessions get more expensive every turn. Before that, the lead puts what the jam agreed onto the
board as `- agreed: …` lines, so the fresh session keeps it.

## Visuals: `/vibe`

Inside a Windows Terminal tab with the **jam** profile (`jam --setup-glow` adds it; `jam --setup-glow --all-tabs`
puts the shader in every tab, so `jam` glows wherever you start it, at the cost of a slower first tab open):

```
/vibe on                 start (reacts to whatever your speakers play)
/vibe <look>             switch look; /vibe next cycles
/vibe device <name>      listen to a specific audio input (remembered; /vibe device speakers resets)
/vibe off                stop
```

| Kind | Looks |
|---|---|
| Visualizers | `eq` (LED meter) · `neon` (sound wave) · `ring` (circular) |
| Scenes | `bloom` · `ripple` · `matrix` · `warp` · `grid` · `cubes` |
| Text effects | `wave` · `bounce` · `jelly` · `glitch` · `acid` · `shrooms` · `dmt` · `ayahuasca` · `mescaline` |

The audio is split into kick, snare, hi-hat and bass line, so different parts of a look react to different parts
of the music. Your prompt box always stays clean and readable.

**Audio privacy:** jam reads frequency levels of what your speakers play, live and in memory, only for the visuals.
Nothing is recorded, saved or sent anywhere.

**Flashing:** some looks (`glitch`, the kick flashes in others) flicker with the beat. If flashing light bothers you,
use calm looks like `bloom` or `eq`, or leave `/vibe` off.

## Safety

The AIs run with **full access**, like their own CLIs in "no approval" mode, because a background turn can't stop
to ask you. They can read, write and run commands in the jam's folder. Start jam in a project folder; started in
your home folder, jam moves to `~/jam-projects` instead (`--cwd` overrides).

One safety net: a guard (`lib/guard.cjs`) blocks commands that would wipe drives, system folders or your whole user
folder. It hooks into Claude; Codex and Gemini get the same rule in their prompt only.

## Supported AIs

| AI | CLI | Notes |
|---|---|---|
| Claude | Claude Code (`claude`) | fully supported |
| Codex | Codex CLI (`codex`) | fully supported |
| Gemini | `agy` | experimental: may ignore jam's framing now and then |

jam finds each CLI by checking, in order:
1. the `JAM_CLAUDE_BIN`, `JAM_CODEX_BIN` and `JAM_GEMINI_BIN` environment variables;
2. the usual install folders;
3. any `.exe` of that name on your PATH.

An AI whose CLI isn't installed shows as "not installed" in the picker. You only need one of them.

## How it works

- **Headless turns** (`lib/adapters.cjs`): every answer is one non-interactive run of the real CLI, with streamed
  JSON for live activity (`claude -p --output-format stream-json`, `codex exec --json`, `agy --print`). Each AI
  keeps one resumable session and is sent only what's new since its last turn.
- **Sessions** (`lib/store.cjs`): `~/.jam/sessions/<id>/` holds the event log, the brief and accepted decisions, so
  any jam can be resumed.
- **Terminal UI** (`lib/ui.cjs`): the picker, the anchored input box, an equalizer per working AI, and readable
  answer rendering.
- **Audio** (`lib/audio.cjs`, `lib/audio/capture.ps1`): WASAPI capture (no installs) produces 64 frequency bands
  plus drum and bass detection. jam encodes these as one invisible colour row in the terminal.
- **Visuals** (`shader/jam-glow.hlsl`): a Windows Terminal pixel shader reads that row and draws the chosen look.
- **Usage limits:** when a CLI reports that it's out of usage, jam says so and skips it.
  (`~/memory/usage.cjs` is an optional tracker that jam checks when it exists.)

## Tests

```
for %f in (test\*.test.cjs) do node %f     # in cmd; each test prints "ok"
```

## Requirements

Windows 10/11, Node 18+, and at least one of the CLIs above, logged in. The visuals need Windows Terminal.

## License

MIT, see [LICENSE](LICENSE). Provided as is, without warranty.
