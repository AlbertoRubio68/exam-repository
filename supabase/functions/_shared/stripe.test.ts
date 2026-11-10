import {
  assertEquals,
  assertThrows,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createStripeGateway } from "./stripe.ts";

Deno.test("rechaza claves Stripe live en las Edge Functions de Test", () => {
  assertThrows(
    () => createStripeGateway("sk_live_never_use"),
    Error,
    "clave sk_test_",
  );
});

Deno.test("crea el checkout enviando solo el precio server-side", async () => {
  const originalFetch = globalThis.fetch;
  let request: Request | undefined;
  globalThis.fetch = async (input, init) => {
    request = new Request(input, init);
    return Response.json({ id: "cs_test_123", url: "https://checkout.test" });
  };

  try {
    const session = await createStripeGateway(
      "sk_test_secret",
    ).createCheckoutSession({
      customerId: "cus_test_123",
      priceId: "price_test_123",
      mode: "payment",
      userId: "user-1",
      productCode: "mock-exam",
      successUrl: "https://app.test/billing/success",
      cancelUrl: "https://app.test/billing/cancel",
    });

    assertEquals(session, { id: "cs_test_123", url: "https://checkout.test" });
    assertEquals(request?.url, "https://api.stripe.com/v1/checkout/sessions");
    assertEquals(
      request?.headers.get("authorization"),
      "Bearer sk_test_secret",
    );
    const body = await request?.text();
    assertEquals(body?.includes("price_test_123"), true);
    assertEquals(body?.includes("mock-exam"), true);
    assertEquals(body?.includes("amount"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
