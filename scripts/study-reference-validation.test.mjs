import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assessStudyReference,
  buildStudyReferenceReport,
  verifyStudyReferenceReport,
} from "./study-reference-validation.mjs";

describe("study reference PDF validation", () => {
  it("matches PDF text items with whitespace normalization but not a different page", () => {
    const reference = { page: 2, anchor: "literal anchor" };
    assert.equal(
      assessStudyReference(reference, "prefix literal   anchor suffix"),
      true,
    );
    assert.equal(assessStudyReference(reference, "literal anchor"), true);
    assert.equal(assessStudyReference(reference, "literal elsewhere"), false);
  });

  it("reports every reference and separates missing anchors from published mappings", () => {
    const report = buildStudyReferenceReport({
      pageTexts: new Map([
        [1, "anchor one"],
        [2, "different text"],
      ]),
      referencesByExam: new Map([
        [
          "exam-1",
          [
            { id: 1, page: 1, anchor: "anchor one" },
            { id: 2, page: 2, anchor: "anchor two" },
          ],
        ],
      ]),
      examsById: new Map([
        [
          "exam-1",
          {
            questions: [
              { id: 1, studyReference: { status: "verified", page: 1, label: "Guía", anchor: "anchor one" } },
              { id: 2, studyReference: { status: "unmapped", page: 0, label: "No mapeada", reason: "Anchor no localizado" } },
            ],
          },
        ],
      ]),
      unmapped: [{ examId: "exam-1", questionId: 2, reason: "Anchor no localizado" }],
    });

    assert.deepEqual(
      report.entries.map(({ examId, questionId, status, anchorPresent, publishedAsTraceable }) => ({
        examId,
        questionId,
        status,
        anchorPresent,
        publishedAsTraceable,
      })),
      [
        { examId: "exam-1", questionId: 1, status: "verified", anchorPresent: true, publishedAsTraceable: true },
        { examId: "exam-1", questionId: 2, status: "unmapped", anchorPresent: false, publishedAsTraceable: false },
      ],
    );
    assert.deepEqual(report.summary, { total: 2, verified: 1, unmapped: 1 });
    assert.deepEqual(report.errors, []);
  });

  it("valida el informe comprometido sin reabrir PDFs", async () => {
    const report = await verifyStudyReferenceReport();
    assert.deepEqual(report.summary, { total: 240, verified: 142, unmapped: 98 });
  });

  it("fails published verified data when its anchor is absent", () => {
    const report = buildStudyReferenceReport({
      pageTexts: new Map([[1, "different text"]]),
      referencesByExam: new Map([["exam-1", [{ id: 1, page: 1, anchor: "missing anchor" }]]]),
      examsById: new Map([["exam-1", { questions: [{ id: 1, studyReference: { page: 1, label: "Guía", anchor: "missing anchor" } }] }]]),
      unmapped: [],
    });

    assert.equal(report.summary.unmapped, 1);
    assert.match(report.errors[0], /exam-1#1.*anchor/i);
  });
});
