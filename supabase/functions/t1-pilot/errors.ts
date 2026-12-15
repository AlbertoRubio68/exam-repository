const statuses = new Map<string, number>([
  ["PILOT_ACCESS_REQUIRED", 403],
  ["ATTEMPT_NOT_FOUND", 404],
  ["QUESTION_NOT_FOUND", 404],
  ["INVALID_INPUT", 400],
  ["INVALID_SIZE", 400],
  ["UNKNOWN_ACTION", 400],
  ["ANSWER_REQUIRED", 400],
  ["ANSWER_LOCKED", 409],
  ["PRESENTATION_MISMATCH", 409],
  ["REVISION_CONFLICT", 409],
  ["ATTEMPT_UNAVAILABLE", 409],
  ["GUIDE_UNAVAILABLE", 409],
  ["CONSENT_REQUIRED", 409],
  ["INSUFFICIENT_QUESTIONS", 409],
  ["AVAILABILITY_CHANGED", 409],
  ["IDEMPOTENCY_CONFLICT", 409],
]);

export function publicError(
  { code, message }: { code: string; message: string },
) {
  const status = code === "P0001" && statuses.get(message);
  if (status) return { status, error: message };
  if (code === "22P02" || code === "22003") {
    return { status: 400, error: "INVALID_INPUT" };
  }
  return { status: 500, error: "INTERNAL_ERROR" };
}
