import { requiredEnv } from "./supabase.ts";

export function appUrl(): string {
  const value = requiredEnv("APP_URL").replace(/\/$/, "");
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("APP_URL no contiene una URL válida.");
  }
  if (
    parsed.protocol !== "https:" &&
    parsed.hostname !== "localhost" &&
    parsed.hostname !== "127.0.0.1"
  ) {
    throw new Error("APP_URL debe usar HTTPS fuera de desarrollo local.");
  }
  return value;
}

export function checkoutSuccessUrl(): string {
  return `${appUrl()}/billing/success?session_id={CHECKOUT_SESSION_ID}`;
}

export function checkoutCancelUrl(): string {
  return `${appUrl()}/billing/cancel`;
}

export function billingReturnUrl(): string {
  return `${appUrl()}/billing`;
}
