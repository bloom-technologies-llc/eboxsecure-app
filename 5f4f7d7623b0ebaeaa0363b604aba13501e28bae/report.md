# Evidence for 5f4f7d7: customer app on Android

**What changed (apps/client-mobile):**
- Android Back closes the QR code sheet instead of leaving the app.
- `<StatusBar style="dark" />` in the root layout.
- The sign-in, forgot-password, two-factor, manage-security and add-phone screens use the `SafeAreaView` from `react-native-safe-area-context`.
- The Share Order and Add Trusted Contact pop-ups get top and bottom safe-area padding on Android.

**Where the findings came from:** the Android pass of the QA release APK (EAS build versionCode 6) on a Pixel 8 emulator (Android 15) against QA. Every M1–M10 and S1–S3 check passed; those screenshots are in the client evidence folder (`qa-evidence-final/android/`). bloom-triage marked three findings FIX: Back on the QR sheet, headers under the status bar, and invisible status bar icons. Everything else was marked NOT WORTH IT:
- the QR "Close" button partly under the navigation bar;
- a QR code shown for in-transit orders (the server refuses that pickup);
- removing a favourite clears Primary (by design);
- six polish items.

**How it was verified:** an independent bloom-verifier pass.
- Android: EAS QA APK f78cd4a7 (versionCode 7, built from this commit) on the emulator.
- iOS: this commit's JS served by Metro to the iPhone 16 Pro development build.
- Both against QA, signed in as QA customer A.

| Check | Result | Evidence |
|---|---|---|
| Android: dark status bar icons on light screens | PASS | [launch](screens/android-01-launch.png), [orders](screens/android-03-orders.png) |
| Android: sign-in, forgot-password, Manage Security, Add Phone clear of the status bar | PASS | [forgot](screens/android-02-forgot-password.png), [security](screens/android-13-manage-security.png), [phone](screens/android-14-add-phone.png) |
| Android: Share Order pop-up clear of both bars | PASS | [screen](screens/android-12-share-order-modal.png) |
| Android: Add Trusted Contact clear of both bars, including the confirm step | PASS | [form](screens/android-15-add-trusted-contact-modal.png), [confirm](screens/android-17-add-contact-confirm-step.png) |
| Android: Back closes the QR sheet and the app stays open | PASS | [open](screens/android-04-qr-sheet-open.png), [after Back](screens/android-05-after-back-sheet-closed.png) |
| Android: Back works normally after closing by button, by swipe, and with an order opened underneath | PASS | [button](screens/android-06-profile-back-goes-to-orders.png), [swipe](screens/android-11-after-swipe-back-navigates.png), [underneath](screens/android-09-edge-back-on-detail-closes-sheet.png) |
| iOS: main screens, sign-in, forgot password, Manage Security, Add Phone, QR sheet | PASS | [orders](screens/ios-01-orders-signed-in.png), [sign-in](screens/ios-08-sign-in.png), [forgot](screens/ios-09-forgot-password.png), [security](screens/ios-02-manage-security.png), [qr](screens/ios-06-qr-sheet-open.png) |
| iOS: status bar readable above the pop-ups | **FAIL**: black on black above Share Order and Add Trusted Contact. Fixed in 011a820 | [share](screens/ios-05-share-order-modal.png), [crop](screens/ios-04a-crop-modal-status-bar-invisible.png) |

## Findings

- **iOS status bar above pop-ups:** a regression, fixed in 011a820, which forces dark icons on Android only.
- **iOS sign-in screen:** the padding now applies, so the fields are about 24pt narrower on each side. Nothing is cut off, and it's cosmetic. Left as is.

## Not checked

- The two-factor code screen (no test account has two-factor turned on).
- The Android keyboard inside Add Trusted Contact (the keyboard didn't appear in the emulator screenshot).
