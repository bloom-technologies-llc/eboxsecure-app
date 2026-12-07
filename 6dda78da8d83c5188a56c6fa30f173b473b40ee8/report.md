# Round 3: independent verification of 6dda78d "Fix round-2 sweep findings"

Fresh isolated database (`./bloom/control up --fresh`), Stripe test mode. Driven by the bloom-verifier agent.

| # | Claim | Result | Evidence |
|---|---|---|---|
| 1a | Upgrade maps each subscription item to the target price with the same role (base, allowance, overdue holding) | PASS: Basic Plus to Premium, same item ids, premium qty 1, meters without qty | [before](readback/stripe-customerA-before.json), [after](readback/stripe-customerA-after-premium.json), [dialog](screens/03-upgrade-dialog.png), [page](screens/04-after-upgrade.png) |
| 1b | Database tier becomes PREMIUM | PASS | [readback](readback/db-1796606729455.json) |
| 1c | Premium to Business Pro maps the same way | PASS | [stripe](readback/stripe-customerA-after-business-pro.json), [screen](screens/06-after-business-pro.png) |
| 1d | Yearly upgrade | NOT CHECKED: the product only allows upgrades within the same billing period (UI message and API refusal) | [yearly view](screens/02-yearly-view.png), [api](readback/api-upgrade-business-pro-yearly.json) |
| 1e | Repeating the same upgrade is refused | PASS | [api](readback/api-upgrade-repeat-business-pro.json) |
| 2a | Scanned order shows no "$-1.00" in admin Recent Activity | PASS | [screen](screens/10-admin-dashboard.png), [text](readback/admin-dashboard-text.txt) |
| 2b | Normal orders still show amounts | PASS | [text](readback/admin-dashboard-text.txt) |
| 2c | Revenue sums leave out the -1 placeholder | PASS: 292.24 = sum of the six priced orders | [api](readback/api-historical-trend-revenue.json) |
| 2e | Orders list shows N/A for the scanned order | PASS | [screen](screens/11-admin-orders.png) |
| 3 | Marketing footer and About page show 1964 Rhettsbury St | PASS | [home](screens/20-marketing-home-footer.png), [about](screens/21-marketing-about.png) |

## Code review findings and triage

1. Two new tsc errors (`revenue` is `number | null`) in `enhanced-recent-activity.tsx:283,286`. Fixed in 0b346c7 (type-only).
2. CSV export "Average Revenue per Package" still divides by scanned orders without a price. Export only. Not worth fixing in round 3.
3. "123 Main St" remains as the illustrative virtual-address example on the marketing home page and FAQ. Deliberate example. Not worth fixing.
4. `getRecentActivity` API still returns `revenue: -1`; only this component hides it. Not worth fixing.
5. The upgrade endpoint does not check that the target tier is above the current one (pre-existing, API only). Not worth fixing now.

The verify-fix loop stops here (third round; no new FIX verdicts).
