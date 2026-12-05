# jam

**One terminal, one conversation, several AIs.** jam puts the AI command-line tools you already use (Claude Code,
Codex, Gemini, GitHub Copilot, OpenCode) into a single shared chat. They read each other's answers, you talk to one, some or all of them, and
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
jam --resume [id]    continue the last jam of the project you are in (or: jam r)
jam sessions         recent jams, grouped by project
jam --cwd <dir>      folder the AIs work in (default: the current folder; jam-projects instead of your home folder)
jam --doctor         check this machine and how to fix gaps
jam --setup-glow     add the jam profile to Windows Terminal (--remove-glow takes it out again)
jam --plain          no colours or animation
```

## Talking

| You type | What happens |
|---|---|
| a plain message | everyone in the jam answers, except Copilot unless it is named, has an open board task, leads, or it is a `go` (each Copilot turn costs a premium request; `JAM_NAMED_ONLY=off` or a comma list changes this) |
| `@codex …` | only Codex answers |
| `@all …` | everyone answers (asked not to edit files at the same time) |
| `/deep <question>` | blind round: each AI answers alone, then all answers are revealed and discussed once |
| `/debate <topic>` | two AIs debate, each taking the position it finds convincing; a neutral third AI recaps |
| `/in` `/out` `/only` `/lead` `/who` | change who's in the jam and who leads (jam picks the strongest model by default) |
| `/decide <text>` · `/propose` · `/brief` | record decisions; the lead proposes, you accept |
| `/tokens` | token use per AI |
| `/log` | live feed of every command, tool call, result and token count in a pane on the right (`/log` again closes it; Windows Terminal) |
| `/color <user\|claude\|codex\|gemini> <#rrggbb>` | your colours (saved) |
| `esc` | stops the working AIs |
| `/quit` | leave (the jam is saved; resume it later) |

**Quota:** every AI that answers uses its own quota, so a plain message costs one answer per AI in the jam. To save
quota, write `@codex …` for a single AI, or narrow the jam with `/only codex`. `/tokens` shows what you've used.

**While the AIs work:** the input box stays at the bottom. Press Enter to queue a message, and use ↑/↓ for history.
Multi-line paste works. Every answer shows the model and its token count.

## Working together

Each jam has a session folder (`~/.jam/sessions/<id>/`) with three shared files:

- **`board.md`: who does what.** No magic words: the lead reads your message in context and decides whether you
  want work started ("how did it go" is a question, "sounds good, push and go" starts work). To start, it writes the
  split onto the board, one line per task (`- codex: <task> | files: … | todo`), and jam starts each seat as soon
  as its line appears. A bare `go` (or `go <a few words>`, `do it`, `ship it`) starts at once without waiting for the
  lead. Lines can wait on each other (`AFTER codex`, `AFTER #id`), share one resource (`| lock: editor`), or go to a
  pool any free seat of the right level takes (`- any(strong): …`), so several seats, even of the same model
  (`/in claude2`), work in parallel. After each round jam prints one status line from the board: what runs, what
  waits, what is on hold. jam warns when an AI edits a file the board gives to someone else.
- **`live.md`: what is happening right now.** One line per step of every AI: start, status lines, files it starts
  writing, and its `done:` line. On long tasks the AIs read it between steps and build on what the others finished.
- **`brief.md`: what you decided** (`/decide`, `/propose`). Only you put things here.
- **Handoff beyond the session.** If you keep a shared notes file for your AIs (`~/memory/NOW.md` with a
  `## Handoff log` section, or the file in `JAM_HANDOFF_FILE`; `off` disables it), the lead is asked to add a line
  there when it commits or pushes, and on exit jam adds one itself from the board's finished tasks if nobody did.
  The line names the jam's project.

### Safe parallel editing

A file belongs to one AI at a time: the one whose open board task lists it (`| files: lib/a.cjs`), or else the first
AI that edits it during a turn, until that turn ends. Claude is stopped before editing a file someone else holds and
told who has it (a pre-edit hook, `lib/claimhook.cjs`). For AIs without such a hook jam warns as soon as they edit a
held file. At every turn end jam also checks the files the AIs edited: one that changed afterwards without a tracked
edit (a shell command, a build step, an AI without a hook, you) is reported to the AI that edited it, so nobody keeps
building on a version that is gone. `JAM_CLAIMS=off` turns the blocking off.

### Who speaks, and what it changed

- **Pass.** An AI with nothing new to add (no correction, risk, disagreement or fact) replies `pass`. jam shows one
  dim line for it and does not store it, so later prompts don't carry agreement.
- **Auto-review.** When the lead's turn ends with new commits in the jam's project, the next AI in turn (never the
  author, only one with usage left) reviews exactly that diff and writes problems as issue lines in the live notes. One
  review per batch, not per commit; another model family than the author's is preferred, and Copilot reviews only
  when no other AI is left. A review that fails or finds no reviewer is recorded as "did not run", never as clean; a
  reviewer that runs out of usage hands the batch to the next AI. `JAM_AUTOREVIEW=off` turns it off.
