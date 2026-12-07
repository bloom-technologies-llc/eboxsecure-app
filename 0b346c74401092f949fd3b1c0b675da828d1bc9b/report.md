# Evidence for 0b346c7: null-safe revenue check in the admin dashboard

**What changed:** `apps/admin-portal/src/app/_components/dashboard/enhanced-recent-activity.tsx` uses `(activity.revenue ?? 0) > 0` instead of `activity.revenue !== undefined && activity.revenue > 0`. This fixes two TypeScript errors introduced in 6dda78d. There is no runtime difference: `null > 0` was already false.

| Check | Result | Evidence |
|---|---|---|
| admin-portal `tsc --noEmit` has no errors in this file | PASS | run locally after the change |
| Behaviour unchanged: the scanned order shows no amount, priced orders show theirs | PASS by equivalence; this screenshot is from the 6dda78d run, not re-driven | [screen from 6dda78d](screens/admin-dashboard-from-6dda78d.png), [6dda78d report](../6dda78da8d83c5188a56c6fa30f173b473b40ee8/report.md) |

## Not checked

The dashboard was not re-driven at this commit (type-only change).
