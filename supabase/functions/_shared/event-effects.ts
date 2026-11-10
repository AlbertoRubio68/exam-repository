export interface StripeEventLike {
  type: string;
  data?: { object?: Record<string, unknown> };
}

export type BillingEffect =
  | { type: "customer"; userId: string; stripeCustomerId: string }
  | {
      type: "entitlement.grant";
      userId: string;
      productCode: string;
      source: "purchase" | "subscription";
      stripeSubscriptionId?: string;
      validUntil?: string | null;
    }
  | {
      type: "entitlement.revoke";
      userId: string;
      productCode: string;
      stripeSubscriptionId: string;
    }
  | {
      type: "subscription.upsert";
      userId: string;
      stripeSubscriptionId: string;
      stripePriceId: string | null;
      status: "active" | "past_due" | "canceled" | "incomplete";
      currentPeriodEnd: string | null;
    }
  | {
      type: "subscription.payment_failed";
      stripeCustomerId: string | null;
      stripeSubscriptionId: string;
    };

/** Construye efectos deterministas a partir de un evento validado de Stripe. */
export function buildBillingEffects(event: StripeEventLike): BillingEffect[] {
  const object = event.data?.object ?? {};
  const metadata = objectMetadata(object);
  const userId = metadata.user_id;
  const productCode = metadata.product_code ?? metadata.exam_id;
  const customerId = stringValue(object.customer);

  if (event.type === "checkout.session.completed") {
    const effects: BillingEffect[] = [];
    if (userId && customerId) {
      effects.push({ type: "customer", userId, stripeCustomerId: customerId });
    }
    const subscriptionId = stringValue(object.subscription);
    if (userId && productCode && object.payment_status === "paid") {
      effects.push({
        type: "entitlement.grant",
        userId,
        productCode,
        source: object.mode === "subscription" ? "subscription" : "purchase",
        ...(subscriptionId ? { stripeSubscriptionId: subscriptionId } : {}),
      });
    }
    return effects;
  }

  if (event.type.startsWith("customer.subscription.")) {
    const subscriptionId = stringValue(object.id);
    if (!userId || !subscriptionId) return [];

    const priceId = subscriptionPriceId(object);
    const status = normalizeSubscriptionStatus(stringValue(object.status));
    const periodEnd = unixSecondsToIso(object.current_period_end);
    const effects: BillingEffect[] = [
      {
        type: "subscription.upsert",
        userId,
        stripeSubscriptionId: subscriptionId,
        stripePriceId: priceId,
        status,
        currentPeriodEnd: periodEnd,
      },
    ];
    if (productCode && event.type === "customer.subscription.deleted") {
      effects.push({
        type: "entitlement.revoke",
        userId,
        productCode,
        stripeSubscriptionId: subscriptionId,
      });
    } else if (productCode && status === "active") {
      effects.push({
        type: "entitlement.grant",
        userId,
        productCode,
        source: "subscription",
        stripeSubscriptionId: subscriptionId,
        validUntil: periodEnd,
      });
    }
    return effects;
  }

  if (event.type === "invoice.payment_failed") {
    const subscriptionId = stringValue(object.subscription);
    if (!subscriptionId) return [];
    return [
      {
        type: "subscription.payment_failed",
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
      },
    ];
  }

  return [];
}

function objectMetadata(
  object: Record<string, unknown>,
): Record<string, string> {
  const metadata = object.metadata;
  if (!metadata || typeof metadata !== "object") return {};
  return Object.fromEntries(
    Object.entries(metadata).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function subscriptionPriceId(object: Record<string, unknown>): string | null {
  const items = object.items;
  if (!items || typeof items !== "object") return null;
  const data = (items as { data?: unknown }).data;
  if (!Array.isArray(data) || !data[0] || typeof data[0] !== "object")
    return null;
  const price = (data[0] as { price?: unknown }).price;
  if (!price || typeof price !== "object") return null;
  return stringValue((price as { id?: unknown }).id);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function unixSecondsToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return new Date(value * 1000).toISOString();
}

function normalizeSubscriptionStatus(
  status: string | null,
): "active" | "past_due" | "canceled" | "incomplete" {
  if (status === "trialing") return "active";
  if (status === "unpaid") return "past_due";
  if (status === "active" || status === "past_due" || status === "canceled")
    return status;
  return "incomplete";
}
