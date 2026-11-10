import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { processIdempotently } from "./idempotency.ts";

Deno.test("ignora una segunda entrega de un evento ya procesado", async () => {
  const records = new Map<string, "failed" | "processed" | "ignored">();
  let handled = 0;
  const ledger = {
    async claim(eventId: string) {
      if (records.has(eventId)) {
        return false;
      }
      records.set(eventId, "failed");
      return true;
    },
    async markProcessed(eventId: string) {
      records.set(eventId, "processed");
    },
    async markIgnored(eventId: string) {
      records.set(eventId, "ignored");
    },
    async markFailed(eventId: string) {
      records.set(eventId, "failed");
    },
  };
  const event = { id: "evt_test_123", type: "checkout.session.completed" };

  assertEquals(
    await processIdempotently(event, ledger, async () => {
      handled += 1;
      return "processed" as const;
    }),
    { duplicate: false, status: "processed" },
  );
  assertEquals(
    await processIdempotently(event, ledger, async () => {
      handled += 1;
      return "processed" as const;
    }),
    { duplicate: true, status: "processed" },
  );
  assertEquals(handled, 1);
});

Deno.test("deja reintentar tras un fallo del handler", async () => {
  const records = new Map<string, "failed" | "processed" | "ignored">();
  let attempt = 0;
  const ledger = {
    async claim(eventId: string) {
      if (records.get(eventId) === "processed") return false;
      records.set(eventId, "failed");
      return true;
    },
    async markProcessed(eventId: string) {
      records.set(eventId, "processed");
    },
    async markIgnored(eventId: string) {
      records.set(eventId, "ignored");
    },
    async markFailed(eventId: string) {
      records.set(eventId, "failed");
    },
  };
  const event = { id: "evt_test_retry", type: "checkout.session.completed" };

  let failed = false;
  try {
    await processIdempotently(event, ledger, async () => {
      attempt += 1;
      throw new Error("database unavailable");
    });
  } catch {
    failed = true;
  }
  assertEquals(failed, true);
  assertEquals(
    await processIdempotently(event, ledger, async () => {
      attempt += 1;
      return "ignored" as const;
    }),
    { duplicate: false, status: "ignored" },
  );
  assertEquals(attempt, 2);
});
