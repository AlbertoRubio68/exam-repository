import type { StripePrice } from "./product-catalog.ts";

export interface StripeGateway {
  createCustomer(params: {
    email: string;
    userId: string;
  }): Promise<{ id: string }>;
  createCheckoutSession(params: {
    customerId: string;
    priceId: string;
    mode: "payment" | "subscription";
    userId: string;
    productCode: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<{ id: string; url: string | null }>;
  retrievePrice(priceId: string): Promise<StripePrice>;
  createBillingPortalSession(params: {
    customerId: string;
    returnUrl: string;
  }): Promise<{ id: string; url: string }>;
}

export class StripeApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
  }
}

interface StripeResponse {
  id: string;
  url?: string | null;
  error?: { type?: string; code?: string; message?: string };
}

export function createStripeGateway(
  secret = requiredEnv("STRIPE_SECRET_KEY"),
): StripeGateway {
  assertTestModeSecret(secret);
  return {
    createCustomer: (params) =>
      stripeRequest<{ id: string }>(
        "customers",
        {
          email: params.email,
          "metadata[user_id]": params.userId,
        },
        secret,
      ),
    createCheckoutSession: (params) =>
      stripeRequest<{ id: string; url: string | null }>(
        "checkout/sessions",
        {
          mode: params.mode,
          customer: params.customerId,
          "line_items[0][price]": params.priceId,
          "line_items[0][quantity]": "1",
          "adaptive_pricing[enabled]": "false",
          success_url: params.successUrl,
          cancel_url: params.cancelUrl,
          client_reference_id: params.userId,
          "metadata[user_id]": params.userId,
          "metadata[product_code]": params.productCode,
          ...(params.mode === "subscription"
            ? {
              "subscription_data[metadata][user_id]": params.userId,
              "subscription_data[metadata][product_code]": params.productCode,
            }
            : {
              "payment_intent_data[metadata][user_id]": params.userId,
              "payment_intent_data[metadata][product_code]": params.productCode,
            }),
        },
        secret,
      ),
    retrievePrice: (priceId) =>
      stripeRequest<StripePrice>(
        `prices/${encodeURIComponent(priceId)}`,
        {},
        secret,
        "GET",
      ),
    createBillingPortalSession: (params) =>
      stripeRequest<{ id: string; url: string }>(
        "billing_portal/sessions",
        {
          customer: params.customerId,
          return_url: params.returnUrl,
        },
        secret,
      ),
  };
}

async function stripeRequest<T extends StripeResponse>(
  path: string,
  params: Record<string, string>,
  secret: string,
  method: "GET" | "POST" = "POST",
): Promise<T> {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    ...(method === "POST" ? { body: new URLSearchParams(params) } : {}),
  });
  const payload = (await response.json()) as T;
  if (!response.ok) {
    throw new StripeApiError(
      response.status,
      payload.error?.code ?? payload.error?.type ?? null,
      payload.error?.message ?? "Stripe ha rechazado la operación.",
    );
  }
  return payload;
}

function assertTestModeSecret(secret: string): void {
  if (!/^sk_test_[A-Za-z0-9]+$/.test(secret)) {
    throw new Error(
      "Stripe debe configurarse con una clave sk_test_ en este proyecto.",
    );
  }
}

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Falta la variable de entorno ${name}.`);
  return value;
}
