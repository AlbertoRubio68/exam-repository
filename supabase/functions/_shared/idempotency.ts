export interface EventLedger {
  claim(eventId: string, type: string, payload: unknown): Promise<boolean>;
  markProcessed(eventId: string): Promise<void>;
  markIgnored(eventId: string): Promise<void>;
  markFailed(eventId: string): Promise<void>;
}

export type EventProcessingStatus = "processed" | "ignored";

/**
 * Ejecuta el handler una sola vez. Los fallos quedan marcados para permitir el
 * reintento legítimo que Stripe realiza cuando recibe un 5xx.
 */
export async function processIdempotently<T extends EventProcessingStatus>(
  event: { id: string; type: string; data?: unknown },
  ledger: EventLedger,
  handler: () => Promise<T>,
): Promise<{ duplicate: boolean; status: T }> {
  const claimed = await ledger.claim(event.id, event.type, event.data ?? null);
  if (!claimed) {
    return { duplicate: true, status: "processed" as T };
  }

  try {
    const status = await handler();
    if (status === "processed") {
      await ledger.markProcessed(event.id);
    } else {
      await ledger.markIgnored(event.id);
    }
    return { duplicate: false, status };
  } catch (error) {
    await ledger.markFailed(event.id);
    throw error;
  }
}
