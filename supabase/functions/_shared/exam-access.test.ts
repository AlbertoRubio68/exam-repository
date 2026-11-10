import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { requiresEntitlement } from "./exam-access.ts";

Deno.test("los exámenes gratuitos no requieren entitlement", () => {
  assertEquals(requiresEntitlement(0), false);
});

Deno.test("los exámenes de pago sí requieren entitlement", () => {
  assertEquals(requiresEntitlement(100), true);
});

Deno.test("un precio ausente no se interpreta como gratuito", () => {
  assertEquals(requiresEntitlement(null), true);
  assertEquals(requiresEntitlement(undefined), true);
});
