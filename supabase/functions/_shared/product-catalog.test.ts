import {
  assertEquals,
  assertThrows,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { assertPremiumPrice, getCheckoutProduct } from "./product-catalog.ts";

Deno.test("resuelve el productCode contra el catálogo server-side", () => {
  const previous = Deno.env.get("STRIPE_PRODUCT_CATALOG");
  Deno.env.set(
    "STRIPE_PRODUCT_CATALOG",
    JSON.stringify({
      premium: { priceId: "price_test_123", mode: "subscription" },
    }),
  );

  try {
    assertEquals(getCheckoutProduct("premium"), {
      code: "premium",
      priceId: "price_test_123",
      mode: "subscription",
    });
  } finally {
    if (previous === undefined) Deno.env.delete("STRIPE_PRODUCT_CATALOG");
    else Deno.env.set("STRIPE_PRODUCT_CATALOG", previous);
  }
});

Deno.test(
  "no acepta un priceId ni un producto proporcionados por el cliente",
  () => {
    const previous = Deno.env.get("STRIPE_PRODUCT_CATALOG");
    Deno.env.set(
      "STRIPE_PRODUCT_CATALOG",
      JSON.stringify({
        premium: { priceId: "price_test_123", mode: "subscription" },
      }),
    );

    try {
      assertThrows(() => getCheckoutProduct("price_test_123"), Error);
      assertThrows(() => getCheckoutProduct("missing-product"), Error);
    } finally {
      if (previous === undefined) Deno.env.delete("STRIPE_PRODUCT_CATALOG");
      else Deno.env.set("STRIPE_PRODUCT_CATALOG", previous);
    }
  },
);

Deno.test("premium exige EUR 30,00 mensuales en Stripe Test", () => {
  assertPremiumPrice({
    id: "price_test_premium_eur",
    active: true,
    livemode: false,
    currency: "eur",
    unit_amount: 3000,
    recurring: { interval: "month", interval_count: 1 },
  });
});

Deno.test("premium rechaza un Price de Stripe Test en USD", () => {
  assertThrows(
    () =>
      assertPremiumPrice({
        id: "price_test_premium_usd",
        active: true,
        livemode: false,
        currency: "usd",
        unit_amount: 3440,
        recurring: { interval: "month", interval_count: 1 },
      }),
    Error,
    "EUR 30,00",
  );
});

Deno.test("premium rechaza un Price live aunque tenga el importe correcto", () => {
  assertThrows(
    () =>
      assertPremiumPrice({
        id: "price_live_premium_eur",
        active: true,
        livemode: true,
        currency: "eur",
        unit_amount: 3000,
        recurring: { interval: "month", interval_count: 1 },
      }),
    Error,
    "EUR 30,00",
  );
});
