# The agent lane's recipe for grimoire

What the agent lane (`docs/feedback-flow.md`) needs to know about this
repository. The lane reads these files from `master`, before any agent runs
and outside the tree the agent works in, so a fix cannot change the prompt,
the checks or the path lists it is judged by.

| File | Used for |
|---|---|
| `triage.md` | the triage agent's prompt |
| `fix.md`, `fix-again.md` | the fixer's prompt (round 1, and what round 2 adds) |
| `review.md` | the reviewer's prompt |
| `recipe.json` | everything the lane runs or checks itself |

`recipe.json`:

- `prep.fix`, `prep.gate`: commands that make a fresh checkout runnable,
  before the fixer starts and before the gate's checks.
- `checks`: the gate. Every command runs; all must pass.
- `forbidden`: path patterns an agent fix may never touch. A fix that does
  is not reviewed and not landed. They are the paths that steer the lane or
  the agents themselves.
- `protected`: path patterns that never land without the owner (the schema
  and migrations, sign-in, the deploy, dependencies). An approved fix that
  touches one is pushed as a branch and waits.

`{{N}}` in a prompt is the issue number and `{{ROUND}}` the round.
