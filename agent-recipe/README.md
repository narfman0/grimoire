# The agent worker's recipe for grimoire

What the agent worker (`docs/feedback-flow.md`) needs to know about this
repository. The worker reads these files from `master`, outside the tree the
agents work in, so a fix cannot change the prompts, the checks or the path
lists it is judged by.

| File | Used for |
|---|---|
| `work.md`, `fix-again.md` | the agent that triages and fixes a report (round 1, and what round 2 adds) |
| `review.md` | the reviewer's prompt, per fix |
| `coordinate.md` | the release coordinator's prompt, per batch |
| `recipe.json` | everything the worker runs or checks itself |

`recipe.json`:

- `prep.fix`, `prep.gate`: commands that make a fresh checkout runnable,
  before the fixer starts and before the gate's checks.
- `checks`: the gate. Every command runs; all must pass.
- `forbidden`: path patterns an agent fix may never touch. A fix that does
  is not reviewed and not landed. They are the paths that steer the worker or
  the agents themselves.
- `protected`: path patterns that never land without the owner (the schema
  and migrations, sign-in, the deploy, dependencies). An approved fix that
  touches one is pushed as a branch and waits.

`{{N}}` in a prompt is the report number and `{{ROUND}}` the round.

