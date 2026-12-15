import {
  adminClient,
  handle,
  HttpError,
  jsonResponse,
  readBody,
  requiredString,
  requireUser,
} from "../_shared/http.ts";
import {
  SIGNED_PDF_URL_TTL_SECONDS,
  createSignedUrl,
  loadContent,
  studyPath,
} from "../_shared/exam-content.ts";

interface AttemptRow {
  id: string;
  user_id: string;
  exam_id: string;
  exam_version_id: string;
  status: "in_progress" | "submitted" | "expired";
}

Deno.serve((request) =>
  handle(request, async () => {
    const admin = adminClient();
    const user = await requireUser(request, admin);
    const body = await readBody(request);
    const attemptId = requiredString(body, "attemptId");
    const document = requiredString(body, "document");
    if (document !== "study" && document !== "questionnaire") {
      throw new HttpError(
        "El documento solicitado no es válido.",
        400,
        "INVALID_INPUT",
      );
    }

    const { data: attempt, error: attemptError } = await admin
      .from("exam_attempts")
      .select("id, user_id, exam_id, exam_version_id, status")
      .eq("id", attemptId)
      .eq("user_id", user.id)
      .maybeSingle<AttemptRow>();
    if (attemptError || !attempt) {
      throw new HttpError("El intento no existe.", 404, "ATTEMPT_NOT_FOUND");
    }

    const { data: version, error: versionError } = await admin
      .from("exam_versions")
      .select("content_path, pdf_path")
      .eq("id", attempt.exam_version_id)
      .eq("exam_id", attempt.exam_id)
      .eq("is_current", true)
      .maybeSingle<{ content_path: string; pdf_path: string | null }>();
    if (versionError || !version) {
      throw new HttpError(
        "El documento no está disponible.",
        404,
        "PDF_UNAVAILABLE",
      );
    }

    let path = version.pdf_path;
    if (document === "study") {
      const content = await loadContent(admin, version.content_path);
      path = studyPath(content, null);
    }
    if (!path) {
      throw new HttpError(
        "El documento no está disponible.",
        404,
        "PDF_UNAVAILABLE",
      );
    }

    const expiresIn = SIGNED_PDF_URL_TTL_SECONDS;
    const url = await createSignedUrl(admin, path, expiresIn);
    return jsonResponse({
      url,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
      document,
      attemptId: attempt.id,
    });
  }),
);
