---
name: bloom-feature
description: Build a change in small committed steps, then drive the app and record evidence before handing back. Use for /bloom-feature <description>.
disable-model-invocation: true
---

# Build it, then prove it

1. **Goal first.** Restate what was asked and the smallest change that meets it. Read `CLAUDE.md`. Name the data shape before writing logic.
2. **Small units.** One change at a time, each checked (lint, types, run it) and committed.
3. **Verify before you hand back.** When it is built, commit everything and follow `/bloom-verify`: `up --fresh`, drive the surface you touched, read back the database, try to break it, write `bloom/evidence/<sha>/report.md`, `down`. Do not stop until that report exists; the Stop hook enforces it.
4. **If a check fails,** fix it in a new commit and verify again. A new commit is a new sha, so it needs its own evidence. Never edit a report to hide a FAIL.
5. **Hand back** with a short summary: what changed, the report's PASS, FAIL and NOT CHECKED, and the path to the report. Unless the change is exempt (docs and copy only, `bloom/` only, no-behavior refactor; see `bloom/README.md`), say it still needs an independent pass by the `bloom-verifier` agent in a fresh thread, briefed with the branch and base only. Then point to `/bloom-pr`. Do not open the PR here.