- **Tests first, then the review.** Before the review, jam runs the project's own tests (`npm test` when package.json
  has a real test script). A failure becomes an issue line for the author, so the push guard holds the push until
  it is answered. The reviewer gets the result and must check at least one change by running it, reported on a
  `checked:` line; a review without one is shown as read-only. `JAM_AUTOTEST=off` skips the test run.
- **Track record.** `/record` shows, per model and across all your jams, how many of its issues turned out real
  (answered "fixed →") or not ("rejected →"). A model with at least 4 answered issues and under 40% real is skipped
  as reviewer while another AI can review.
- **Done when.** A board task can say when it counts as done (`| done when: npm test passes and /hooks shows on |`). jam's
  automatic review hands that to the reviewer, which checks it first and ends with `done when: met` or `not met (...)`,
  then looks for other problems: two questions, not one (from mattpocock/skills' to-tickets and code-review).
- **Test gate per project.** jam runs the project's tests after each commit, before the review: the command in the
  project's `.jam.json` (`{"test": "..."}`), else a real `npm test`. `"slow": true` (an Unreal build) runs only before a
  push; `{"test": "none"}` means nothing to test. A project without either: the lead proposes a command once and saves
  it on the user's ok. A git pre-push hook makes every AI's push (and yours) wait for passing tests and, inside a jam,
  for the pushing AI's open issues. jam adds it by itself in a project with a remote and a fast test command (never over
  an existing hook); slow ones need `/hooks on`. `/hooks off` removes it and saves `"hooks": false` in `.jam.json`, so
  it stays off. `/hooks` shows the state, `/hooks test` dry-runs it. If jam is moved or removed, the hook lets pushes through.
- **Open issues.** The working bar shows an AI's unanswered issues, and Claude's `git push` is refused while issues raised
  for it are unanswered (`JAM_PUSHGUARD=off` turns that off).
- **Stalled turns.** An AI that sends nothing at all for 4 minutes (`JAM_STALL_MIN`) has its turn stopped, with a
  note saying so; for OpenCode jam also stops its background server, the usual cause. A review dropped by esc or a stall
  is recorded as "did not run".
- **Score.** The AI an issue was raised for answers it with `fixed → <who>: …` or `rejected → <who>: …`; `/tokens`
  shows each AI's issues raised, fixed, rejected and unanswered. Agreement is not counted (see `MISSION.md`).

### Projects

A jam belongs to the project the AIs work in: the git repo of the folder you start it in. Started somewhere that is
not a repo (like `jam-projects`), it takes the first repo an AI edits or commits in, and keeps it.

- `jam sessions` lists jams by project, newest activity first. `jam r` inside a project resumes that project's last
  jam; outside any project it resumes the last jam overall. Jams from before projects still list and resume; their
  project comes from their start folder or their activity log.
- **Projects by name.** If your notes folder (the one with `NOW.md`) also has a `PROJECT_STATE.md`, jam knows the
  projects in it (`## name …` sections, `- **name**` entries in `NOW.md`) and the projects of earlier jams. Name one
  in a message ("let's work more on demo-game") and the AIs get one line with that turn: its folder, its notes
  sections, its last jam. A folder that moved is found again by its name in your projects folders (the folders that
  hold the projects of your jams, plus any in `JAM_PROJECTS`).
- **Project notes on exit.** After a jam with finished board tasks, jam writes one short paragraph into that
  project's newest `PROJECT_STATE.md` section (done, and what's next from the open tasks), between
  `<!-- jam:auto -->` markers, so the next jam replaces it instead of piling up. A project without a section gets
  one at the end; other sections are never touched. No `PROJECT_STATE.md`, or `JAM_HANDOFF_FILE=off`: nothing.

