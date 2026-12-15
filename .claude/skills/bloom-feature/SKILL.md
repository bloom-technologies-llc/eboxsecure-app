---
name: bloom-feature
description: Build a change in small committed steps, prove it by driving the app, get a fresh independent verifier each round, fix what must be fixed, and open the PR when a round is clean. Use for /bloom-feature <description>.
disable-model-invocation: true
---

# Build it, prove it, get it checked, ship it

Read `bloom/PRODUCT.md` first: it names the product, its surfaces and actors, the base branch, and what is out of reach of the test environment.

## Build

1. **Goal first.** Restate what was asked and the smallest change that meets it. Read `CLAUDE.md`. Name the data shape before writing logic.
2. **Small units.** One change at a time, each checked (lint, types, run it) and committed.
3. **Verify it yourself.** When it is built, commit everything and follow `/bloom-verify`: `up --fresh`, drive the surface you touched, read back the database, try to break it, write `bloom/evidence/<sha>/report.md` for HEAD, `down`. The Stop hook will not let you finish without that report. If a check fails, fix it in a new commit and verify again; a new commit is a new sha and needs its own evidence. Never edit a report to hide a FAIL.
4. **Exempt?** If the change is docs and copy only, `bloom/` or `.claude/` only, or a refactor with no behavior change, skip the verifier and go straight to **Ship**. Payments, auth, migrations and anything that reads another person's data are never exempt.

## Verify, triage, fix (at most 3 rounds)

5. **Spawn a new verifier.** Make sure `./bloom/control down` has run; the verifier uses this worktree. Start a **new** `bloom-verifier` subagent (Agent tool, `subagent_type: bloom-verifier`) every round and wait for it. Never resume or message a verifier from an earlier round. The brief is exactly this, with nothing added: no summary of what changed, no claim that it works, no list of earlier findings.

   ```
   Repo: <owner/name>, worktree <absolute path of this worktree>
   Branch: <branch name>
   Base: <base branch from bloom/PRODUCT.md>
   HEAD: <full sha of HEAD>
   Follow your instructions and write bloom/evidence/<sha>/independent.md for HEAD.
   ```

6. **Read both reports.** `bloom/evidence/<sha>/independent.md` and your own `report.md` for the same sha. If `independent.md` is missing or is for another sha, the round did not happen; spawn a new verifier once more, and if it fails again, stop and hand back (step 10).
7. **List every finding.** Each Behavior FAIL, each code-review finding, and each finding in your own report, with its source and severity.
8. **Triage each one.**
   - **Must fix, no discretion:** any FAIL in Behavior; any code-review finding marked *reproduced*; any finding of severity High; anything touching auth, other users' data, migrations or schema, data loss, or writes that are not idempotent on retry. These skip triage.
   - **Everything else** goes to the `bloom-triage` agent (Agent tool, `subagent_type: bloom-triage`), one finding per call, with the finding as written and its evidence links. Fix the ones it marks FIX. A NOT WORTH IT or ENVIRONMENT verdict defers the finding. Do not override a verdict.
   - **Record deferrals** in `bloom/evidence/<HEAD sha>/deferred.md`, one line each: the finding, its source (`independent.md` round N or `report.md`), its severity, and the reason (the triage verdict and REASON). When HEAD moves, copy every deferral that still applies forward to the new sha and add to it.
9. **Decide.**
   - **Zero must-fix findings** in this round on HEAD: go to **Ship**.
   - Otherwise fix them, smallest diff, one commit each. Re-run step 3 for the new HEAD, then start the next round at step 5.
   - **Stop early** if a must-fix finding comes back after you tried to fix it, or if a round has more must-fix findings than the round before.
   - **Stop** after the third round if it still has must-fix findings.
10. **On a stop, do not open a PR.** Hand back with: each open finding (source, severity, evidence link), what you tried for each and in which commit, the rounds run, and the paths to every `report.md`, `independent.md` and `deferred.md`.

## Ship

11. **Follow `/bloom-pr`** (invoke the skill). Its gate checks the evidence for HEAD; its PR body carries the independent pass and the deferred findings. Hand back the PR link with the final report's PASS, FAIL and NOT CHECKED and the number of verifier rounds.
