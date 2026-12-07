# Round 2, web: verification of 105b3b8 (t3/qa-fixes)

Independent verifier pass (customer site, admin portal, marketing site) on a fresh isolated database. Driven with Playwright over CDP from `./bloom/control browse`; API calls with `./bloom/control token`. Mobile is in [report.md](report.md).

| # | Claim | Result | Evidence |
|---|---|---|---|
| a | Phone-width (390 px) order cards: no overlap or clipping, order number fully visible; desktop fine | PASS (number wraps mid-token, N-5) | [390](screens/a-dashboard-390.png), [desktop](screens/a-dashboard-desktop.png), [video](video/web-customerA-20261207T010048.webm) |
| b | Picked-up order reads "Picked up from … on date" | PASS | [screen](screens/b-picked-up-390.png) |
| c | Location page: "In Transit" for not-arrived, Hours card Mon–Sun | PASS | [screen](screens/c-location-1.png) |
| d | Share dialog "Order #: BLOOM-1001"; share and revoke notifications use #BLOOM-1001 | PASS | [dialog](screens/d-share-dialog.png), [rows](readback/db-1796605284826.json) |
| e | Invite "john@gmail" shows "Please enter a valid email address." | PASS | [screen](screens/e-invalid-email-toast.png) |
| f | Upgrade with a 3-D Secure card: error, plan unchanged in DB and Stripe; with 4242: upgraded | PASS | [3DS toast](screens/f-3ds-toast.png), [DB after 3DS](readback/db-1796605376127.json), [Stripe after 3DS](readback/f-stripe-after-3ds.txt), [4242](screens/f-4242-reloaded.png), [DB after 4242](readback/db-1796605396134.json) |
| g | Failed downgrade shows an error | PASS (browser side only; server rejection forced by intercepting the response) | [screen](screens/g-downgrade-error.png) |
| h | Unpaid user: /settings/subscription and /settings/usage redirect to /payment; after paying, "Step 2 of 2" | PASS | [subscription](screens/h-redirect-settings-subscription.png), [usage](screens/h-redirect-settings-usage.png), [after pay](screens/h-after-pay.png) |
| i | Pickup desk with a valid QR token marks picked up and notifies "Order #BLOOM-1002"; mark-picked-up without a valid token refused (garbage, missing, no auth, wrong order, other location, replay) | PASS | [verified](screens/i-desk-verified.png), [after](screens/i-desk-picked-up.png), [DB](readback/db-1796605761993.json), [refusals](readback/i-markpickedup-refusals.txt), [replay](readback/i-replay.txt) |
| j | Customer search and filter run on the server, counts match, location scope holds | PASS | [corporate](screens/j-corporate-customers-search.png), [associate](screens/j-associate-customers-search.png), [API](readback/j-filter-api.txt) |
| k | New location note and new location appear without reload | PASS | [note](screens/k-location-note.png), [location](screens/k-new-location-2.png) |
| l | Corporate signs out, associate signs in, same tab: associate badge and menu without reload | PASS | [before](screens/l-1-corporate.png), [after](screens/l-2-associate-after-signin.png) |
| m | Recent Activity shows names, no user ids | PASS ($-1.00 on scan orders, N-1) | [screen](screens/m-dashboard-recent-activity.png) |
| n | Customer comments show the real author | PASS | [screen](screens/n-customer-comment.png) |
| o | Customer order history shows "N/A" for a scan-created order | PASS | [scan](readback/o-scan.txt), [screen](screens/o-customer-history.png) |
| p | Marketing locations page uses 1964 Rhettsbury St, no stale dates; FAQ says about 15% | PASS (map tile not drawn locally: no Maps key) | [locations](screens/p-marketing-locations.png), [FAQ](screens/p-marketing-pricing-faq.png) |
| R1 | Fresh sign-up | PASS | [form](screens/reg-1-signup.png), [after](screens/reg-2-after-signup.png) |
| R2 | Pay with 4242 | PASS | [after pay](screens/reg-3-after-pay.png) |
| R3 | Onboarding portrait to dashboard | NOT CHECKED: the photo upload's completion callback cannot reach localhost | [after Use This Photo](screens/reg-6-after-use-photo.png) |
| R4 | Admin sign-in for each role | PASS | [manager](screens/reg-admin-signin-manager.png), [associateB](screens/reg-admin-signin-associateB.png), [corporate](screens/reg-admin-signin-corporate.png) |
| R5 | customerB cannot get a pickup token for customerA's order after the share is revoked | PASS | [API](readback/isolation-customerB.txt) |

## Findings (to triage)

- N-1: Admin Recent Activity shows "$-1.00" for scan-created orders (`enhanced-recent-activity.tsx:283-286`, `analytics.ts:575,629,681`). [screen](screens/m-dashboard-recent-activity.png)
- N-2: Old route `/customers/customer-details/[clientId]` renders mock data when reached by URL. [screen](screens/o-customer-history-details.png)
- N-3: Marketing footer and About page still say "123 Main Street, Carmel" (`footer.tsx:134`, `about-markets.tsx:54`).
- N-4: Onboarding gives no message when the portrait upload never completes (`PortraitPhotoUpload.tsx:55-80`). [screen](screens/reg-6-after-use-photo.png)
- N-5: Order number wraps mid-token at 390 px (`OrderCard.tsx:92`).
- N-6: Picked-up orders still offer "Share Order".
- N-7 (bloom): seeded actors share Stripe customers across worktrees, so concurrent runs see each other's subscription changes.
- Read-only: upgrade maps new prices onto subscription items by array index (`subscription.ts:226-241`); it worked in this run.

## Not checked

Server-side downgrade rejection; portrait upload completion (environment); map tile rendering (no key); email, SMS and push delivery (switched off); data is synthetic.
