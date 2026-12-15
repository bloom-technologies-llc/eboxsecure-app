# bloom: how to use it in eboxsecure-app

bloom lets an agent drive the real apps against an isolated copy of the database and leave evidence of what it saw. You read the report and the screenshots first, and the code second. It is local: there is no CI workflow and no pass/fail verdict. There are no scripted end-to-end tests either; an agent drives the app the way a person would (Playwright attached over CDP for the web, Callstack's agent-device for the iOS simulator and Android emulator) and writes down what happened.

It can drive the **customer site** (`web`, which also serves the mobile API), the **admin portal** (`admin`), the **marketing site** (`marketing`), the **customer app** and the **location scanner app** (iOS simulator and Android emulator), and the **API**.

## A change, start to finish

`/bloom-feature <what you want>` runs the whole loop and ends in a PR. You do not have to say "fix these" or re-run anything.

1. **Build.** Small checked commits. Then it runs `/bloom-verify` itself and writes `bloom/evidence/<sha>/report.md` for HEAD (the Stop hook requires it).
2. **Independent verifier, new each round.** Unless the change is exempt (below), it spawns a **new** `bloom-verifier` agent every round, never a previous one. The brief is only the repo, branch, base and HEAD sha, never the builder's account of what changed or whether it works. The verifier reviews the diff, drives the app from an empty database and writes `independent.md`. Every FAIL and code-review finding has a severity: High (wrong data, security or auth, other users' data, data loss, crash on a main path), Medium (wrong behavior on an edge path), Low (minor, cosmetic, hardening).
3. **Triage.** Every finding from both reports is listed.
   - **Must fix, no discretion:** any Behavior FAIL, any code-review finding marked *reproduced*, anything High, and anything touching auth, other users' data, migrations or schema, data loss, or non-idempotent writes on retry.
   - **Everything else** goes to the `bloom-triage` agent, which is deliberately biased toward "not worth it". FIX verdicts are fixed; the rest are deferred, one line each with the reason, in `bloom/evidence/<sha>/deferred.md`, carried forward to the final HEAD.
4. **Fix and go again.** Must-fix findings are fixed in new commits, `/bloom-verify` runs again for the new HEAD, and a new verifier round starts.
5. **Stop.** A round on HEAD with zero must-fix findings ends the loop and `/bloom-feature` follows `/bloom-pr`. It stops **without** a PR after 3 verifier rounds, or earlier if a must-fix finding comes back after a fix or a round has more must-fix findings than the one before; it then hands back the open findings, what it tried, and the evidence paths.
6. **`/bloom-pr`** checks the evidence is complete for HEAD, runs `./bloom/control publish`, opens the PR into `qa` with the report's PASS, FAIL and "Not checked", the independent pass and a **Deferred findings** section (or "none") in the body, and posts a comment with the screenshots and the videos embedded (each video also linked below it).
7. **Review.** Read the PR comment (report, screenshots, videos), the readbacks, the "Not checked" list and the deferred findings, **then** the diff.

`/bloom-verify`, `/bloom-pr` and the `bloom-verifier` agent can still be run by hand. Run by hand without an independent pass, `/bloom-pr` asks before opening the PR.

**`/bloom-sweep`** is the whole-product version: every journey in `bloom/journeys.md`, fanned out across agents, findings triaged, fixes verified, looped until a round produces nothing worth fixing.

**Exempt from the independent pass:** docs and copy only, changes under `bloom/` and `.claude/`, and refactors with no behavior change. Payments, auth, migrations and anything that reads another person's data are the cases where skipping it is least acceptable.

## Driving the apps

| Surface | How |
|---|---|
| Customer site, admin portal, marketing site | `./bloom/control browse --app web\|admin\|marketing [--as <actor>] [--path /x] [--mobile-viewport] [--headed]` signs the actor in with a Clerk sign-in token, opens the app, holds it open and **records a video** that `browse --stop` (or `down`) saves under `video/` as an `.mp4` with the idle time cut (`bloom/video.sh`). Run it in the background, then attach to the printed `cdpUrl` (`chromium.connectOverCDP(cdpUrl)`, or Playwright MCP `--cdp-endpoint`). Select by role and label |
| The deployed QA site | `./bloom/control browse --target qa --app web\|admin [--email <clerk test user>]`, for final evidence on what the client will use. Never writes to the QA database directly |
| Customer app, scanner app | `./bloom/control mobile --app customer\|scanner [--platform ios\|android]` starts Metro against this worktree's API and prints the bundle id, sign-in emails and password. Drive and record with the device tools (`device_open`, then the `agent-device` command it returns); the recordings are `.mp4` and `publish` cuts their idle time too. Needs `./bloom/control mobile-build --app ... --platform ...` once per device |
| API | `./bloom/control token --as <actor>` prints a short-lived bearer token and the tRPC URL. Use `customerB`'s token against `customerA`'s order to check isolation |
| Database | `./bloom/control db "<select>"` is read-only. Use it after every write you claim |

