# jam: next up (agreed with the user, 2026-11-29)

## 0. First: commit what is uncommitted
Usage-check cache, anchored footer (input band under the equalizers, Enter queues while working), keyboard held
for the whole session (no raw-mode gaps), debate step-in by typing. Run `node test/*.test.cjs` (each file), then
let the user try `jam` for a moment; commit + push when it behaves.

## 1. Self-organising work ("let's work on jam!")
The user's rule: **the AIs decide everything themselves**, like in their native CLIs: whether to talk or start,
who does what, turns or parallel, when to call the other in, when to stop and ask. No modes, no plan approval.
jam only gives them abilities and safety:
- **Address each other:** a reply ending with `@codex <what>` hands the next turn to Codex with full context.
- **Keep going:** a reply ending with `[continue]` gets another turn without the user. Both = parallel.
- **Shared board:** one small file per jam (tasks, owner, files taken, status, done notes). The AIs maintain it;
  jam puts it into every prompt, so each always knows what the other is doing. Same file = coordinate via the
  board or use a git worktree.
- **Safety, not rules:** cap of ~12 autonomous turns per user message, then a short report; esc stops all; the
  user can type anytime (Enter queues, they see it at their next step); status line shows who is on what.
- This replaces the "do not edit in @all rounds" request in the prompt framing.

## 2. Smaller items
- `@all` in sequence (lead first, others see its answer) or let the board solve it; seen in a TD session:
  Codex answered "bridge not reachable" before Claude had launched TD.
- Prompt line: "report only what you verified; say what you launched or changed".
- `/td on|off` (the tdmcp tool list is ~70k tokens of context per call).
- jam-enforced TD lock (non-owner gets read-only TD tools).
- Gemini/agy reliability; DeepSeek later.
- "Autoscroll": user mentioned it; unclear whether it means "stay at the bottom" (done by the footer) or
  "do not jump down while I scroll up to read". Ask the user.
