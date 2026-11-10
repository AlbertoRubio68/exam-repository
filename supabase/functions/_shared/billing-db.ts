import type { BillingEffect } from "./event-effects.ts";
import { HttpError } from "./supabase.ts";

export interface BillingDatabase {
  from(table: string): any;
}

export async function findCustomerId(
  db: BillingDatabase,
  userId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from("stripe_customers")
    .select("stripe_customer_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error)
    throw new Error(`No se pudo leer el customer de Stripe: ${error.message}`);
  return typeof data?.stripe_customer_id === "string"
    ? data.stripe_customer_id
    : null;
}

export async function saveCustomer(
  db: BillingDatabase,
  userId: string,
  stripeCustomerId: string,
): Promise<void> {
  const { error } = await db
    .from("stripe_customers")
    .upsert(
      { user_id: userId, stripe_customer_id: stripeCustomerId },
      { onConflict: "user_id" },
    );
  if (error)
    throw new Error(
      `No se pudo guardar el customer de Stripe: ${error.message}`,
    );
}

export async function getOrCreateCustomer(
  db: BillingDatabase,
  gateway: {
    createCustomer(params: {
      email: string;
      userId: string;
    }): Promise<{ id: string }>;
  },
  userId: string,
  email: string,
): Promise<string> {
  const existing = await findCustomerId(db, userId);
  if (existing) return existing;

  const created = await gateway.createCustomer({ email, userId });
  try {
    await saveCustomer(db, userId, created.id);
    return created.id;
  } catch (error) {
    // Otro request puede haber creado el customer entre las dos lecturas. En
    // ese caso se reutiliza el registro persistido y no se expone un segundo ID.
    const concurrent = await findCustomerId(db, userId);
    if (concurrent) return concurrent;
    throw error;
  }
}

export async function applyBillingEffects(
  db: BillingDatabase,
  effects: BillingEffect[],
): Promise<void> {
  for (const effect of effects) {
    if (effect.type === "customer") {
      await saveCustomer(db, effect.userId, effect.stripeCustomerId);
      continue;
    }

    if (effect.type === "subscription.upsert") {
      const { error } = await db.from("stripe_subscriptions").upsert(
        {
          user_id: effect.userId,
          stripe_subscription_id: effect.stripeSubscriptionId,
          stripe_price_id: effect.stripePriceId,
          status: effect.status,
          current_period_end: effect.currentPeriodEnd,
        },
        { onConflict: "stripe_subscription_id" },
      );
      if (error)
        throw new Error(
          `No se pudo sincronizar la suscripción: ${error.message}`,
        );
      continue;
    }

    if (effect.type === "entitlement.grant") {
      const { error } = await db.from("entitlements").upsert(
        {
          user_id: effect.userId,
          exam_id: effect.productCode,
          source: effect.source,
          stripe_subscription_id: effect.stripeSubscriptionId ?? null,
          valid_until: effect.validUntil ?? null,
        },
        { onConflict: "user_id,exam_id" },
      );
      if (error)
        throw new Error(`No se pudo conceder el entitlement: ${error.message}`);
      continue;
    }

    if (effect.type === "entitlement.revoke") {
      const { error } = await db
        .from("entitlements")
        .delete()
        .eq("user_id", effect.userId)
        .eq("exam_id", effect.productCode)
        .eq("stripe_subscription_id", effect.stripeSubscriptionId);
      if (error)
        throw new Error(`No se pudo revocar el entitlement: ${error.message}`);
      continue;
    }

    const { error } = await db
      .from("stripe_subscriptions")
      .update({ status: "past_due" })
      .eq("stripe_subscription_id", effect.stripeSubscriptionId);
    if (error)
      throw new Error(`No se pudo marcar el pago fallido: ${error.message}`);
  }
}

export async function requireExistingCustomer(
  db: BillingDatabase,
  userId: string,
): Promise<string> {
  const customerId = await findCustomerId(db, userId);
  if (!customerId)
    throw new HttpError(
      404,
      "No existe una cuenta de facturación para este usuario.",
    );
  return customerId;
}
