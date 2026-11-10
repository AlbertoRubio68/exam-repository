import { applyBillingEffects } from "../_shared/billing-db.ts";
import { buildBillingEffects } from "../_shared/event-effects.ts";
import { isTestStripeEvent } from "../_shared/stripe-events.ts";
import {
  processIdempotently,
  type EventLedger,
} from "../_shared/idempotency.ts";
import { verifyStripeSignature } from "../_shared/stripe-signature.ts";
import {
  createAdminClient,
  errorResponse,
  jsonResponse,
  noContentResponse,
  requiredEnv,
} from "../_shared/supabase.ts";

class SupabaseEventLedger implements EventLedger {
  constructor(private readonly db: ReturnType<typeof createAdminClient>) {}

  async claim(
    eventId: string,
    type: string,
    payload: unknown,
  ): Promise<boolean> {
    const { data, error } = await this.db.rpc("claim_stripe_webhook_event", {
      p_event_id: eventId,
      p_type: type,
      p_payload: payload,
    });
    if (error)
      throw new Error(`No se pudo reclamar el evento Stripe: ${error.message}`);
    return data === true;
  }

  async markProcessed(eventId: string): Promise<void> {
    await this.updateStatus(eventId, "processed", new Date().toISOString());
  }

  async markIgnored(eventId: string): Promise<void> {
    await this.updateStatus(eventId, "ignored", new Date().toISOString());
  }

  async markFailed(eventId: string): Promise<void> {
    await this.updateStatus(eventId, "failed", null);
  }

  private async updateStatus(
    eventId: string,
    status: "processed" | "ignored" | "failed",
    processedAt: string | null,
  ): Promise<void> {
    const { error } = await this.db
      .from("stripe_webhook_events")
      .update({ status, processed_at: processedAt, claimed_at: null })
      .eq("stripe_event_id", eventId);
    if (error)
      throw new Error(
        `No se pudo actualizar el evento Stripe: ${error.message}`,
      );
  }
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return noContentResponse();
  if (request.method !== "POST")
    return jsonResponse({ error: "Método no permitido." }, 405);

  try {
    // Stripe exige verificar exactamente los bytes recibidos antes de parsear JSON.
    const rawBody = await request.text();
    const valid = await verifyStripeSignature(
      rawBody,
      request.headers.get("Stripe-Signature"),
      requiredEnv("STRIPE_WEBHOOK_SECRET"),
    );
    if (!valid) return jsonResponse({ error: "Firma Stripe no válida." }, 400);

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Cuerpo JSON no válido." }, 400);
    }
    if (!isTestStripeEvent(parsed)) {
      return jsonResponse({ error: "Evento Stripe no válido." }, 400);
    }

    const admin = createAdminClient();
    const result = await processIdempotently(
      { id: parsed.id, type: parsed.type, data: parsed.data },
      new SupabaseEventLedger(admin),
      async () => {
        const effects = buildBillingEffects(parsed);
        await applyBillingEffects(admin, effects);
        return effects.length > 0 ? "processed" : "ignored";
      },
    );
    return jsonResponse({
      received: true,
      duplicate: result.duplicate,
      status: result.status,
    });
  } catch (error) {
    // Un 5xx hace que Stripe reintente; un evento fallido queda reintentable en
    // el ledger y los duplicados ya procesados responden 200 sin repetir efectos.
    return errorResponse(error);
  }
});
