# Verification: billing fixes (branch t3/fix-billing @ 13b34f3)

Local bloom instance (`up --fresh`), Stripe test mode with webhooks forwarded, seeded actors.
Stripe state was set up with a test-mode helper script (attach test cards, force a past_due subscription); everything else was driven through the customer site in Chromium, with readbacks from the database and from Stripe.

## What changed

1. **Upgrade with a failing card** (`packages/client-api/src/router/subscription.ts`, upgrade/downgrade dialogs): `payment_behavior: "error_if_incomplete"`; card errors become a clear BAD_REQUEST; a scheduled downgrade is released only after the upgrade succeeds; the dialogs show the server message in a toast.
2. **past_due grace + no second subscription** (`packages/stripe/src/index.ts`, `createStripeSession`, `/payment` subscribe button).
3. **ProtectPage on /settings/subscription and /settings/usage.**
4. **Marketing FAQ says about 15% off for yearly.**
5. **Onboarding says Step 2 of 2.**
6. **Mobile "Purchase history" opens web /settings/billing.**

## Checks

| # | Claim | What I did | Result | Evidence |
|---|---|---|---|---|
| 1a | A 3-D Secure card makes the upgrade fail with a clear message, and the plan stays the same | customerA (Basic+) scheduled a downgrade to Basic in the UI, then I made the 3DS test card (4000 0025 0000 3155, `pm_card_authenticationRequiredOnSetup`) the default and clicked Upgrade → Premium → Confirm | PASS. A red toast said "Your card couldn't be charged for this change. Update your payment method in Manage Billing and try again.", the dialog stayed open and the button went back to "Confirm Upgrade". In Stripe the subscription is still `active` on basic_plus prices. The DB tier is still BASIC_PLUS and no SUBSCRIPTION_UPGRADED notification was created | [downgrade dialog](screens/01-downgrade-dialog.png), [downgrade scheduled](screens/02-downgrade-scheduled.png), [before](screens/03-before-upgrade.png), [upgrade dialog](screens/04-upgrade-dialog-3ds.png), [error toast](screens/05-upgrade-3ds-error-toast.png), [Stripe readback](readback/stripe-customerA-after-3ds-upgrade.txt), [DB tier](readback/db-1796603867252.json), [notifications](readback/db-1796603868311.json), [video](video/web-customerA-20261207T003848.webm) |
| 1b | A failed upgrade keeps the scheduled downgrade | Stripe readback after 1a | PASS. Schedule `sub_sched_1UjpvR…` is still `active` with 2 phases | [Stripe readback](readback/stripe-customerA-after-3ds-upgrade.txt) |
| 1c | A declined card gives the same result | default card set to `pm_card_chargeCustomerFail`, then the upgrade retried | PASS. Same toast; the subscription is still active on basic_plus and the schedule is still active | [toast](screens/06-upgrade-decline-error-toast.png), [Stripe readback](readback/stripe-customerA-after-decline-upgrade.txt) |
| 1d | With a good card the upgrade still works and releases the scheduled downgrade | default card set to 4242, then the upgrade retried | PASS. The dialog closed and the subscription is `active` on premium prices. The schedule is `released` and the DB tier is PREMIUM | [after](screens/07-upgrade-good-card-success.png), [Stripe readback](readback/stripe-customerA-after-good-upgrade.txt), [DB tier](readback/db-1796603918064.json) |
| 2a | A past_due customer keeps access | customerB's subscription forced to `past_due` in Stripe test mode (an upgrade with allow_incomplete on a failing card, which is the old bug). The webhook synced it. Then I opened /, /payment and /settings/subscription as customerB | PASS. / shows the orders page. /payment redirects to / instead of showing "Choose your plan". /settings/subscription renders. `getCurrentPlan` reports `status: past_due` and `isSubscribed` is `true` | [home](screens/12-pastdue-customerB-home.png), [/payment → /](screens/13-pastdue-customerB-payment-redirect.png), [settings](screens/14-pastdue-customerB-settings-subscription.png), [tRPC readback](readback/trpc-customerB-past-due.json), [DB](readback/db-1796604394616.json), [video](video/web-customerB-20261207T004648.webm) |
| 2b | A past_due customer can't start a second subscription | `subscription.subscribe {lookupKey: basic}` called over the API with customerB's bearer token | PASS. HTTP 400 BAD_REQUEST "You already have a subscription on this account, so a new one can't be started…" | [tRPC readback](readback/trpc-customerB-past-due.json) |
| 4 | Users who haven't paid are redirected away from /settings/subscription and /settings/usage instead of the page crashing | As newcomer (not paid), opened both URLs | PASS. Both ended on /payment | [subscription](screens/08-newcomer-settings-subscription-redirect.png), [usage](screens/09-newcomer-settings-usage-redirect.png), [video](video/web-newcomer-20261207T004523.webm) |
| 9b | Onboarding shows Step 2 of 2 | newcomer completed Stripe Checkout (4242, yearly Basic) and landed on /onboarding | PASS. "Step 2 of 2" | [checkout](screens/10-newcomer-checkout.png), [onboarding](screens/11-onboarding-step-2-of-2.png) |
| 7 | The marketing FAQ says about 15% | Opened /pricing on the marketing site and expanded "Do you offer annual billing?" | PASS. "Yes, we offer annual billing that saves about 15% compared to monthly billing." | [FAQ](screens/15-marketing-pricing-faq-15pct.png), [video](video/marketing-20261207T004743.webm) |
| 10 | Mobile "Purchase history" opens web billing | Not driven on a simulator; typecheck only | NOT CHECKED | (none) |

Before the change, I confirmed in Stripe test mode on a throwaway customer (deleted afterwards) that `error_if_incomplete` works with our metered items. A 3DS card gives `StripeCardError` with code `subscription_payment_intent_requires_action`, and a failing card gives `StripeCardError` with code `card_declined`. In both cases the subscription keeps its old prices and its schedule. An item update succeeds while a schedule is attached.

## Findings

- **Dead end for `unpaid` and `incomplete` (not fixed, design choice):** ProtectPage still sends `unpaid`, `incomplete` and `paused` customers to /payment, and /payment now refuses checkout for them. The Get Started button shows the server message, but those customers cannot reach Manage Billing from /payment. This only happens if Stripe is set to mark subscriptions unpaid after retries rather than cancel them.
- **Cancel blocked while past_due:** cancel, upgrade, downgrade and billing-period changes still require `active`, so a past_due customer can reach /settings/subscription but cannot cancel there (the Cancel Plan button is hidden and the API refuses). Left unchanged because it is out of scope.
- **/settings/billing, /settings/notifications and /settings/trusted-contacts are still unguarded.** They are `"use client"` pages with no server wrapper.

## Not checked

- Fix 10 (mobile Purchase history row): typecheck only, not driven on a device.
- The 3DS card was attached through the Stripe API, not the billing portal UI.
- I did not sign up a new +clerk_test user. The seeded newcomer was used for checkout and onboarding, and the seeded customerA and customerB for the upgrade and past_due checks.
- I did not check the /payment UI showing the "already have a subscription" message: a past_due user is now redirected away from /payment, and no unpaid or incomplete user was set up. The message was checked through the API (2b).
- The data is synthetic. Email, SMS and push delivery are switched off.
