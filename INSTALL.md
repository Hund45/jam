# Installing jam

jam runs one shared terminal conversation with several AI command-line tools (Claude Code, Codex, Gemini via agy),
plus optional audio-reactive visuals in Windows Terminal.

**Platform:** Windows 10/11 only (audio capture uses WASAPI; the visuals use Windows Terminal's pixel shaders).

## For people

1. **Install the basics**
   - [Node.js](https://nodejs.org) 18 or newer
   - Git
   - Windows Terminal (preinstalled on Windows 11; otherwise Microsoft Store or `winget install Microsoft.WindowsTerminal`)
2. **Install at least one AI CLI and log in once** (each uses your own account and subscription):
   - Claude Code: `npm i -g @anthropic-ai/claude-code`, then run `claude` and log in
   - Codex: `npm i -g @openai/codex`, then run `codex` and log in
   - Gemini (experimental): install `agy` and log in
3. **Get jam**
   ```
   git clone https://github.com/Hund45/jam.git
   cd jam
   npm link
   ```
   `npm link` gives you the `jam` command. There are no npm dependencies.
4. **Check**: `jam --doctor` lists what it found and tells you how to fix anything missing.
5. **Visuals (optional)**: `jam --setup-glow`, then open a new Windows Terminal tab with the **jam** profile and type
   `/vibe on` while music plays. `/vibe ring`, `/vibe bloom` and others pick a look; `/vibe off` stops.
   Want the glow in every tab, not just the jam one? `jam --setup-glow --all-tabs` (each new tab then compiles the
   shader, which costs a moment and a little GPU).
   The jam tab starts in `%USERPROFILE%\jam-projects` (created for you), because the AIs get full access to the
   folder they start in. To use another folder: `jam --setup-glow --start-dir <folder>`.
6. **Talk**: run `jam`, pick who's in (space, then enter), and type. A plain message goes to the lead AI only;
   `@all`, `/deep` and `/debate` ask everyone, which uses each AI's quota. `/tokens` shows what you've used.

**Update:** `git pull` in the jam folder. That's all: `npm link` points at the folder.

**Remove:** `jam --remove-glow` takes the jam profile and shader back out of Windows Terminal (other settings stay),
then `npm unlink -g jam` and delete the jam folder. Your `jam-projects` folder and saved jams (`%USERPROFILE%\.jam`)
are left for you to keep or delete.

### If something is off
- **An AI CLI isn't found:** jam looks in the usual install folders and on PATH. If yours lives elsewhere, set
  `JAM_CLAUDE_BIN`, `JAM_CODEX_BIN` or `JAM_GEMINI_BIN` to the full path of its `.exe`.
- **No audio reaction:** jam captures what your speakers play by default. To pick another input:
  `/vibe device <part of its name>`. `node lib/audio.cjs --list` shows the inputs.
- **No visuals:** make sure you're in a tab with the **jam** profile, not a plain PowerShell tab. The first tab after
  changing looks may take a second to compile the shader.

### Know before you use it
The AIs run with **full access**, like their own CLIs in "no approval" mode: they can read, write and run commands in
the folder you start jam in. The only safety net is a guard that blocks wiping drives, system folders or your whole
user folder (Claude only). Start jam in a project folder: if you start it in your home folder, it moves to
`jam-projects` instead (`--cwd` overrides).

- **Audio:** `/vibe` reads frequency levels of what your speakers play, live and in memory, only to drive the visuals.
  Nothing is recorded, saved or sent anywhere. (The capture helper is compiled once into `%TEMP%`.)
- **Flashing:** some looks (`glitch`, the kick flashes in others) flicker with the beat. If flashing light bothers
  you, stick to calm looks like `bloom` or `eq`, or leave `/vibe` off.

## For AI agents installing jam for a user

Follow these steps exactly and report the output of the last one to the user.

1. Confirm the platform is Windows (`$env:OS` is `Windows_NT`). If not, stop and tell the user that jam needs Windows.
2. Confirm `node --version` is 18 or newer and that `git` works. If not, ask the user to install them. Do not install
   system software without their OK.
3. Clone and link (pick a folder the user agrees to, e.g. their projects folder):
   ```
   git clone https://github.com/Hund45/jam.git
   cd jam
   npm link
   ```
4. Run `jam --doctor`. Exit code 0 means ready.
   - For each ✗ line, show the fix it prints to the user.
   - **Logging in to an AI CLI is interactive.** The user must do it themselves in their own terminal (`claude`,
     `codex`). Never ask for or handle their credentials.
5. **Ask the user about the visuals. Always ask; don't decide for them.** Ask this once, word for word:
   > "Do you want the audio-reactive visuals in Windows Terminal? **(a)** only in a dedicated jam tab
   > (recommended), **(b)** in every tab (each new tab opens a moment slower), **(c)** no."

   For (a) or (b), also ask which folder jam should start in: "The AIs get full access to that folder. Default is
   `%USERPROFILE%\jam-projects`. Keep it?" Then run:

   | Answer | Command |
   |---|---|
   | (a) | `jam --setup-glow` |
   | (b) | `jam --setup-glow --all-tabs` |
   | (c) | nothing |

   Add `--start-dir "<folder>"` if they picked another folder. Setup adds a "jam" profile to Windows Terminal's
   `settings.json` and doesn't change other profiles, except that (b) adds the shader to the defaults. Afterwards,
   tell the user to open a new tab with the **jam** profile, play music and type `/vibe on`.
6. Run the tests to confirm the checkout works: `node test/drums.test.cjs` should print `drums ok`.
7. Tell the user: run `jam` in a project folder (from the home folder it uses `jam-projects`); update with `git pull`
   in the jam folder; undo the Terminal changes with `jam --remove-glow`.

Don't edit the user's AI CLI configs, and don't push anything to GitHub on their behalf.
