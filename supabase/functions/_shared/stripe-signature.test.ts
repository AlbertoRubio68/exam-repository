import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { verifyStripeSignature } from "./stripe-signature.ts";

Deno.test("verifica la firma Stripe sobre el cuerpo raw", async () => {
  const payload = '{"id":"evt_test_123"}';
  const secret = "whsec_test_secret";
  const timestamp = 1_800_000_000;
  const signedPayload = `${timestamp}.${payload}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = Array.from(
    new Uint8Array(
      await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(signedPayload),
      ),
    ),
  )
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  assertEquals(
    await verifyStripeSignature(
      payload,
      `t=${timestamp},v1=${signature}`,
      secret,
      timestamp,
    ),
    true,
  );
  assertEquals(
    await verifyStripeSignature(
      payload,
      `t=${timestamp},v1=invalid`,
      secret,
      timestamp,
    ),
    false,
  );
});
