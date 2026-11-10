import { HttpError, requiredEnv } from "./supabase.ts";

export interface CheckoutProduct {
  priceId: string;
  mode: "payment" | "subscription";
}

/**
 * El precio nunca se acepta desde el navegador. La relación código → precio se
 * mantiene en una variable de entorno del proyecto Supabase.
 */
export function getCheckoutProduct(
  productCode: unknown,
): CheckoutProduct & { code: string } {
  if (
    typeof productCode !== "string" ||
    !/^[a-zA-Z0-9._-]{1,100}$/.test(productCode)
  ) {
    throw new HttpError(400, "productCode no válido.");
  }

  let catalog: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(requiredEnv("STRIPE_PRODUCT_CATALOG"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("object expected");
    catalog = parsed as Record<string, unknown>;
  } catch {
    throw new Error(
      "STRIPE_PRODUCT_CATALOG no contiene un catálogo JSON válido.",
    );
  }

  const product = catalog[productCode];
  if (!product || typeof product !== "object" || Array.isArray(product)) {
    throw new HttpError(404, "Producto no disponible.");
  }
  const priceId = (product as { priceId?: unknown }).priceId;
  const mode = (product as { mode?: unknown }).mode;
  if (
    typeof priceId !== "string" ||
    !/^price_[a-zA-Z0-9_]+$/.test(priceId) ||
    (mode !== "payment" && mode !== "subscription")
  ) {
    throw new Error(`Configuración Stripe inválida para ${productCode}.`);
  }
  return { code: productCode, priceId, mode };
}
