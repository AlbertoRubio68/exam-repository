import {
  adminClient,
  asNumber,
  handle,
  HttpError,
  jsonResponse,
  readBody,
  requiredString,
  requireUser,
} from "../_shared/http.ts";
import {
  ExamContentQuestion,
  findQuestion,
  loadContent,
  scoreForResult,
} from "../_shared/exam-content.ts";

interface AttemptRow {
  id: string;
  user_id: string;
  exam_id: string;
  exam_version_id: string;
  started_at: string;
  status: "in_progress" | "submitted" | "expired";
}

interface SubmittedAnswer {
  questionId: string;
  selectedOption: number | null;
}

interface StoredAnswer {
  question_id: string;
  selected_option: number | null;
}

function parseAnswers(value: unknown): SubmittedAnswer[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new HttpError("Las respuestas no son válidas.", 400, "INVALID_INPUT");
  }

  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new HttpError(
        "Las respuestas no son válidas.",
        400,
        "INVALID_INPUT",
      );
    }
    const record = item as Record<string, unknown>;
    if (
      typeof record.questionId !== "string" ||
      record.questionId.trim() === ""
    ) {
      throw new HttpError(
        "Falta el identificador de pregunta.",
        400,
        "INVALID_INPUT",
      );
    }
    const selectedOption =
      record.selectedOption === null ? null : asNumber(record.selectedOption);
    if (record.selectedOption !== null && selectedOption === null) {
      throw new HttpError(
        "La opción seleccionada no es válida.",
        400,
        "INVALID_INPUT",
      );
    }
    return { questionId: record.questionId.trim(), selectedOption };
  });
}

function isAnnulled(question: ExamContentQuestion): boolean {
  return question.annulled === true || question.correctAnswer === null;
}

function isExpired(startedAt: string, durationMinutes: number | null): boolean {
  const duration =
    durationMinutes && durationMinutes > 0 ? durationMinutes : 90;
  return Date.now() >= new Date(startedAt).getTime() + duration * 60_000;
}

Deno.serve((request) =>
  handle(request, async () => {
    const admin = adminClient();
    const user = await requireUser(request, admin);
    const body = await readBody(request);
    const attemptId = requiredString(body, "attemptId");
    const requestedAnswers = parseAnswers(body.answers);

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

    const [
      { data: version, error: versionError },
      { data: catalog, error: catalogError },
    ] = await Promise.all([
      admin
        .from("exam_versions")
        .select("content_path")
        .eq("id", attempt.exam_version_id)
        .eq("exam_id", attempt.exam_id)
        .maybeSingle<{ content_path: string }>(),
      admin
        .from("exam_catalog")
        .select("duration_minutes")
        .eq("id", attempt.exam_id)
        .maybeSingle<{ duration_minutes: number | null }>(),
    ]);
    if (versionError || !version) {
      throw new HttpError(
        "El contenido del examen no está disponible.",
        500,
        "CONTENT_UNAVAILABLE",
      );
    }
    if (catalogError) throw new Error(catalogError.message);

    const content = await loadContent(admin, version.content_path);
    const answers = new Map<string, number | null>();
    const persisted = await admin
      .from("exam_attempt_answers")
      .select("question_id, selected_option")
      .eq("attempt_id", attempt.id)
      .returns<StoredAnswer[]>();
    if (persisted.error) throw new Error(persisted.error.message);
    for (const answer of persisted.data ?? [])
      answers.set(answer.question_id, answer.selected_option);
    for (const answer of requestedAnswers)
      answers.set(answer.questionId, answer.selectedOption);

    const resultQuestions = (content.questions ?? []).map((question, index) => {
      const questionId = String(question.id);
      const selectedAnswer = answers.get(questionId) ?? null;
      if (
        selectedAnswer !== null &&
        (!Number.isInteger(selectedAnswer) ||
          selectedAnswer < 0 ||
          selectedAnswer >= question.options.length)
      ) {
        throw new HttpError(
          "Una respuesta no pertenece a su pregunta.",
          400,
          "INVALID_INPUT",
        );
      }
      const annulled = isAnnulled(question);
      const outcome = annulled
        ? "annulled"
        : selectedAnswer === null
          ? "blank"
          : selectedAnswer === question.correctAnswer
            ? "correct"
            : "incorrect";
      return {
        id: typeof question.id === "number" ? question.id : Number(question.id),
        index,
        question: question.question,
        options: question.options,
        selectedAnswer,
        correctAnswer: annulled ? null : (question.correctAnswer ?? null),
        outcome,
        pdfReference: question.pdfReference ?? {},
        studyReference: question.studyReference ?? {},
        explanation: question.explanation ?? "",
        _questionId: questionId,
        _isCorrect: outcome === "correct",
      };
    });

    const { error: answersError } = await admin
      .from("exam_attempt_answers")
      .upsert(
        resultQuestions.map((result) => ({
          attempt_id: attempt.id,
          question_id: result._questionId,
          selected_option: result.selectedAnswer,
          is_correct: result._isCorrect,
        })),
        { onConflict: "attempt_id,question_id" },
      );
    if (answersError) throw new Error(answersError.message);

    const correct = resultQuestions.filter(
      (result) => result.outcome === "correct",
    ).length;
    const incorrect = resultQuestions.filter(
      (result) => result.outcome === "incorrect",
    ).length;
    const blank = resultQuestions.filter(
      (result) => result.outcome === "blank",
    ).length;
    const annulled = resultQuestions.filter(
      (result) => result.outcome === "annulled",
    ).length;
    const computable = correct + incorrect + blank;
    const percentage = scoreForResult(correct, computable);
    const score = Math.round((percentage / 10) * 100) / 100;
    const expired = isExpired(
      attempt.started_at,
      catalog?.duration_minutes ?? null,
    );
    const status = expired ? "expired" : "submitted";
    const submittedAt = new Date().toISOString();

    const { data: updatedAttempt, error: updateError } = await admin
      .from("exam_attempts")
      .update({ status, submitted_at: submittedAt, score })
      .eq("id", attempt.id)
      .eq("user_id", user.id)
      .eq("status", "in_progress")
      .select("id")
      .maybeSingle<{ id: string }>();
    if (updateError) throw new Error(updateError.message);
    if (!updatedAttempt) {
      throw new HttpError("El intento ya está cerrado.", 409, "ATTEMPT_CLOSED");
    }

    const questions = resultQuestions.map(
      ({ _questionId: _id, _isCorrect: _correct, ...question }) => question,
    );
    return jsonResponse({
      total: questions.length,
      computable,
      correct,
      incorrect,
      blank,
      annulled,
      answered: correct + incorrect,
      percentage,
      score,
      questions,
      failedQuestions: questions.filter(
        (question) => question.outcome === "incorrect",
      ),
      blankQuestions: questions.filter(
        (question) => question.outcome === "blank",
      ),
      status,
      submittedAt,
    });
  }),
);
