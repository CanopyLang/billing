# Changelog

## Unreleased

- The Android module completes every call through the host runtime's `com.canopyhost.ModuleReply`
  (CONSOLIDATION W2-3); its own resolve helper is gone.
- Fix: the native `BillingModule` implements `onRuntimeShutdown`: a reload (or activity recreate)
  drops every `entitlementChanges` sink of the old runtime, so listeners no longer survive it. The
  cached entitlement is kept and primes the next runtime's first subscriber.
- The package is now the only copy of `BillingModule.{h,cpp}` (canopy/native's host copy is gone;
  the module is autolinked from `native/cpp`). Test: `tests/native/billing-module-test.cpp`.

- Docs: the `canopy.json` summary now describes the Android side correctly — the package's own
  native `BillingModule` (`billing/native`, autolinked by `canopy-native`), Play Billing v6 with a
  fake-store fallback — instead of "a host BillingModule (fake store now, Play Billing later)".
- `external/billing.js` header comment updated to match (same stale "FAKE store today" wording).
- Migration: none (docs only).
