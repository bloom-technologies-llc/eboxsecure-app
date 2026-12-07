# Evidence for 899e64b: customer app clears its cache when the signed-in user changes

**What changed:** `apps/client-mobile/trpc/react.tsx` clears the React Query cache whenever Clerk's signed-in user id changes (sign-out included). Found in round 2 ([round 2 report](../105b3b8fd322159bea31ad8ff06290ac3e93e160/report.md), finding 1): after switching accounts the orders list showed the previous customer's orders until relaunch. The previous commit, 6dda78d (upgrade price matching, admin -$1 placeholder, marketing address), is covered by a separate round-3 check.

**Environment:** iPhone 16 Pro simulator, development build at this worktree, Metro serving the working tree with this change, local isolated instance (web :4260). Recording: [video/account-switch-fixed.mp4](video/account-switch-fixed.mp4) (its touch overlay export timed out; the video itself is fine).

| Check | What I did | Result | Evidence |
|---|---|---|---|
| Start state | Signed in as customerB | EBX-CUSTOMERB with BLOOM-1006 and BLOOM-1007 | [screen](screens/switch-1-customerB-orders.png) |
| B to A without relaunch | Profile, Log out, signed in as customerA | PASS: EBX-CUSTOMERA with customerA's orders (#22, BLOOM-1002, BLOOM-1003 …) | [screen](screens/switch-2-customerA-after-switch.png) |
| A to B without relaunch | Profile, Log out, signed in as customerB | PASS: EBX-CUSTOMERB with BLOOM-1006 and BLOOM-1007 | [screen](screens/switch-3-customerB-after-switch.png) |

Typecheck: `apps/client-mobile` `tsc --noEmit` clean.

## Not checked

- The subscription gate case (newcomer then a subscriber) after the fix; same mechanism.
- Android (checked on the QA build).
