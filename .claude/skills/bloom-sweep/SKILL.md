---
name: bloom-sweep
description: Verify the whole product, not one change, and fix what matters in a loop until nothing worth fixing is left. Use for /bloom-sweep [area], before a release or a client hand-over.
disable-model-invocation: true
---

# Sweep the product, fix what matters, stop

A sweep answers "does everything every kind of user can do actually work?" It uses the same tools as `/bloom-verify`; the difference is scope and the loop.

1. **Inventory.** Read `bloom/journeys.md`. It is the list of everything a person can do, grouped by surface and actor, each with an id (`W-07`, `A-12`, ...). If a route or screen exists in the code and is missing from it, add it first.
2. **Fan out.** One agent per area, each in its own worktree with its own `./bloom/control up --fresh` (databases and ports are per worktree, so they do not collide). Mobile runs one at a time per platform (the Metro port and the device are shared). Each agent drives every journey in its area, tries to break it, and writes `bloom/evidence/<sha>/sweep-<area>.md` in the report format from `/bloom-verify`, with a FINDINGS list: what was done, expected, actual, evidence link.
3. **Triage every finding** with the `bloom-triage` agent, one finding per call, before anyone fixes anything. Record the verdict next to the finding. ENVIRONMENT findings become NOT CHECKED lines with the reason; NOT WORTH IT findings are listed, not fixed.
4. **Fix the FIX findings**, smallest diff, one commit each, on a `fix-<id>` branch from the base branch. Verify each fix with `/bloom-verify` on its own commit, then get a `bloom-verifier` independent pass for anything touching auth, payments, data scope or migrations.
5. **Loop.** Re-sweep only the journeys the fixes touched. Stop when a round produces no new FIX verdicts, or after three rounds; a fourth round means the triage bar is too low, not that the product needs it.
6. **Merge** fixes into the base branch only when the sweep for that round is done. If the product has a deployed QA target (`browse --target qa`), re-run the affected journeys once against it so the final evidence is from what the client will use.

Report at the end: journeys checked, PASS / FAIL / NOT CHECKED counts, fixes made (with evidence links), findings triaged as not worth it (one line each), and anything that could not be checked and why.
