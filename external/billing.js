// canopy/billing — external FFI shim.
//
// IMPORTANT: src/Billing.can does NOT `foreign import` this file. Every native call it makes
// goes through `Native.Module` (canopy/native's external/native-module.js): the generic
// __canopy_call / __canopy_cancel ABI, module "Billing", methods getProducts / purchase /
// restore (one-shot Cmds via Native.Module.call) and entitlementChanges (a streaming Sub via
// Native.Module.callStreaming). The REAL work lives in the host module:
//   • Android: com.canopyhost.modules.BillingModule (billing/native, autolinked; Play Billing v6 with a fake-store fallback)
//   • iOS:     a future "Billing" NativeModule (StoreKit)
//
// So this file is a THIN companion, kept for two reasons:
//   1. It documents, in one place, the JSON wire shapes the host module must speak — the
//      contract the BillingModule.java <-> Billing.can pair agree on.
//   2. It provides the Node TEST-HARNESS mock so canopy/billing's pure logic + effect manager
//      can be exercised off-device (mirrors native-module.js's CommonJS export and image.js's
//      installMock). On Hermes `module` is undefined and this whole block is skipped — the
//      package behaves as if this file were absent.
//
// THE WIRE CONTRACT (host module "Billing"):
//   getProducts        args null|{}        -> {"products":[Product, ...]}
//   purchase           args {productId}    -> Purchase   (ALSO emits one entitlementChanges event)
//   restore            args null|{}        -> Entitlement
//   entitlementChanges args null|{}        -> STREAM of Entitlement events; terminal {"$done":true}
//
// where
//   Product     = {id, title, description, priceText, priceMicros:Int, currencyCode}
//   Entitlement = {isActive:Bool, productId}
//   Purchase    = {productId, transactionId, entitlement:Entitlement}
//
// ERROR PAYLOADS (errJson; native-module.js turns {code,message} into Native.Module.Error,
// and Billing.toBillingError re-reads the leading code token):
//   {"code":"user_cancelled"}   -> Billing.UserCancelled
//   {"code":"item_unavailable"} -> Billing.ItemUnavailable
//   {"code":"already_owned"}    -> Billing.AlreadyOwned
//   {"code":"rejected","message":...} -> Billing.StoreError (via NM.Rejected "rejected:...")
// Nothing binary ever crosses — billing is pure JSON.

// ----------------------------------------------------------------------------
// Node test-harness mock. Registers an in-memory "Billing" module on the same mock-native
// bus the canopy/native harness installs, so Billing.getProducts/purchase/restore resolve and
// entitlementChanges streams without a device. This is the FAKE store, in JS — it mirrors
// BillingModule.java exactly: one hardcoded lifetime-unlock product; purchase resolves a
// Purchase AND pushes an entitlementChanges event onto every live stream; restore returns the
// cached entitlement; the entitlement persists in a module-local variable (the JS analog of
// BillingModule's secure key/value store).
// ----------------------------------------------------------------------------

var BILLING_PRODUCT = {
    id: 'lifetime_unlock',
    title: 'Lifetime Unlock',
    description: 'Unlock every feature forever — one payment, no subscription.',
    priceText: '$4.99',
    priceMicros: 4990000,
    currencyCode: 'USD'
};

function _Billing_installMock(bus) {
    // `bus` is harness/mock-native-modules.js's registry: bus.register(name, handler) where
    // handler(method, args, resolve) and resolve(errJson, resultJson) mirrors __canopy_resolve.
    // For streaming, the harness keeps the row alive across multiple resolve('', eventJson)
    // calls until a terminal {"$done":true} — identical to native-module.js's streaming path.

    // The persisted entitlement (the fake store's "secure storage"). Survives within the
    // process; BillingModule.java persists the same shape in SharedPreferences/secure store.
    var entitlement = { isActive: false, productId: '' };

    // Live entitlementChanges stream sinks (each a resolve fn capturing one subscription).
    var streams = [];

    function emitEntitlement() {
        var json = JSON.stringify(entitlement);
        for (var i = 0; i < streams.length; i++) {
            try { streams[i]('', json); } catch (e) { /* drop a dead sink */ }
        }
    }

    bus.register('Billing', function (method, args, resolve) {
        try {
            switch (method) {
                case 'getProducts':
                    return resolve('', JSON.stringify({ products: [BILLING_PRODUCT] }));

                case 'purchase': {
                    var productId = (args && args.productId) || '';
                    if (productId !== BILLING_PRODUCT.id) {
                        return resolve(JSON.stringify({ code: 'item_unavailable', message: productId }), '');
                    }
                    if (entitlement.isActive) {
                        // Already owned: a real store rejects re-purchase; restore instead.
                        return resolve(JSON.stringify({ code: 'already_owned', message: productId }), '');
                    }
                    // Grant + persist + ACKNOWLEDGE (the fake store mirrors the acknowledge
                    // step real stores require to avoid auto-refund), then resolve the Purchase
                    // AND fire the entitlement stream so a Sub-subscribed app updates too.
                    entitlement = { isActive: true, productId: productId };
                    var purchase = {
                        productId: productId,
                        transactionId: 'fake-txn-' + Date.now(),
                        entitlement: entitlement
                    };
                    resolve('', JSON.stringify(purchase));
                    emitEntitlement();
                    return;
                }

                case 'restore':
                    // Re-emit on the stream too, so a UI that only listens stays in sync.
                    resolve('', JSON.stringify(entitlement));
                    emitEntitlement();
                    return;

                case 'entitlementChanges': {
                    // Register this stream sink; immediately emit the current entitlement so a
                    // fresh subscriber gets the lock state without waiting for a change.
                    streams.push(resolve);
                    resolve('', JSON.stringify(entitlement));
                    return;
                }

                default:
                    return resolve(JSON.stringify({ code: 'module_not_found', message: 'Billing.' + method }), '');
            }
        } catch (e) {
            return resolve(JSON.stringify({ code: 'rejected', message: String(e) }), '');
        }
    });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { installMock: _Billing_installMock, product: BILLING_PRODUCT };
}
