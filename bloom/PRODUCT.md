# EboxSecure

What the Bloom agents (`bloom-verify`, `bloom-verifier`, `bloom-triage`, `bloom-sweep`) need to know about this product. Keep it factual and short; they read it at the start of every run. Moved here from the project-specific wording the agent and skill files carried before they were replaced by the shared Bloom Stack versions. The exact `./bloom/control` flags are in `bloom/README.md`.

EboxSecure is a package-receiving service: customers get a virtual address and a subscription, packages arrive at a physical location, employees scan them in and hand them over against a pickup QR code.

**Base branch:** `qa` (PRs open into it; production is `main`). Sweep fix branches are named `t3/fix-<id>`.
**Client id:** `eboxsecure` (secrets live in `~/.bloom-secrets/eboxsecure.env`)

## Surfaces

| Surface | `--app` | What it is | How to drive |
|---|---|---|---|
| Customer website | `web` | Customer site; also serves the mobile API | `./bloom/control browse --app web --as <actor>` |
| Admin portal | `admin` | Corporate, manager and associate portal; also the scanner app's API | `./bloom/control browse --app admin --as <actor>` |
| Marketing site | `marketing` | Public site: pricing, contact, store integration request (no sign-in) | `./bloom/control browse --app marketing` |
| Customer app | `customer` | Customer mobile app (iOS, Android) | `./bloom/control mobile --app customer --platform ios` |
| Location scanner | `scanner` | Employee mobile app that scans packages in (iOS, Android) | `./bloom/control mobile --app scanner --platform ios` |
| API | | tRPC at `/api/trpc` on `web` (customers) and `admin` (employees) | `./bloom/control token --as <actor>` |
| Shopify checkout | | Plus development store, connected to the deployed QA site only | `./bloom/control browse --target qa --app web` |

## Actors

Seeded by `up`. Password and verification codes are printed by `up`.

| Actor | Surfaces | Who they are and what state they start in |
|---|---|---|
| `customerA` | web, customer app | Basic Plus subscriber, onboarded, virtual address, 5 orders at location 1 (2 ready, 1 overdue, 1 picked up, 1 not arrived) |
| `customerB` | web, customer app | Basic subscriber, onboarded, 2 orders at location 2 |
| `newcomer` | web, customer app | Signed up, not paid, not onboarded (lands on payment) |
| `corporate` | admin | Corporate admin, sees everything |
| `manager` | admin, scanner | Employee, manager at location 1 |
| `associate` | admin, scanner | Employee, associate at location 1 |
| `associateB` | admin, scanner | Employee, associate at location 2 (for location-scope checks) |

## Main paths

What each kind of user must be able to do. Being blocked on one of these is a FIX for `bloom-triage`.

- **Customer:** sign up, pay for a plan, onboard, see their orders, share an order with a trusted contact, open the pickup QR code and pick a package up.
- **Employee (associate, manager):** scan a package in, hand a package over at the pickup desk, find an order.
- **Admin (corporate):** do any task the admin portal exists for: customers, employees, locations, carriers, orders, analytics.
- Money is charged correctly (plan, upgrade, downgrade, overdue holding fee).

## Data boundaries

Who must never see or change whose data. Each line is an isolation check the verifier runs.

- `customerB` cannot read, share or get a QR code for `customerA`'s order, by UI, URL or API (`--as customerB` against `customerA`'s order).
- `associate` and `manager` see only their own location; `associateB` cannot see location 1's orders or customers, by UI, URL or API.
- An associate cannot edit locations or invite employees; only corporate creates locations.
- A customer account cannot sign in to the scanner app, and a non-admin cannot call admin routes.
- A secret or internal ID is never shown to a customer.

## Sensitive areas

Never exempt from the independent pass; any finding here is must-fix.

- Payments: Stripe, Clerk and Shopify webhooks must be idempotent on retry.
- Auth: Clerk webhooks, session handling, pickup QR tokens.
- Migrations and schema under `packages/db/prisma`.
- Anything that reads or writes another person's orders or another location's data.

## Test values

- Stripe test card `4242 4242 4242 4242`; decline `4000 0000 0000 0002`; 3-D Secure `4000 0025 0000 3155`.
- Clerk `+clerk_test` email code `424242`.

## Environment limits

What the test environment cannot do. Findings caused by these are ENVIRONMENT, and every report lists the ones that applied under "Not checked".

- SMS (Twilio), email (Resend) and push delivery are switched off; flows that send them still run and the send fails quietly. Delivery is NOT CHECKED.
- The iOS simulator and Android emulator have no camera; the scanner's capture cannot be exercised (record the behavior).
- Shopify checkout runs against the deployed QA site only, so it is NOT CHECKED locally.
- Google geocoding and PackageX label reading are real but read-only.
- Data is synthetic. Each worktree gets its own Neon branch that expires after 24 hours; production (`main`) and QA (`dev`) are never touched.
- The Clerk instances are the development ones and are shared with the deployed QA site; a sign-up done locally also reaches the QA site's webhook (harmless test data).

## Driving quirks

- `up` forwards Stripe webhooks with `stripe listen`, so checkout with the test card completes and the subscription lands in the database.
- The mobile dev build must be installed on the device once: `./bloom/control mobile-build --app <surface> --platform <platform>`.
- Mobile runs one at a time per platform (the Metro port and the device are shared).
- A QR pickup that says the session is invalid: the relay has not recorded the customer's session yet. Wait five seconds (`db "select * from \"Session\""`).
- Mobile sign-in uses the email and password printed by `mobile`; the Clerk test verification code is `424242`.
