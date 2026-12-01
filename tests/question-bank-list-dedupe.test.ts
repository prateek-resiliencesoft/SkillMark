import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  dedupeQuestionsForBankList,
  normalizeQuestionBankText,
} from "@/lib/question-bank-list-dedupe";

type Row = {
  id: string;
  text: string;
  type: string;
  createdAt: string;
  interview?: { id: string; title: string };
};

const row = (
  id: string,
  text: string,
  interviewTitle: string,
  createdAt = "2026-01-01T00:00:00Z",
  type = "OPEN_ENDED",
): Row => ({
  id,
  text,
  type,
  createdAt,
  interview: { id: `iv-${id}`, title: interviewTitle },
});

describe("normalizeQuestionBankText", () => {
  it("trims and lowercases so casing/whitespace do not create fake uniques", () => {
    assert.equal(normalizeQuestionBankText("  What is CTC?  "), "what is ctc?");
    assert.equal(
      normalizeQuestionBankText("What is CTC?"),
      normalizeQuestionBankText("  what is ctc? "),
    );
  });
});

describe("dedupeQuestionsForBankList", () => {
  it("keeps one row per normalized text+type and lists every interview title", () => {
    const input = [
      row("1", "What is your current CTC?", "Backend Hire"),
      row("2", "What is your current CTC?", "Frontend Hire", "2026-02-01T00:00:00Z"),
      row("3", "Explain closures.", "Backend Hire"),
      row("4", "  what is your current CTC? ", "Mobile Hire", "2026-03-01T00:00:00Z"),
    ];
    const out = dedupeQuestionsForBankList(input);
    assert.equal(out.length, 2);

    const ctc = out.find((q) => normalizeQuestionBankText(q.text) === "what is your current ctc?");
    assert.ok(ctc);
    assert.equal(ctc.occurrenceCount, 3);
    assert.deepEqual(ctc.ids, ["1", "2", "4"]);
    assert.deepEqual(ctc.interviewTitles, ["Backend Hire", "Frontend Hire", "Mobile Hire"]);
    // Newest occurrence is the representative row for copy / display date.
    assert.equal(ctc.id, "4");

    const closures = out.find((q) => q.text === "Explain closures.");
    assert.ok(closures);
    assert.equal(closures.occurrenceCount, 1);
    assert.deepEqual(closures.ids, ["3"]);
  });

  it("does not collapse same text with different types", () => {
    const out = dedupeQuestionsForBankList([
      row("1", "Pick a language", "A", "2026-01-01T00:00:00Z", "SINGLE_CHOICE"),
      row("2", "Pick a language", "B", "2026-02-01T00:00:00Z", "OPEN_ENDED"),
    ]);
    assert.equal(out.length, 2);
  });

  it("preserves input order of first-seen unique keys when dates tie", () => {
    const out = dedupeQuestionsForBankList([
      row("a", "First unique", "A", "2026-01-01T00:00:00Z"),
      row("b", "Second unique", "B", "2026-01-01T00:00:00Z"),
      row("c", "First unique", "C", "2026-01-01T00:00:00Z"),
    ]);
    assert.deepEqual(
      out.map((q) => q.text),
      ["First unique", "Second unique"],
    );
  });
});
