import {
  adminClient,
  handle,
  HttpError,
  jsonResponse,
  readBody,
  requiredString,
  requireUser,
  asNumber,
} from "../_shared/http.ts";
import { findQuestion, loadContent } from "../_shared/exam-content.ts";

interface AttemptRow {
  id: string;
  user_id: string;
  exam_id: string;
  exam_version_id: string;
  started_at: string;
  status: "in_progress" | "submitted" | "expired";
}

Deno.serve((request) =>
  handle(request, async () => {
    const admin = adminClient();
    const user = await requireUser(request, admin);
    const body = await readBody(request);
    const attemptId = requiredString(body, "attemptId");
    const questionId = requiredString(body, "questionId");
    const selectedOption =
      body.selectedOption === null ? null : asNumber(body.selectedOption);

    if (body.selectedOption !== null && selectedOption === null) {
      throw new HttpError(
        "La opción seleccionada no es válida.",
        400,
        "INVALID_INPUT",
      );
    }

    const { data: attempt, error: attemptError } = await admin
      .from("exam_attempts")
      .select("id, user_id, exam_id, exam_version_id, started_at, status")
      .eq("id", attemptId)
      .eq("user_id", user.id)
      .maybeSingle<AttemptRow>();
    if (attemptError || !attempt) {
      throw new HttpError("El intento no existe.", 404, "ATTEMPT_NOT_FOUND");
    }
    if (attempt.status !== "in_progress") {
      throw new HttpError("El intento ya está cerrado.", 409, "ATTEMPT_CLOSED");
    }

    const { data: version, error: versionError } = await admin
      .from("exam_versions")
      .select("content_path")
      .eq("id", attempt.exam_version_id)
      .eq("exam_id", attempt.exam_id)
      .maybeSingle<{ content_path: string }>();
    if (versionError || !version) {
      throw new HttpError(
        "El contenido del examen no está disponible.",
        500,
        "CONTENT_UNAVAILABLE",
      );
    }

    const content = await loadContent(admin, version.content_path);
    const question = findQuestion(content, questionId);
    if (
      selectedOption !== null &&
      (selectedOption < 0 || selectedOption >= question.options.length)
    ) {
      throw new HttpError(
        "La opción seleccionada no pertenece a la pregunta.",
        400,
        "INVALID_INPUT",
      );
    }

    const { error: answerError } = await admin
      .from("exam_attempt_answers")
      .upsert(
        {
          attempt_id: attempt.id,
          question_id: questionId,
          selected_option: selectedOption,
          // Correctness is only populated by submit-exam after the attempt is closed.
          is_correct: null,
        },
        { onConflict: "attempt_id,question_id" },
      );
    if (answerError) {
      throw new Error(answerError.message);
    }

    return jsonResponse({ saved: true });
  }),
);
