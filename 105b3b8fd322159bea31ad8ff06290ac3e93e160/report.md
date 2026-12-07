# Verify 105b3b8 (t3/qa-fixes): round 2

Web and admin results: [web-report.md](web-report.md). This file covers the customer and scanner apps on iOS after the Expo SDK 54 upgrade.

**What changed (mobile part):** Expo SDK 54 upgrade for client-mobile and mobile-scanner (e3a8ad1), plus the merged QA fixes: store order number in the list (a682632), order-details back label and email wrapping (48a1ff0), location hours (e766d3a), web links use the build's API host (a5726e8, 22d350c, 13b34f3), trusted-contact modal reset and keyboard (b360079, 5c66e01), scanner sign-out (9d08c1b), "Pleas" typo (326ff74).

**Environment:** `./bloom/control up --fresh` (web :4260, admin :4261), iPhone 16 Pro simulator, development builds rebuilt at this commit, Metro on 8081, `EXPO_PUBLIC_API_URL` http://127.0.0.1:4260 (customer) and :4261 (scanner). Test setup inserted into this worktree's isolated database only: 15 extra orders for customerA, 20 in total ([readback](readback/db-1796605100544.json)), and two ORDER_DELIVERED notifications ([readback](readback/db-1796605638243.json)). `./bloom/control mobile-build` crashed (bloom bug, fixed in a later commit), so the verifier ran the same `expo run:ios` command by hand.

Recordings: [v1](video/v1-launch-orders.mp4), [v2](video/v2-notifications-contacts.mp4), [v3](video/v3-locations-profile-links.mp4), [v4](video/v4-forgot-newcomer.mp4), [v5 account switch](video/v5-account-switch-cache.mp4), [v6 scanner](video/v6-scanner-signout.mp4), [v7 toast](video/v7-toast.mp4).

| # | Claim | Result | Evidence |
|---|---|---|---|
| 1 | App launches and signs in after SDK 54 | PASS (only the known dev-only push-token LogBox) | [launch](screens/v01-launch-already-signed-in.png), [form](screens/v01-sign-in-form.png), [signed in](screens/v01-signed-in-logbox.png) |
| 2 | List of 20 scrolls to the last order; numbers match details; not-arrived says "In transit" | PASS | [top](screens/v02-orders-top.png), [in transit](screens/v02-orders-in-transit.png), [bottom](screens/v02-orders-bottom-last.png), [states](readback/db-1796605122803.json) |
| 3 | Order details: back reads "Orders", email wraps, number correct | PASS | [BLOOM-1004](screens/v03-detail-bloom1004.png), [BLOOM-1005](screens/v03-detail-bloom1005-in-transit.png), [#21](screens/v03-detail-order21-scanned.png) |
| 4 | A notification opens its order | PASS | [list](screens/v04-notifications.png), [opened](screens/v04-notification-opens-bloom1003.png) |
| 5 | Add Contact: Next visible with keyboard up, return submits; a second invite completes; cancelling a sign-up invite works | PASS | [keyboard](screens/v05-add-contact-keyboard-next-visible.png), [2nd sent](screens/v05-invite2-sent.png), [after cancel](screens/v05-cancel-invite-result.png), [db](readback/db-1796605769137.json) |
| 6 | Location details show Hours Mon–Sun | PASS | [detail](screens/v06-location-detail.png), [db](readback/db-1796605842701.json) |
| 7 | Manage subscription and Purchase history open the build's web host, not production | PASS | [manage](screens/v07-manage-subscription-safari.png), [purchase history](screens/v07-purchase-history-safari.png) |
| 8 | Newcomer gate links to the configured host | PASS | [gate](screens/v08-newcomer-gate.png), [Safari](screens/v08-newcomer-link-opens-local.png) |
| 9 | Forgot-password error says "Please" | PASS | [error](screens/v09-reset-wrong-code.png) |
| 10 | Pickup QR renders for a ready order | PASS (not scanned) | [sheet](screens/v10-qr-bloom1002.png) |
| 11 | Scanner: sign-out with confirmation returns to sign-in | PASS | [confirm](screens/v11-scanner-signout-confirm.png), [signed out](screens/v11-scanner-signed-out.png) |
| 12 | Toasts hide after 3 s | FAIL on the dev build under automation; recheck on the QA build | [21 s](screens/v12-toast-t21s.png), [75 s](screens/v12-toast-t75s.png) |

## Findings

1. **Switching accounts shows the previous user's orders from cache.** Signing out as customerA and in as customerB still shows customerA's orders and virtual address in the list until the app is relaunched. The server refuses to open them (404), so only cached list data shows. `apps/client-mobile/trpc/react.tsx:23-30` keeps one QueryClient and nothing clears it on sign-out. [B sees A's orders](screens/v12-customerb-sees-customera-orders.png), [B's profile](screens/v12-customerb-profile-during-leak.png), [refused](screens/v12-customerb-order-get-error.png), [video](video/v5-account-switch-cache.mp4)
2. Toasts do not hide (dev build); see check 12. `apps/client-mobile/utils/toast.ts:19-24`.
3. Dev-only warning on Forgot password: `TouchableWithoutFeedback` wraps a Fragment (`forgot-password.tsx:168-174`). [screenshot](screens/v09-forgot-fragment-warning.png)
4. bloom: `mobile-build` crashed (a `const log` shadowed the logger). Tooling only.

## Not checked

Push, email and SMS delivery (off locally); scanning the QR at the desk in this round; toast behaviour on a release build; Android (checked on the QA build instead); data is synthetic.
