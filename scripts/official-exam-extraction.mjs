const QUESTION_START = /^(\d{1,3})\.\s*(.*)$/;
const OPTION_START = /^([A-Da-d])[.)]\s*(.*)$/;
const PAGE_HEADER = /^\d{1,3}\/\d{1,3}$/;
const ANSWER_LETTERS = new Set(["A", "B", "C", "D"]);

function linesForPage(text) {
  let questionStarted = false;
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => {
      if (!line || PAGE_HEADER.test(line) || /^\d{1,3}$/.test(line)) return false;
      if (QUESTION_START.test(line)) questionStarted = true;
      if (
        !questionStarted &&
        /^(Generalitat de Catalunya|Departament d[’']|Ramaderia, Pesca i Alimentació|Alimentació i Agenda Rural|QÜESTIONARI DE|CONEIXEMENTS|Model [A-C]|Torn de lliure accés|Prova:|Exercici:)/i.test(
          line,
        )
      ) {
        return false;
      }
      return !/^(PREGUNTES DE|RESERVA|Convocatòria:)/i.test(line);
    });
}

/** Extrae enunciados y opciones preservando la página física del cuestionario. */
export function parseQuestions(pagesDocument) {
  const questions = [];
  let current;
  let currentOptionIndex = -1;

  for (const pageDocument of pagesDocument?.pages ?? []) {
    const page = Number(pageDocument.page);
    for (const line of linesForPage(pageDocument.text)) {
      const questionMatch = line.match(QUESTION_START);
      if (questionMatch) {
        current = {
          id: Number(questionMatch[1]),
          page,
          question: questionMatch[2].trim(),
          options: [],
        };
        currentOptionIndex = -1;
        questions.push(current);
        continue;
      }

      const optionMatch = line.match(OPTION_START);
      if (optionMatch && current) {
        currentOptionIndex = current.options.length;
        current.options.push(optionMatch[2].trim());
        continue;
      }

      if (currentOptionIndex >= 0)
        current.options[currentOptionIndex] += ` ${line}`;
      else if (current) current.question += ` ${line}`;
    }
  }

  return questions;
}

function addAnswer(answers, id, letter, page, suffix = "") {
  if (!Number.isInteger(id) || id < 1 || id > 88) return;
  const normalizedLetter = String(letter).toUpperCase();
  if (!ANSWER_LETTERS.has(normalizedLetter)) return;
  // The correction PDF repeats numbering for reserve questions after the main
  // 1..80 block. Keep the first occurrence, which is the scored question.
  if (answers.has(id)) return;
  answers.set(id, {
    letter: normalizedLetter,
    annulled: /anul·l|anul·lada|anulada/i.test(suffix),
    page,
  });
}

/**
 * Lee plantillas Model A en sus tres formatos oficiales: columna simple,
 * columnas A/B y columnas A/B/C. Las preguntas de reserva se conservan en el
 * mapa para permitir auditoría, pero el generador solo consume 1..80.
 */
export function parseCorrections(pagesDocument) {
  const answers = new Map();

  for (const pageDocument of pagesDocument?.pages ?? []) {
    const page = Number(pageDocument.page);
    for (const line of linesForPage(pageDocument.text)) {
      let match = line.match(/^\s*(\d{1,3})\.?\s*([A-Da-d])\)\s*(.*)$/);
      if (match) {
        addAnswer(answers, Number(match[1]), match[2], page, match[3]);
        continue;
      }

      match = line.match(/^\s*(\d{1,3})\s+([A-Da-d])\s+\d{1,3}\s+[A-Da-d](?:\s+\d{1,3}\s+[A-Da-d])?\s*(.*)$/);
      if (match) addAnswer(answers, Number(match[1]), match[2], page, match[3]);
    }
  }

  return answers;
}

function assertCondition(condition, message) {
  if (!condition) throw new Error(message);
}

