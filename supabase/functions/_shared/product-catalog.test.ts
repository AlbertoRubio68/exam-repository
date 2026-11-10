import {
  assertEquals,
  assertThrows,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { getCheckoutProduct } from "./product-catalog.ts";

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
