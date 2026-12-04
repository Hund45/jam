# jam: next up

This is a short list of open ideas, not a promise that every item will be built.
The core multi-AI workflow is in place: shared boards and live notes, task handoffs,
file-change checks, issue delivery, commit reviews, and model-based lead selection.

## Open ideas

- Clarify "autoscroll": the input stays anchored at the bottom, but it is unclear
  whether the original request also meant not jumping down while the user scrolls up.
- Consider `/td on|off` to avoid loading the full TDMCP tool list when it is not
  needed, and a jam-enforced lock for TD tools.
- Investigate concrete Gemini/agy reliability failures before making changes.
- Add onboarding for projects that do not have notes yet. The per-project test command and the pre-push hook
  exist (lib/testgate.cjs); still open: a board task is not marked done until its project tests pass.

## Safety boundary

The command guard is best-effort, not a sandbox. It is enforced for Claude;
other AIs receive the safety rule in their prompts, but jam does not technically
block their commands.
