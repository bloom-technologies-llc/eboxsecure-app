# Verification report: t3/fix-admin @ 7baa0ce

Base: `a924896` (t3/qa-fixes at branch time). Local bloom instance (`up --fresh`), admin portal on :4811, customer API on :4810. Driven with Playwright over CDP; video of the whole admin session: [video/admin-corporate-20261207T003344.webm](video/admin-corporate-20261207T003344.webm).

## What changed

- **F-1** `orders.markOrderAsPickedUp` now takes `pickupToken` (not `customerId`), re-verifies it with the shared `verifyPickupToken` (lib/pickup-token.ts, also used by `auth.authenticateAuthorizedPickupToken`), takes the picker from the verified token, and refuses a token for a different order. Scanner passes the token it holds.
- **F-7** `customers.getAllCustomers` takes `search` and `subscriptions`, filters server-side (employee location scoping kept), count is the filtered total; client-side filter removed, search debounced.
- **F-20** `DEFAULT_` vendor order ids replaced by the numeric order id (mobile location screen, carrier orders table, recent-activity descriptions).
- **F-3** `router.refresh()` after location note create/edit/delete; locations table syncs its state from props.
- **F-12** recent-activity queries join `CustomerAccount`, return `customerName` (name, else email); card shows it.
- **F-5** `ResetQueriesOnUserChange` resets the React Query cache when the Clerk userId changes.
- **F-10** `total === -1` shown as "N/A" (customer order history, carrier orders table, mobile location screen).
- **F-11** customer comments show `<AuthorName>` instead of "Admin User".

## Checks

| # | Claim | What I did | Result | Evidence |
|---|---|---|---|---|
| F-1a | Desk pickup still works with a real customer token | Got customerA's token for order 1 from customer tRPC `auth.getAuthorizedPickupToken`; as `associate` (location 1) pasted it in Scan pickup, then "Picked up by customer" | PASS: "Order 1 has been marked as picked up by Avery Bloomtest"; DB `pickedUpById` = customerA | [scan](screens/f1-1-associate-scanned-customerA-token.png), [success](screens/f1-2-associate-pickup-success.png), [db](readback/db-1796603559122.json) |
| F-1b | Calling without a valid token is refused | As `corporate`, POSTed `markOrderAsPickedUp` with the old `{orderId, customerId}` shape, with a bogus token, and with customerA's order-1 token but `orderId: 2` | PASS: 400 zod "pickupToken Required"; 400 "Invalid or corrupted QR code"; 400 "This QR code does not match the order"; order 2 still not picked up | [responses](readback/f1-markOrderAsPickedUp-refusals-corporate.json), [db](readback/db-1796603500979.json) |
| F-1c | Re-verification enforces used token and location | As `associate`, replayed the used order-1 token; sent customerB's valid token for order 6 (location 2) | PASS: 409 "already been picked up"; 403 "held at a different location"; order 6 untouched | [responses](readback/f1-markOrderAsPickedUp-associate.json), [db](readback/db-1796603559122.json) |
| F-7a | Search/subscription filter span all customers, count is filtered | Customers page: search "blake", filter Basic+; API with `limit: 1` searching for a customer not on page 1 | PASS: "1-1 of 1 customers" for each; with limit 1, "blake" returns Blake although page 1 unfiltered is Nico; "Avery Bloomtest" (first+last) matches | [all](screens/f7-customers-all.png), [search](screens/f7-customers-search-blake.png), [filter](screens/f7-customers-filter-basicplus.png), [api](readback/f7-getAllCustomers-corporate.json) |
| F-7b | Employee scoping kept | Same API calls as `associate` (location 1) | PASS: only Avery (location 1) ever returned; "blake"/BASIC return 0 | [api](readback/f7-getAllCustomers-associate.json) |
| F-3a | New location note shows without reload | Location 1, Add Note, save; checked the same JS window (marker survived) | PASS: note card rendered, form closed, no page reload | [note](screens/f3-location-note-added-no-reload.png) |
| F-3b | New location shows in the list without reload | Create Location dialog on /locations | PASS: rows 2 -> 3, "Bloom F3 Loc 79546" visible | [list](screens/f3-location-created-in-list-no-reload.png) |
| F-5 | Badge/menu follow the new user in the same tab | Corporate -> UserButton Sign out -> sign in as associate in the same tab (window marker proves no full reload); then back to corporate | PASS: associate sees "Associate · Bloom Test Hub Downtown", no Employees/Carriers; back as corporate sees "Corporate · All locations" and full menu | [corp](screens/f5-1-corporate-signed-in.png), [associate](screens/f5-2-associate-after-switch-same-tab.png), [assoc before](screens/f5-3-associate-before-switch-back.png), [corp after](screens/f5-4-corporate-after-switch-back-same-tab.png) |
| F-12 | Recent Activity shows customer names | Corporate dashboard | PASS: "Avery Bloomtest" / "Blake Bloomtest"; no `user_...` ids on the page | [dashboard](screens/f12-corporate-recent-activity.png) |
| F-11 | Customer comment author is the real admin | Created a customer comment as corporate via tRPC, reloaded customer page | PASS: author "Corin Bloomtest"; no "Admin User" | [comment](screens/f11-customer-comment-author.png) |

## Findings

- Freshly created location notes show "(edited)" next to the date (visible in the F-3 note screenshot). Pre-existing, not caused by this change; not fixed.

## Not checked

- **F-1 trusted-contact pickup** live: the seed has no shared orders. Covered by the existing unit test for the shared verifier (trusted contact path returns the contact as picker); `markOrderAsPickedUp` uses the same `picker`.
- **F-20 and F-10** in the app: the seed has no `DEFAULT_` vendor order ids and no `total = -1` orders, and the db tool is read-only. Typecheck only.
- **Mobile** (`client-mobile` location screen, F-20/F-10): not driven; typecheck only.
- Expired-token path for `markOrderAsPickedUp` (returns UNAUTHORIZED with the expiry message): not driven live.
- Data is synthetic; email/SMS/push delivery is switched off.
