---
name: bloom-verify
description: Drive the real app against an isolated database and record evidence of what works and what does not. Use for /bloom-verify [claim], or from /bloom-feature and the bloom-verifier agent. For anything beyond docs, `bloom/` or no-behavior refactors, the independent pass is a separate bloom-verifier agent with its own context, not the thread that built the change.
---

# Drive it, record what you saw

There is no pass/fail machinery and there are no scripted end-to-end tests. The evidence is the product: screenshots, recordings, database readbacks and a report that says what you did and what you did not. Be honest in it.

`bloom/PRODUCT.md` lists this product's surfaces, actors, test values and environment limits. `bloom/README.md` lists the exact `./bloom/control` flags. Read both.

1. **Scope.** Restate the change, or the claim ("a user on the free plan cannot share an item"), so it can be proven wrong: the condition, the observable result. Commit app code first; evidence belongs to one commit.
2. **Environment.** `./bloom/control up --fresh`. It prints the URLs of every surface and the seeded actors. Evidence goes under `bloom/evidence/<sha>/` (`screens/`, `video/`, `readback/`, `report.md`).
3. **Drive the surface the change touches.** Use whichever of these the product has:
   - **Web app or browser extension:** `./bloom/control browse --app <surface> --as <actor>` in the background. It signs the actor in, **records a video**, and prints a `cdpUrl`. Attach to it with Playwright (`chromium.connectOverCDP(cdpUrl)`, then `browser.contexts()[0].pages()[0]`) or the Playwright MCP with `--cdp-endpoint`. Select by role and label, never by position or CSS path. Screenshot into the printed `evidence` folder. The video is saved under `video/` as an `.mp4` (idle time already cut) when `browse --stop` or `down` stops it. Everything in `video/` must be an `.mp4`; if you find a `.webm` (an adapter that predates `bloom/video.sh`), run `./bloom/video.sh <file>.webm <file>.mp4` and delete the `.webm`. Do your `db` readbacks first, because stopping the browser ends the session. One browser at a time.
   - **Mobile (iOS simulator, Android emulator):** `./bloom/control mobile --app <surface> [--platform ios|android]` starts Metro against this worktree's API and prints the `bundleId`, `metroPort`, sign-in details and the `evidence` and `video` folders. Then `device_open` and use the `agent-device` command it returns, never `simctl` or `adb` for driving: `record start <video>/<name>.mp4`, `open <bundleId> --relaunch --metro-port <port>`, `snapshot -i`, sign in, `screenshot <evidence>/<name>.png`, `record stop`. `record start` can drop the app session: run `open` again right after it. Product-specific sign-in quirks are in `bloom/PRODUCT.md`.
   - **API:** `./bloom/control token --as <actor>` for a bearer token, then call the printed `apiUrl`.
   - **Database:** `./bloom/control db "<select>"` after every write you claim. Look for missing and extra rows.
   - **Third-party test modes** (payments, email codes): use the test values in `bloom/PRODUCT.md`.
4. **Try to break it.** Empty, huge and malformed input; the same request twice; a second actor reading or changing the first actor's data (the isolation pairs are in `bloom/PRODUCT.md`); no, bad or expired token; a retry of a request that already succeeded. Anything surprising is a finding.
5. **Report.** Write `bloom/evidence/<sha>/report.md`: what changed; each check as claim, what you did, result (PASS, FAIL or NOT CHECKED) and a relative link to the screenshot, video or readback that shows it; findings, each with a severity (High, Medium, Low as defined in `.claude/agents/bloom-verifier.md`); and a "Not checked" list, including the environment limits from `bloom/PRODUCT.md` that applied. Every link must resolve; the Stop hook rejects a report whose links do not.
6. **Findings go to triage.** Before fixing anything you found, give each finding to the `bloom-triage` agent. Fix only what it marks FIX, plus the must-fix findings listed in `/bloom-feature`.
7. **Clean up.** `./bloom/control down`. Isolated databases also expire on their own.

Rules: never touch production or the shared QA environment's data; never use live third-party credentials. Do not soften a negative result, and do not claim a check you did not run. If something could not run, say so and why.
