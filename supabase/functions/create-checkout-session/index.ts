import {
  createAdminClient,
  errorResponse,
  isRecord,
  jsonResponse,
  noContentResponse,
  requireUser,
} from "../_shared/supabase.ts";
import { getOrCreateCustomer } from "../_shared/billing-db.ts";
import {
  assertPremiumPrice,
  getCheckoutProduct,
} from "../_shared/product-catalog.ts";
import { checkoutCancelUrl, checkoutSuccessUrl } from "../_shared/urls.ts";
import { createStripeGateway } from "../_shared/stripe.ts";

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return noContentResponse();
  if (request.method !== "POST") {
    return jsonResponse({ error: "Método no permitido." }, 405);
  }

  try {
    const admin = createAdminClient();
    const user = await requireUser(request, admin);
    const input: unknown = await request.json().catch(() => null);
    if (!isRecord(input)) {
      return jsonResponse({ error: "El cuerpo debe ser JSON." }, 400);
    }

    const product = getCheckoutProduct(input.productCode);
    const stripe = createStripeGateway();
    if (product.code === "premium") {
      assertPremiumPrice(await stripe.retrievePrice(product.priceId));
    }
    const customerId = await getOrCreateCustomer(
      admin,
      stripe,
      user.id,
      user.email ?? "",
    );
    const session = await stripe.createCheckoutSession({
      customerId,
      priceId: product.priceId,
      mode: product.mode,
      userId: user.id,
      productCode: product.code,
      successUrl: checkoutSuccessUrl(),
      cancelUrl: checkoutCancelUrl(),
    });
    if (!session.url) {
      throw new Error("Stripe no devolvió una URL de checkout.");
    }
    return jsonResponse({ sessionId: session.id, url: session.url });
  } catch (error) {
    return errorResponse(error);
  }
});
