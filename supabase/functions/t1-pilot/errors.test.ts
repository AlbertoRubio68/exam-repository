import { publicError } from "./errors.ts";

Deno.test("only known application errors cross the SQL boundary", () => {
  for (
    const [code, message, status, expected] of [
      ["P0001", "ANSWER_LOCKED", 409, "ANSWER_LOCKED"],
      ["P0001", "PILOT_ACCESS_REQUIRED", 403, "PILOT_ACCESS_REQUIRED"],
      ["P0001", "GUIDE_UNAVAILABLE", 409, "GUIDE_UNAVAILABLE"],
      ["22P02", "invalid uuid: private", 400, "INVALID_INPUT"],
      ["P0001", "internal detail", 500, "INTERNAL_ERROR"],
      ["XX000", "ANSWER_LOCKED", 500, "INTERNAL_ERROR"],
      ["P0001", "constructor", 500, "INTERNAL_ERROR"],
    ] as const
  ) {
    const result = publicError({ code, message });
    if (result.status !== status || result.error !== expected) {
      throw new Error("unexpected mapping");
    }
  }
});