## Test users (actors)

`up` creates (or reuses) these in the two Clerk development instances and seeds matching rows. Password for all: printed by `up` (`Bloom-Verify-2026!`). Email codes for `+clerk_test` addresses are always `424242`.

| Actor | App | What it is |
|---|---|---|
| `customerA` | web, customer app | Basic Plus subscriber, onboarded, virtual address, 5 orders at location 1 (2 ready, 1 overdue, 1 picked up, 1 not arrived) |
| `customerB` | web, customer app | Basic subscriber, onboarded, 2 orders at location 2 |
| `newcomer` | web, customer app | Signed up, not paid, not onboarded (lands on payment) |
| `corporate` | admin | Corporate admin, sees everything |
| `manager` | admin, scanner | Employee, manager at location 1 |
| `associate` | admin, scanner | Employee, associate at location 1 |
| `associateB` | admin, scanner | Employee, associate at location 2 (for location-scope checks) |

## What is real and what is not

- **Database:** each worktree gets its own Neon branch (`bloom-<id>`) of the empty `bloom-empty` branch; migrations run from zero. Branches delete themselves after 24 hours. It **never** touches the `main` (production) or `dev` (QA) branches and refuses their hosts.
- **Clerk:** the development instances only (`sk_test_`). They are shared with the deployed QA site, and Clerk cannot call localhost, so a relay in `sidecar.ts` polls Clerk and delivers `user.created` and session events to the local apps as signed webhooks. A sign-up done locally also reaches the QA site's webhook; that is harmless test data.
- **Stripe:** the test account (`sk_test_`). `stripe listen` forwards test webhooks to the local site, so checkout with `4242 4242 4242 4242` completes. Seeded subscribers have real test-mode subscriptions.
- **Redis:** a local stand-in (`sidecar.ts`) that speaks the Upstash REST protocol. Nothing reads or writes the QA Redis.
- **Switched off:** SMS (Twilio), email (Resend) and push delivery. Flows that send them still run; the send fails quietly. Say NOT CHECKED for delivery.
- **Real but read-only:** Google geocoding and PackageX label reading (the scanner calls them). The simulator and emulator have no camera.

## Commands

All print JSON. Exit `0` ok, `1` the product failed (build, migration, startup), `2` it could not run, `3` bad usage.

| Command | Does |
|---|---|
| `./bloom/control up [--fresh] [--no-build]` | Starts this worktree's instance: Neon branch, migrations, seed, local KV, Clerk relay, Stripe forwarding, builds and starts the three web apps (3 to 6 minutes). `--fresh` rebuilds the database from empty; plain `up` keeps it; `--no-build` reuses the last build |
| `./bloom/control status` | What is running and where the logs are |
| `./bloom/control browse ...` / `browse --stop` | See above |
| `./bloom/control mobile ...` / `mobile-build ...` | See above |
| `./bloom/control token --as <actor>` | Bearer token for the API |
| `./bloom/control db "<select>"` | Read-only query, saved under `readback/` |
| `./bloom/control publish` | Needs a clean tree and complete evidence. Runs `bloom/video.sh` on every `.mp4` in `video/`, pushes `bloom/evidence/<sha>/` to the `bloom-evidence` branch and writes `pr-comment.md`. Refuses a `.webm` in `video/` |
| `./bloom/control down` | Stops everything and deletes this worktree's Neon branch |

## Evidence

