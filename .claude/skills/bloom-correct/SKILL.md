---
name: bloom-correct
description: Find mistakes agents keep repeating in this repo and make each one impossible. Use for /bloom-correct, after correcting the same thing twice.
disable-model-invocation: true
---

# Make the mistake impossible

Assume every contributor is an agent that sees only the files it opened, copies the nearest example, and takes the shortest path that compiles. Change the repo so a change that looks right from one file is right for the whole repo.

1. **Find the classes.** Read recent commits, reverts, review comments, `deferred.md` files under `bloom/evidence/`, and comments explaining workarounds. Group mistakes; a class counts once it has happened twice.
2. **Fix each at the highest level that works:**
   1. Eliminate it with architecture: one owner per piece of state, one supported way per task, delete the old way an agent would copy.
   2. Make the bad state unrepresentable with types.
   3. A lint or CI check whose error names the file, type or function to use instead.
   4. A test that fails when the behavior breaks, not when internals change.
   5. Docs or `CLAUDE.md` last, only for judgment calls. Nothing fails when an agent skips them.
3. **Prove it.** Show each new check fails on a real past mistake, and run the same command locally and in CI.
4. **Record it.** Add a row to the rule table in `CLAUDE.md` pairing the rule with what enforces it. Drop a rule once its mistake cannot happen.

Reply with each class, its evidence, the level you chose, and why a higher level did not work.
