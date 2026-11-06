// billing-module-test.cpp — device-free proof of BillingModule's stream lifetime: a subscriber is
// primed with the cached entitlement, emit reaches every live sink, cancel drops one, and a runtime
// shutdown drops them all (no listener survives a reload) while the cache primes the next runtime.
//
// Off Android, BillingModule.cpp compiles without JNI (the one-shots are __ANDROID__-only), so this
// links only the module and the host's CanopyModules.h interface:
//   c++ -std=c++17 -I billing/native/cpp -I native/host/shared/cpp -I native/host/shared/third_party/jsi
//       billing/native/cpp/BillingModule.cpp billing/tests/native/billing-module-test.cpp -o /tmp/bmt
// (canopy/native scripts/ci-test.sh runs it.)
#include "BillingModule.h"

#include <cstdio>
#include <string>
#include <vector>

using namespace canopy;

static int failures = 0;
static void check(bool cond, const char* what) {
  std::printf("  %s %s\n", cond ? "ok  " : "FAIL", what);
  if (!cond) { ++failures; }
}

struct Sub {
  std::vector<std::string> events;
  CallContext ctx(const std::string& callId) {
    CallContext c;
    c.module = "Billing";
    c.method = "entitlementChanges";
    c.argsJson = "{}";
    c.callId = callId;
    c.complete = [this](std::string, std::string result) { events.push_back(result); };
    return c;
  }
};

int main() {
  std::printf("billing-module-test\n");
  BillingModule m;
  const std::string locked = R"({"isActive":false,"productId":null})";
  const std::string active = R"({"isActive":true,"productId":"pro"})";

  Sub a;
  auto ca = a.ctx("1");
  check(m.invoke(ca), "entitlementChanges is accepted");
  check(a.events.empty(), "no prime before the store has emitted");
  m.emit(locked);
  check(a.events.size() == 1 && a.events[0] == locked, "emit reaches a live subscriber");

  Sub b;
  auto cb = b.ctx("2");
  m.invoke(cb);
  check(b.events.size() == 1 && b.events[0] == locked, "a new subscriber is primed with the cache");
  check(m.subscriberCount() == 2, "two live subscribers");

  m.cancel("1");
  m.emit(active);
  check(a.events.size() == 1, "a cancelled subscriber gets nothing more");
  check(b.events.size() == 2 && b.events[1] == active, "the other one still does");

  // Reload: the runtime that subscribed goes away.
  m.onRuntimeShutdown();
  check(m.subscriberCount() == 0, "runtime shutdown drops every subscriber");
  m.emit(locked);
  check(b.events.size() == 2, "no event reaches a subscriber of the old runtime");

  Sub c;
  auto cc = c.ctx("1");  // the next runtime reuses call ids
  m.invoke(cc);
  check(c.events.size() == 1 && c.events[0] == locked, "the next runtime's subscriber is primed with the cache");
  check(m.subscriberCount() == 1, "only the new runtime's subscriber is live");

  CallContext unknown = c.ctx("9");
  unknown.method = "nope";
  check(!m.invoke(unknown), "an unknown method is refused");

  std::printf(failures == 0 ? "billing-module-test: all ok\n" : "billing-module-test: %d failure(s)\n", failures);
  return failures == 0 ? 0 : 1;
}