```
bloom/evidence/<commit-sha>/
  report.md         what changed, each check (PASS / FAIL / NOT CHECKED) with a link, findings, what was not checked
  independent.md    from the bloom-verifier agent, one per verified sha
  deferred.md       findings left unfixed, each with its reason (copied into the PR body)
  sweep-<area>.md   from /bloom-sweep
  screens/*.png     screenshots
  video/*.mp4       browser and device recordings, always .mp4, idle time cut (see bloom/video.sh)
  readback/*.json   database readbacks
```

Evidence is git-ignored and local until `publish`. Every relative link in `report.md` must point at a file that exists.

## First time on a machine

Node 20+, ffmpeg with libx264 (`brew install ffmpeg`; turns recordings into `.mp4`), the Stripe CLI (`brew install stripe/stripe-cli/stripe`), Xcode with an iOS simulator, and for Android the SDK with an emulator (`ANDROID_HOME` set). Secrets live in `~/.bloom-secrets/eboxsecure.env` (permissions `600`), never in the repo:

```
NEON_API_KEY, NEON_PROJECT_ID                         project-scoped key for the eboxsecure Neon project
CUSTOMER_CLERK_SECRET_KEY, CUSTOMER_CLERK_PUBLISHABLE_KEY, CUSTOMER_CLERK_CREATE_USER_WEBHOOK_SECRET, CUSTOMER_CLERK_MANAGE_SESSION_WEBHOOK_SECRET
ADMIN_CLERK_SECRET_KEY, ADMIN_CLERK_PUBLISHABLE_KEY, ADMIN_CLERK_CREATE_USER_WEBHOOK_SECRET
STRIPE_SECRET_KEY                                     sk_test_ only
UPLOADTHING_TOKEN, GOOGLE_GEOCODING_API_KEY, PACKAGEX_API_KEY, IMAGE_CDN_HOST   optional
```

Without them, bloom does nothing and the Stop hook does not block you. `./bloom/control` installs its own dependencies on first run, and `up` installs the repo's in a new worktree. One-time: `./bloom/node_modules/.bin/playwright install chromium`.

## When something goes wrong

| You see | Do this |
|---|---|
| `MISSING_SECRETS` | Add the named values to `~/.bloom-secrets/eboxsecure.env` |
| `MIGRATION_FAILED`, `BUILD_FAILED`, `APP_NOT_READY` | A real failure in the change. Read `bloom/.state/<app>-build.log` or `<app>.log` |
| `SEED_FAILED`, `SIDECAR_FAILED` | Read `bloom/.state/seed.log` or `sidecar.log` |
| `BROWSE_RUNNING` | Use its `cdpUrl`, or `./bloom/control browse --stop` |
| `VIDEO_FAILED` | `bloom/video.sh` could not make the `.mp4` (usually no ffmpeg). `browse --stop` prints where the raw recording was kept; install ffmpeg and convert it with `./bloom/video.sh <raw> <evidence>/video/<name>.mp4`. `publish` fails the same way rather than ship an unprocessed video |
| `WEBM_EVIDENCE` | A `.webm` is in `video/` (a recording from before `video.sh`). Convert it with `./bloom/video.sh <file>.webm <file>.mp4`, delete the `.webm`, fix the links in `report.md` |
| `METRO_PORT_BUSY` | Another worktree is running mobile; mobile runs one at a time |
| A QR pickup says the session is invalid | The relay has not recorded the customer's session yet; wait five seconds (`db "select * from \"Session\""`) |
| Stop hook blocks the end of a session | App code changed and the evidence for this commit is missing or has a broken link: commit, then follow `/bloom-verify` |

To skip the Stop hook for one branch, `touch bloom/.waive` and say so in the PR.

## Files

```
bloom/control, control.ts   the driver            bloom/browse.ts      signed-in browser launch
bloom/sidecar.ts            local KV + Clerk relay bloom/seed/run.ts    test users and fixtures
bloom/check-evidence.sh     what complete evidence means (Stop hook and publish)
bloom/video.sh              recording to .mp4 with idle time cut (needs ffmpeg with libx264)
bloom/journeys.md           everything a person can do, for /bloom-sweep
bloom/config.json           settings and the protected-host denylist
.claude/skills, agents      /bloom-verify, /bloom-sweep, bloom-triage, bloom-verifier ...
.claude/hooks               the Stop hook
```

Don't change `control.ts`, `browse.ts`, `sidecar.ts` or the hooks as part of feature work; changes to the verification machinery are their own reviewed change.
