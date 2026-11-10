import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildBillingEffects } from "./event-effects.ts";

Deno.test("concede entitlement tras un checkout pagado", () => {
  const effects = buildBillingEffects({
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_123",
        customer: "cus_test_123",
        payment_status: "paid",
        mode: "subscription",
        subscription: "sub_test_123",
        metadata: { user_id: "user-1", product_code: "premium" },
      },
    },
  });

  assertEquals(effects, [
    {
      type: "customer",
      userId: "user-1",
      stripeCustomerId: "cus_test_123",
    },
    {
      type: "entitlement.grant",
      userId: "user-1",
      productCode: "premium",
      source: "subscription",
      stripeSubscriptionId: "sub_test_123",
    },
  ]);
});

Deno.test("concede entitlement tras un pago único completado", () => {
  const effects = buildBillingEffects({
    type: "checkout.session.completed",
    data: {
      object: {
        customer: "cus_test_one_time",
        payment_status: "paid",
        mode: "payment",
        metadata: { user_id: "user-1", product_code: "mock-exam" },
      },
    },
  });

  assertEquals(effects, [
    {
      type: "customer",
      userId: "user-1",
      stripeCustomerId: "cus_test_one_time",
    },
    {
      type: "entitlement.grant",
      userId: "user-1",
      productCode: "mock-exam",
      source: "purchase",
    },
  ]);
});

Deno.test("no concede acceso a un checkout no pagado", () => {
  const effects = buildBillingEffects({
    type: "checkout.session.completed",
    data: {
      object: {
        payment_status: "unpaid",
        mode: "subscription",
        metadata: { user_id: "user-1", product_code: "premium" },
      },
    },
  });

  assertEquals(effects, []);
});

Deno.test("revoca el entitlement al cancelar una suscripción", () => {
  const effects = buildBillingEffects({
    type: "customer.subscription.deleted",
    data: {
      object: {
        id: "sub_test_123",
        customer: "cus_test_123",
        status: "canceled",
        metadata: { user_id: "user-1", product_code: "premium" },
        items: { data: [{ price: { id: "price_test_123" } }] },
      },
    },
  });

  assertEquals(effects, [
    {
      type: "subscription.upsert",
      userId: "user-1",
      stripeSubscriptionId: "sub_test_123",
      stripePriceId: "price_test_123",
      status: "canceled",
      currentPeriodEnd: null,
    },
    {
      type: "entitlement.revoke",
      userId: "user-1",
      productCode: "premium",
      stripeSubscriptionId: "sub_test_123",
    },
  ]);
});

Deno.test("marca past_due cuando falla el pago de una factura", () => {
  const effects = buildBillingEffects({
    type: "invoice.payment_failed",
    data: {
      object: {
        id: "in_test_123",
        customer: "cus_test_123",
        subscription: "sub_test_123",
      },
    },
  });

  assertEquals(effects, [
    {
      type: "subscription.payment_failed",
      stripeCustomerId: "cus_test_123",
      stripeSubscriptionId: "sub_test_123",
    },
  ]);
});
