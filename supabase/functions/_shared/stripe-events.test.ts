import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isTestStripeEvent } from "./stripe-events.ts";

Deno.test("acepta eventos de Stripe Test y rechaza eventos live", () => {
  assertEquals(
    isTestStripeEvent({
      id: "evt_test_123",
      type: "checkout.session.completed",
      livemode: false,
    }),
    true,
  );
  assertEquals(
    isTestStripeEvent({
      id: "evt_live_123",
      type: "checkout.session.completed",
      livemode: true,
    }),
    false,
  );
  assertEquals(
    isTestStripeEvent({ id: "", type: "checkout.session.completed" }),
    false,
  );
  assertEquals(isTestStripeEvent({ id: "evt_test_123" }), false);
  assertEquals(
    isTestStripeEvent({
      id: "evt_test_123",
      type: "checkout.session.completed",
    }),
    false,
  );
});