/** Valida los invariantes que impiden publicar una extracción incompleta. */
export function validateExam({
  questions,
  answers,
  expectedQuestionCount = 80,
  references,
}) {
  assertCondition(
    Array.isArray(questions) && questions.length === expectedQuestionCount,
    `Se esperaban ${expectedQuestionCount} preguntas y se obtuvieron ${questions?.length ?? 0}`,
  );

  const ids = new Set();
  for (const [index, question] of questions.entries()) {
    assertCondition(
      question && Number.isInteger(question.id),
      `Pregunta ${index + 1}: identificador inválido`,
    );
    assertCondition(!ids.has(question.id), `Pregunta ${question.id}: identificador duplicado`);
    ids.add(question.id);
    assertCondition(
      question.id === index + 1,
      `Pregunta ${question.id}: se esperaba la pregunta ${index + 1}`,
    );
    assertCondition(
      Number.isInteger(question.page) && question.page > 0,
      `Pregunta ${question.id}: página de cuestionario inválida`,
    );
    assertCondition(
      typeof question.question === "string" && question.question.trim(),
      `Pregunta ${question.id}: enunciado vacío`,
    );
    assertCondition(
      Array.isArray(question.options) && question.options.length === 4,
      `Pregunta ${question.id}: se esperaban 4 opciones`,
    );
    assertCondition(
      question.options.every((option) => typeof option === "string" && option.trim()),
      `Pregunta ${question.id}: opción vacía`,
    );

    const answer = answers?.get(question.id);
    assertCondition(answer, `Pregunta ${question.id}: sin respuesta oficial`);
    assertCondition(
      ANSWER_LETTERS.has(answer.letter),
      `Pregunta ${question.id}: respuesta inválida ${answer.letter}`,
    );
    if (references !== undefined) {
      const reference = references.get(question.id);
      assertCondition(reference, `Pregunta ${question.id}: referencia de guía ausente`);
      assertCondition(
        Number.isInteger(reference.page) && reference.page > 0,
        `Pregunta ${question.id}: página de guía inválida`,
      );
      assertCondition(
        typeof reference.label === "string" && reference.label.trim(),
        `Pregunta ${question.id}: etiqueta de guía ausente`,
      );
      assertCondition(
        typeof reference.anchor === "string" && reference.anchor.trim(),
        `Pregunta ${question.id}: anchor de guía ausente`,
      );
    }
  }

  return true;
}

export function answerIndex(letter) {
  const normalized = String(letter).toUpperCase();
  assertCondition(ANSWER_LETTERS.has(normalized), `Respuesta inválida: ${letter}`);
  return normalized.charCodeAt(0) - "A".charCodeAt(0);
}

export function toExam({ examId, title, pdfUrl, questions, answers, references, durationMinutes }) {
  const examQuestions = questions.map((question) => {
    const answer = answers.get(question.id);
    const reference = references?.get(question.id);
    const annulled = answer.annulled === true;
    return {
      id: question.id,
      question: question.question,
      options: question.options,
      correctAnswer: annulled ? null : answerIndex(answer.letter),
      pdfReference: {
        page: question.page,
        label: `Qüestionari Model A · pregunta ${question.id} · pàgina ${question.page}`,
      },
      ...(reference
        ? reference.status === "unmapped"
          ? {
              studyReference: {
                status: "unmapped",
                page: 0,
                label: "No mapeada · revisión editorial pendiente",
                reason: reference.reason ?? "Revisión editorial pendiente",
              },
            }
          : {
              studyReference: {
                status: "verified",
                page: reference.page,
                label: reference.label,
                anchor: reference.anchor,
                ...(reference.needsReview ? { needsReview: true } : {}),
              },
            }
        : {}),
      explanation: annulled
        ? "Pregunta anul·lada segons la plantilla oficial de correcció Model A: no puntua."
        : "Resposta correcta segons la plantilla oficial de correcció Model A.",
      ...(annulled ? { annulled: true } : {}),
    };
  });

  return {
    examId,
    title,
    pdfUrl,
    ...(durationMinutes ? { durationMinutes } : {}),
    questions: examQuestions,
  };
}
