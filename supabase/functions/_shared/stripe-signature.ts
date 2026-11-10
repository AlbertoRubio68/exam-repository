const SIGNATURE_TOLERANCE_SECONDS = 300;

/** Comprueba Stripe-Signature sin alterar el cuerpo raw recibido. */
export async function verifyStripeSignature(
  payload: string,
  header: string | null,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!header || !secret) return false;
  const values = parseSignatureHeader(header);
  if (values.timestamp === null || values.signatures.length === 0) return false;
  if (Math.abs(nowSeconds - values.timestamp) > SIGNATURE_TOLERANCE_SECONDS)
    return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expected = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${values.timestamp}.${payload}`),
    ),
  );

  return values.signatures.some((candidate) =>
    constantTimeHexEquals(expected, candidate),
  );
}

function parseSignatureHeader(header: string): {
  timestamp: number | null;
  signatures: string[];
} {
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [name, value] = part.split("=", 2);
    if (name === "t" && /^\d+$/.test(value ?? "")) timestamp = Number(value);
    if (name === "v1" && /^[0-9a-f]+$/i.test(value ?? ""))
      signatures.push(value.toLowerCase());
  }
  return { timestamp, signatures };
}

function constantTimeHexEquals(
  expected: Uint8Array,
  candidate: string,
): boolean {
  if (candidate.length !== expected.length * 2) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    const byte = Number.parseInt(candidate.slice(index * 2, index * 2 + 2), 16);
    difference |= expected[index] ^ byte;
  }
  return difference === 0;
}
