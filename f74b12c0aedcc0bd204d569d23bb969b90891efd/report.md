# Evidence for f74b12c: customer app fixes D-39 to D-42

**What changed** (commit 4639709): customer app orders list wrapper gets flex-1 (D-39); notification tap pushes the `id` param order-detail reads (D-40); order details and share dialog show the order number instead of the internal `DEFAULT_` placeholder (D-41); a sent invitation to someone without an account can be cancelled (D-42). Later commits on this branch touch only `bloom/` and `apps/client-mobile/eas.json`/`app.config.ts` (build profile, app name).

**Environment:** iPhone 16 Pro simulator, iOS 18.4, development build of the customer app via `./bloom/control mobile --app customer --platform ios`, against this worktree's isolated database. Signed in as customerA. Setup writes to the isolated database only: 15 extra scanned-in orders for customerA (20 total, internal `DEFAULT_` order codes) and one ORDER_DELIVERED notification for BLOOM-1001. Full recording: [video/ios-customer-fixes.mp4](video/ios-customer-fixes.mp4).

| Check | What I did | Result | Evidence |
|---|---|---|---|
| D-39 the last order in a long list is reachable | 20 orders; scrolled to the bottom | PASS: last order (#4, picked up) fully visible above the tab bar | [top](screens/ios-01-orders-top.png), [bottom](screens/ios-02-orders-bottom.png) |
| D-41 order details show an order number | Opened order #20 (scanned-in, internal code) | PASS: "Order ID # 20"; a store order still shows its own number (BLOOM-1001) | [scanned order](screens/ios-03-order-detail-scanned.png), [store order](screens/ios-06-notification-opens-order.png) |
| D-41 share dialog shows the order number, no internal ID | Share from order #20 | PASS: "Order #: 20"; the "Internal Order ID" line is gone | [share](screens/ios-04-share-dialog.png) |
| D-40 a notification opens its order | Notifications tab, tapped "Your package BLOOM-1001 has arrived" | PASS: Order details for BLOOM-1001 with all fields | [list](screens/ios-05-notifications.png), [opened](screens/ios-06-notification-opens-order.png) |
| D-42 cancel an invitation to someone without an account | Invited not-yet-a-user+clerk_test@example.com, then Cancel, Yes, Cancel | PASS: card shows Cancel; after confirming the list is empty and the database has 0 pending invitations | [card](screens/ios-08-pending-signup-invite-with-cancel.png), [confirm](screens/ios-09-cancel-confirm.png), [after](screens/ios-10-invite-cancelled.png), [readback](readback/db-1796601748877.json) |

## Findings

- **Add Trusted Contact: the keyboard covers the Next button.** After typing the email, Next is hidden until the keyboard is dismissed with return. [screenshot](screens/ios-07-add-contact-keyboard-covers-next.png). Goes to triage.

## Not checked

- Android (the local Android development build does not compile; Android is checked on the QA build instead).
- D-42 for an invitation to an existing customer (unchanged code path).
- Push delivery of the notification (push is switched off locally; the notification was inserted directly).
