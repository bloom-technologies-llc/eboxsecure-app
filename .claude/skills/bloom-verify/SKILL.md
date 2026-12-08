---
name: bloom-verify
description: Drive the real EboxSecure apps against an isolated database and record evidence of what works and what does not. Use for /bloom-verify [claim], or from /bloom-feature and the bloom-verifier agent. For anything beyond docs, `bloom/` or no-behavior refactors, the independent pass is a separate bloom-verifier agent with its own context, not the thread that built the change.
---

# Drive it, record what you saw

There is no pass/fail machinery and there are no scripted end-to-end tests. The evidence is the product: screenshots, recordings, database readbacks and a report that says what you did and what you did not. Be honest in it.

1. **Scope.** Restate the change, or the claim ("a customer on Basic cannot share a package"), so it can be proven wrong: the condition, the observable result. Commit app code first; evidence belongs to one commit.
2. **Environment.** `./bloom/control up --fresh`. It prints `webUrl` (customer site and the mobile API), `adminUrl`, `marketingUrl` and the seeded actors. Evidence goes under `bloom/evidence/<sha>/` (`screens/`, `video/`, `readback/`, `report.md`).
3. **Drive the surface the change touches.**
   - **Web (customer site, admin portal, marketing site):** `./bloom/control browse --app web|admin|marketing --as <actor>` in the background. It signs the actor in, **records a video**, and prints a `cdpUrl`. Attach to it with Playwright (`chromium.connectOverCDP(cdpUrl)`, then `browser.contexts()[0].pages()[0]`) or the Playwright MCP with `--cdp-endpoint`. Select by role and label, never by position or CSS path. Screenshot into the printed `evidence` folder. The video is saved under `video/` when `./bloom/control down` (or `browse --stop`) stops it, so do your `db` readbacks first. One browser at a time; `browse --stop` closes it and keeps the instance up.
   - **Mobile (customer app `customer`, location scanner `scanner`):** `./bloom/control mobile --app customer|scanner [--platform ios|android]` starts Metro against this worktree's API and prints the `bundleId`, `metroPort`, the actor's sign-in email and password, and the `evidence` and `video` folders. It needs the dev build installed on the device once (`./bloom/control mobile-build --app ... --platform ...`). Then `device_open` for the simulator or emulator and use the `agent-device` command it returns, never `simctl` or `adb` for driving: `record start <video>/<name>.mp4`, `open <bundleId> --relaunch --metro-port <port>`, `snapshot -i`, sign in with the printed email and password (the Clerk test verification code is `424242`), `screenshot <evidence>/<name>.png`, `record stop`. `record start` can drop the app session: run `open` again right after it.
   - **API:** `./bloom/control token --as <actor>` for a bearer token and call the printed `apiUrl` (tRPC at `/api/trpc`).
   - **Database:** `./bloom/control db "<select>"` after every write you claim. Look for missing and extra rows.
   - **Payments:** Stripe is the test account. `up` forwards Stripe webhooks to the local site, so checkout with card `4242 4242 4242 4242` completes and the subscription lands in the database. Declines: `4000 0000 0000 0002`; 3-D Secure: `4000 0025 0000 3155`.
4. **Try to break it.** Empty, huge and malformed input; the same request twice; a second actor (`--as customerB`, `--as associate`) reading or changing the first actor's data; no, bad or expired token; a retry of a request that already succeeded. Anything surprising is a finding.
5. **Report.** Write `bloom/evidence/<sha>/report.md`: what changed; each check as claim, what you did, result (PASS, FAIL or NOT CHECKED) and a relative link to the screenshot, video or readback that shows it; findings; and a "Not checked" list (SMS and email delivery are switched off, the simulator and emulator have no camera, data is synthetic). Every link must resolve; the Stop hook rejects a report whose links do not.
6. **Findings go to triage.** Before fixing anything you found, give each finding to the `bloom-triage` agent. Fix only what it marks FIX, plus the must-fix findings listed in `/bloom-feature`.
7. **Clean up.** `./bloom/control down`. Branches also expire after 24 hours.

Rules: never touch production; never use live third-party credentials. Do not soften a negative result, and do not claim a check you did not run. If something could not run, say so and why.
