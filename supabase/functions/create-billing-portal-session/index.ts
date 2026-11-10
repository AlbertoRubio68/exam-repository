import {
  createAdminClient,
  errorResponse,
  jsonResponse,
  noContentResponse,
  requireUser,
} from "../_shared/supabase.ts";
import { requireExistingCustomer } from "../_shared/billing-db.ts";
import { billingReturnUrl } from "../_shared/urls.ts";
import { createStripeGateway } from "../_shared/stripe.ts";

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return noContentResponse();
  if (request.method !== "POST")
    return jsonResponse({ error: "Método no permitido." }, 405);

  try {
    const admin = createAdminClient();
    const user = await requireUser(request, admin);
    const customerId = await requireExistingCustomer(admin, user.id);
    const session = await createStripeGateway().createBillingPortalSession({
      customerId,
      returnUrl: billingReturnUrl(),
    });
    return jsonResponse({ sessionId: session.id, url: session.url });
  } catch (error) {
    return errorResponse(error);
  }
});
