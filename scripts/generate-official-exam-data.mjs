#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  parseCorrections,
  parseQuestions,
  toExam,
  validateExam,
} from "./official-exam-extraction.mjs";

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--questions") args.questions = argv[++index];
    else if (value === "--corrections") args.corrections = argv[++index];
    else if (value === "--output") args.output = argv[++index];
    else if (value === "--references") args.references = argv[++index];
    else if (value === "--exam-id") args.examId = argv[++index];
    else if (value === "--title") args.title = argv[++index];
    else if (value === "--pdf-url") args.pdfUrl = argv[++index];
    else if (value === "--duration-minutes") args.durationMinutes = Number(argv[++index]);
    else throw new Error(`Argumento desconocido: ${value}`);
  }
  for (const name of ["questions", "corrections", "output", "examId", "title", "pdfUrl"]) {
    if (!args[name]) throw new Error(`Falta --${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`);
  }
  return args;
}

function referencesMap(entries) {
  if (!Array.isArray(entries)) throw new Error("Las referencias deben ser un array");
  return new Map(entries.map((entry) => [entry.id, entry]));
}

const args = parseArgs(process.argv.slice(2));
const questionsDocument = JSON.parse(await readFile(resolve(args.questions), "utf8"));
const correctionsDocument = JSON.parse(await readFile(resolve(args.corrections), "utf8"));
const parsedQuestions = parseQuestions(questionsDocument);
const questions = parsedQuestions.filter((question) => question.id >= 1 && question.id <= 80).slice(0, 80);
const answers = parseCorrections(correctionsDocument);
const references = args.references
  ? referencesMap(JSON.parse(await readFile(resolve(args.references), "utf8")))
  : undefined;

validateExam({
  questions,
  answers,
  expectedQuestionCount: 80,
  references,
});

const exam = toExam({
  examId: args.examId,
  title: args.title,
  pdfUrl: args.pdfUrl,
  durationMinutes: args.durationMinutes,
  questions,
  answers,
  references,
});
await writeFile(resolve(args.output), `${JSON.stringify(exam, null, 2)}\n`, "utf8");
console.log(
  `OK: ${exam.questions.length} preguntas (${exam.questions.filter((question) => question.annulled).length} anuladas) -> ${resolve(args.output)}`,
);