Planned, not built: onboarding (a short project map for a repo that has no notes yet) and a test gate (a board task
only counts as done after the project's tests passed).

**Chains:** a board task that starts with `AFTER <ai>` waits for that AI. jam holds it back and starts it once the
other AI has finished, meaning its answer has a `done:` line or its board line says `| done`, so nobody spends a turn
just waiting. A turn that was stopped, failed or broke off keeps the waiting AI held.

**Issues:** an AI that finds a real problem in another AI's finished work adds `HH:MM:SS codex issue → claude: …` to
`live.md`. Claude gets it after its next tool call, mid-task, through a Claude Code hook; Codex and Gemini get it
at the top of their next prompt.

**Once-only actions** (commit, push, tag, pull request, release, deploy, sending a message or email) belong to the lead, even when your
message goes to everyone. Change the lead with `/lead`.

**Who leads:** every prompt lists which model each AI runs and how capable it is (e.g. `codex = GPT-6 Luna, effort
medium (light: …)`), so the AIs know who they are talking to. The lead hands out work by level: complex, multi-file
work to strong models; reviews, tests and small edits to light ones. jam makes the strongest model that still has
usage the lead. If you pick a weaker one with `/lead`, jam allows it but says once who would be stronger, and the
other AIs may say so too. Once the lead runs out of usage, jam picks again.

**Model ratings** (light, medium, strong, with a note and sources) come in two layers:

- `lib/models-library.json` ships with jam and covers the common models;
- `~/.jam/models.json` on your machine wins over it and gets every new rating.

A model with no rating, a rating older than 60 days, or a rating it made of itself is rated again: the strongest
*other* model with usage left looks it up on the web, so no model rates itself. Unrated models never count as weak.
You never have to edit the files, but you can.

**Long jams:** Codex and Gemini start a fresh session after more than 60k new (uncached) input tokens (Codex: counted over its session),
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
| Scenes | `bloom` · `bloomlab 1-5` (orb looks on bloom: glass orbs, pearl, hit flare, colours by part, all three) · `ripple` · `matrix` · `warp` · `grid` · `cubes` · `alien` ("Alien skin" by mrange, CC0) · `plasma` ("Plasma Globe" by nimitz, CC BY-NC-SA 3.0, in `shader/looks/`) · `plasmalab 1-3` (colour experiments on it: gas colours, per-tentacle tint, heat) · `alienlab 1-5` (material experiments on alien: wet gloss, light through the skin, both, + soft self-shadows, + wet clearcoat reflections) |
| Text effects | `wave` · `bounce` · `jelly` · `glitch` · `acid` · `shrooms` · `dmt` · `ayahuasca` · `mescaline` |

The audio is split into kick, snare, hi-hat and bass line, so different parts of a look react to different parts
of the music. Your prompt box always stays clean and readable.

**Audio privacy:** jam reads frequency levels of what your speakers play, live and in memory, only for the visuals.
Nothing is recorded, saved or sent anywhere.

**Flashing:** some looks (`glitch`, the kick flashes in others) flicker with the beat. If flashing light bothers you,
use calm looks like `bloom` or `eq`, or leave `/vibe` off.

## Phone remote (opt-in)

Follow and steer your jams from your phone over your Wi-Fi or Tailscale: read the chat and board, send, stop,
resume or start a jam. Off unless you run `node remote/install.cjs`; see [remote/README.md](remote/README.md) first
(whoever is signed in can make your AIs do anything they can do on your PC).

## Safety

The AIs run with **full access**, like their own CLIs in "no approval" mode, because a background turn can't stop
to ask you. They can read, write and run commands in the jam's folder. Start jam in a project folder; started in
your home folder, jam moves to `~/jam-projects` instead (`--cwd` overrides).

One safety net: a guard (`lib/guard.cjs`) blocks some commands that would wipe drives, system folders or your whole
user folder. It is **best-effort, not a sandbox**: shell wrappers and other ways of invoking destructive operations
may bypass it. Claude gets it as a hook. Copilot and OpenCode get a deny list their own CLI enforces (deletes, disk
tools, `git push`: `--deny-tool` for Copilot, `permission.bash` for OpenCode; Copilot's list matches command prefixes,
so `git -C <dir> push` gets past it). Codex and Gemini get the rule in their
prompt only. `JAM_GUARD=off` turns the Copilot and OpenCode lists off.

## Supported AIs

| AI | CLI | Notes |
|---|---|---|
| Claude | Claude Code (`claude`) | fully supported |
| Codex | Codex CLI (`codex`) | fully supported |
| Gemini | `agy` | experimental: may ignore jam's framing now and then |
| Copilot | GitHub Copilot CLI (`copilot`) | fully supported |
| OpenCode | OpenCode (`opencode run`), free models such as DeepSeek (`JAM_OPENCODE_MODEL` picks one; default: your OpenCode model, else DeepSeek free) | new; no pre-edit hook yet, so its edits are covered by the lost-change check |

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
npm test
```

The repo stays a template: no personal data. `test/privacy.test.cjs` fails when a tracked or new (not ignored)
file contains a real home-folder path, this machine's user name or git e-mail, or the name of one of your local
projects (folders next to the jam repo, and repos your `NOW.md` / `PROJECT_STATE.md` point to). It reads all of that
from your machine at run time, so the test itself names nothing. In examples use `~`, `%USERPROFILE%`, a made-up user
(`alice`) or a generic project (`demo-repo`). Logs (`*.log`) are ignored.

## Requirements

Windows 10/11, Node 18+, and at least one of the CLIs above, logged in. The visuals need Windows Terminal.

## License

[PolyForm Noncommercial 1.0.0](LICENSE): free for personal use, hobby projects, study, research,
schools and charities.
