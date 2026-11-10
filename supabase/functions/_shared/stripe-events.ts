import type { StripeEventLike } from "./event-effects.ts";

export interface StripeEvent extends StripeEventLike {
  id: string;
  type: string;
  livemode?: boolean;
}

/** Valida la envoltura mínima y procesa únicamente eventos Stripe Test. */
export function isTestStripeEvent(value: unknown): value is StripeEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const event = value as Record<string, unknown>;
  return (
    typeof event.id === "string" &&
    event.id.length > 0 &&
    typeof event.type === "string" &&
    event.type.length > 0 &&
    event.livemode === false
  );
}
