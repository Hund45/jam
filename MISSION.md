# jam: mission

**jam lets the AI CLIs you already use work as one team on your projects: you see everything, you decide, they
split the work and say what they really think, and what they learn outlasts the session.**

## Principles

1. **Each AI stays itself.** jam runs the real CLIs with their own tools, instructions and models. It adds a shared
   conversation on top; it never replaces an AI's setup or speaks for it.
2. **You decide.** AIs recommend, disagree and flag risks; a decision exists once you accept it. Actions that happen
   once (commit, push, release, sending) belong to one lead.
3. **Honest over agreeable.** An AI that only agrees replies "pass", which jam shows but does not store. Judgment questions should get a blind round
   (`/deep`: answers are given before anyone sees the others, because reading the others first pulls answers together);
   today you start it yourself, it is not yet automatic (goal 3).
   Disagreement, corrections and "I was wrong" are part of the work, not noise.
4. **Cooperative, not colliding.** Work is split on the board, a file has one editor at a time, and lost changes are
   reported. The lighter models review and test; the strongest one does the multi-file work.
5. **Frictionless.** Few commands, no ceremony, nothing to set up per jam. Every friction the user hits is a bug.
6. **Memory beyond the session.** A jam knows its project; finished work reaches the project's notes and the handoff,
   so the next jam (or another AI alone) picks up where this one ended.
7. **Yours and private.** Runs locally; the repo stays a template with no personal data (`test/privacy.test.cjs`).
   Seats on free models may train on what they read, and every seat reads the whole shared context (board, live notes,
   paths, file contents; `/deep` sends the frozen packet to all): while a free seat is in, keep secrets out of the jam.

## Goals (checkable)

| # | Goal | Status |
|---|------|--------|
| 1 | One conversation, AIs in/out at any time, shared context when joining | done |
| 2 | You see the work live (status lines, live notes, `/log`) | done |
| 3 | Blind rounds and debate for judgment questions | done (`/deep`, debate); not yet the default for judgment questions |
| 4 | Safe parallel editing: one editor per file, lost changes reported | partial: the push guard (no push while issues for the pusher are open) is a Claude hook, so it only holds while Claude leads; claims and the lost-change check for all; blocking before the edit for Claude only (Copilot can block, not wired yet; OpenCode has deny rules, not synced with claims) |
| 5 | Project memory: project per jam, `jam r` per project, notes and handoff updated | done |
| 6 | True numbers: models and token use as reported by each CLI, "unknown" instead of a wrong value | partial: per-turn model labels are configured values for some seats; OpenCode reports no tokens for turns without tools |
| 7 | Low friction: changes to jam apply without a restart; only relevant AIs answer | partial: pass replies are not stored, Copilot answers only when named or tasked, one auto-review per batch of commits; Claude's hooks (guard, claims, issues; the other seats have none wired yet) run from disk and apply on save, everything in the jam process (reviewer choice, bar, pass filter) still needs a restart |
| 8 | Anyone can install it: clean template, optional notes system, `jam --doctor` | partial: works without the notes system; no onboarding yet |

## Not goals

- Replacing the AIs' own CLIs, instructions or memory.
- Visual effects for their own sake: `/vibe` is fun, and it is not the mission.
- A separate git worktree per AI.
- Hosting, accounts or a cloud service.

## How we know we're on track

- Bugs found by one AI in another's work, and fixed: more is better, read against reviews that ran and reviews that did
  not run (`reviewfail` events). Zero findings from reviews that ran is data, not failure; zero reviews is a gap.
- Corrections that changed something: each seat's issues raised, fixed and rejected (`/tokens`, from the live notes). A seat whose issues are never acted on is either redundant or being ignored; both are worth knowing. Agreement is not counted. Volume is not the goal either: many trivial issues, or a lead that rejects everything, show
  up as a low fixed share.
- A jam where every seat only agreed with the lead on every question: a warning sign, not a success.
- Edits lost or overwritten between AIs: zero.
- What the user had to do by hand that jam could have done (restarts, copying, re-explaining): fewer is better.
