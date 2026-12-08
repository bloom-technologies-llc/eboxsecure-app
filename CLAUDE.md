# eboxsecure-app

Package pickup network: customers get packages delivered to EboxSecure locations and pick them up with a QR code. pnpm + turbo monorepo: `apps/client-web` (customer site, also the API for the customer app), `apps/admin-portal` (corporate and location staff), `apps/client-mobile` and `apps/mobile-scanner` (Expo), `apps/marketing-site`, `apps/shopify-app`; `packages/db` (Prisma), `packages/client-api` and `packages/admin-api` (tRPC). Domain language for the Shopify integration is in `CONTEXT.md`.

## How work is done here

1. Restate the goal and the smallest change that meets it.
2. Small units, each checked and committed.
3. "Done" is evidence from driving the real app (`/bloom-verify`), not "it compiles".

## Verification (`bloom/`)

Verification is an agent driving the real app against an isolated database and recording what it saw. There are no scripted journeys and no verdict command; the evidence and an honest report are the product. Full guide: `bloom/README.md`.

- `./bloom/control up [--fresh]`, `browse --app web|admin|marketing [--as <actor>]`, `mobile --app customer|scanner [--platform ios|android]`, `token --as <actor>`, `db "<select>"`, `publish`, `down`. All print JSON.
- Evidence lives in `bloom/evidence/<commit-sha>/`. The report states each check, its result (PASS, FAIL or NOT CHECKED) with a link to the file that shows it, findings, and what was not checked. Never claim a check you did not run, and never soften a negative result.
- Every finding goes to the `bloom-triage` agent before it is fixed, and only what it marks FIX is fixed. This is what stops the verify-fix loop from chasing nitpicks. The exception is the must-fix list in `/bloom-feature` (Behavior FAILs, reproduced or High findings, auth, other users' data, migrations, data loss, non-idempotent retries): those are always fixed.
- Every change except docs/copy, `bloom/` and no-behavior refactors also gets an independent pass by a new `bloom-verifier` agent with its own context. `/bloom-feature` spawns one every round, at most three rounds.

## Safety

- Verification never touches the production (`main`) or QA (`dev`) Neon branches, never uses live Clerk or Stripe keys, and never writes to the QA database. `bloom/config.json` `safety` lists the refused hosts.
- Secrets live in `~/.bloom-secrets/eboxsecure.env`, never in the repo.
- Do not edit `bloom/control.ts`, `bloom/browse.ts`, `bloom/sidecar.ts` or the hooks as part of feature work.

## Repo gotchas

- `.npmrc` is `node-linker=hoisted`. Install with `pnpm install --offline --ignore-scripts`, then `npx prisma generate --schema packages/db/prisma/schema.prisma`.
- Internal `@ebox/*` packages expose types from `dist/`; after changing a router, `pnpm -F @ebox/<pkg> build` before typechecking a consumer.
- Never `prisma db push`. Create migrations with `pnpm -F @ebox/db migrate`.

## Commands

`/bloom-feature` (build, verify, independent verifier, fix in a loop, then PR), `/bloom-verify` (drive the app, record evidence), `/bloom-sweep` (whole product, verify and fix in a loop), `/bloom-pr` (open the PR with evidence), `/bloom-correct` (make repeated mistakes impossible). Pull requests target `qa`. Branches are `t3/<name>`.
