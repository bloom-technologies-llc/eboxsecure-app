# Evidence for 011a820: dark status bar on Android only

**What changed:** `apps/client-mobile/app/_layout.tsx`: `<StatusBar style="dark" />` now renders only on Android. In 5f4f7d7 it made the iOS status bar black on black above page-sheet pop-ups; bloom-verifier found this. On Android nothing changes, so the 5f4f7d7 Android evidence (EAS build 7) still applies.

**Environment:** iPhone 16 Pro simulator, development build, this commit's JS served by Metro in production mode against QA, signed in as QA customer A. Typecheck clean.

| Check | Result | Evidence |
|---|---|---|
| iOS: status bar readable above the Share Order pop-up (white on the black page-sheet backdrop) | PASS | [screen](screens/ios-share-order-modal-status-bar-visible.png) |
| iOS: status bar readable on the main screens (dark on white) | PASS | [screen](screens/ios-orders-status-bar.png) |

## Not checked

- The installed iOS QA build (EAS build 93 from this commit is building, then goes to TestFlight).
- Add Trusted Contact on iOS after this commit. It uses the same page-sheet presentation as Share Order, so it should behave the same.
