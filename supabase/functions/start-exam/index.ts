import {
  adminClient,
  handle,
  jsonResponse,
  readBody,
  requiredString,
  requireUser,
} from "../_shared/http.ts";
import { loadContent, publicContent } from "../_shared/exam-content.ts";
import { requiresEntitlement } from "../_shared/exam-access.ts";

Deno.serve((request) =>
  handle(request, async () => {
    const admin = adminClient();
    const user = await requireUser(request, admin);
    const body = await readBody(request);
    const examId = requiredString(body, "examId");

    const { data: catalog, error: catalogError } = await admin
      .from("exam_catalog")
      .select("id, title, duration_minutes, available, price_cents")
      .eq("id", examId)
      .eq("available", true)
      .maybeSingle();
    if (catalogError || !catalog) {
      return jsonResponse(
        {
          error: {
            code: "EXAM_NOT_FOUND",
            message: "El examen no está disponible.",
          },
        },
        404,
      );
    }

    // `price_cents = 0` is the explicit free-exam contract. Free exams still
    // require an authenticated user, but do not need a purchased entitlement.
    if (requiresEntitlement(catalog.price_cents)) {
      const { data: entitlement, error: entitlementError } = await admin
        .from("entitlements")
        .select("id")
        .eq("user_id", user.id)
        .eq("exam_id", examId)
        .lte("valid_from", new Date().toISOString())
        .or(`valid_until.is.null,valid_until.gt.${new Date().toISOString()}`)
        .maybeSingle();
      if (entitlementError || !entitlement) {
        return jsonResponse(
          {
            error: {
              code: "ENTITLEMENT_REQUIRED",
              message: "No tienes acceso a este examen.",
            },
          },
          403,
        );
      }
    }

    const { data: version, error: versionError } = await admin
      .from("exam_versions")
      .select("id, content_path, pdf_path")
      .eq("exam_id", examId)
      .eq("is_current", true)
      .maybeSingle();
    if (versionError || !version) {
      return jsonResponse(
        {
          error: {
            code: "EXAM_UNAVAILABLE",
            message: "El contenido aún no está publicado.",
          },
        },
        404,
      );
    }

    const content = await loadContent(admin, version.content_path);
    // PDF access is deliberately separate: get-pdf-url checks this attempt again
    // and issues a short-lived Storage URL only after authorization.
    const { data: attempt, error: attemptError } = await admin
      .from("exam_attempts")
      .insert({
        user_id: user.id,
        exam_id: examId,
        exam_version_id: version.id,
        status: "in_progress",
      })
      .select("id, started_at")
      .single();
    if (attemptError || !attempt) {
      throw new Error(attemptError?.message || "Could not create attempt");
    }

    const durationMinutes =
      typeof catalog.duration_minutes === "number"
        ? catalog.duration_minutes
        : 90;
    const expiresAt = new Date(
      new Date(attempt.started_at).getTime() + durationMinutes * 60_000,
    ).toISOString();
    return jsonResponse({
      attemptId: attempt.id,
      durationMinutes,
      expiresAt,
      exam: publicContent(content, examId, catalog.title, "", ""),
    });
  }),
);
