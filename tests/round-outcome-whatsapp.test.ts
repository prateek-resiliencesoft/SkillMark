import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import {
  WHATSAPP_ROUND_OUTCOME_TEMPLATE,
  buildRoundOutcomeContext,
  declineReasonText,
  previewRoundOutcomeWhatsapp,
  roundOutcomeWhatsappVariables,
  sanitizeWhatsappParam,
} from "../src/lib/messaging/round-outcome-whatsapp";

describe("next_round_update_utility message builder", () => {
  it("uses the approved template name, category and language", () => {
    assert.equal(WHATSAPP_ROUND_OUTCOME_TEMPLATE.name, "next_round_update_utility");
    assert.equal(WHATSAPP_ROUND_OUTCOME_TEMPLATE.category, "UTILITY");
    assert.equal(WHATSAPP_ROUND_OUTCOME_TEMPLATE.language, "en_US");
  });

  it("shortlisted with a meeting link (date/time in IST)", () => {
    assert.equal(
      buildRoundOutcomeContext({
        kind: "shortlisted",
        roundName: "Round 1",
        nextRound: "Round 2",
        meeting: { scheduledAt: "2026-12-15T05:30:00.000Z", link: "https://app.example.com/r2/c/abc" },
      }),
      "Congratulations! You have cleared Round 1 and are shortlisted for Round 2. Your interview is scheduled on 15 Dec 2026 at 11:00 AM IST. Join here: https://app.example.com/r2/c/abc",
    );
  });

  it("shortlisted without a link, or without a schedule", () => {
    const pending = "Congratulations! You have cleared Round 2 and are shortlisted for Round 3. Our team will share the schedule and meeting link with you shortly.";
    assert.equal(buildRoundOutcomeContext({ kind: "shortlisted", roundName: "Round 2", nextRound: "Round 3" }), pending);
    assert.equal(
      buildRoundOutcomeContext({ kind: "shortlisted", roundName: "Round 2", nextRound: "Round 3", meeting: { scheduledAt: null, link: "https://x" } }),
      pending,
    );
    assert.equal(
      buildRoundOutcomeContext({ kind: "shortlisted", roundName: "Round 2", nextRound: "Round 3", meeting: { scheduledAt: "2026-12-15T05:30:00Z", link: "" } }),
      pending,
    );
  });

  it("final approval", () => {
    assert.equal(
      buildRoundOutcomeContext({ kind: "final_approved" }),
      "Congratulations! You have successfully cleared all interview rounds. Our HR team will contact you shortly with the next steps.",
    );
  });

  it("declined with a reason", () => {
    assert.equal(
      buildRoundOutcomeContext({ kind: "declined", roundName: "Round 1", reason: "cheating" }),
      "Thank you for your time and effort during Round 1. After careful review, we will not be moving forward with your application at this time. Reason: cheating. We wish you the very best in your career.",
    );
    // A trailing full stop in the reason is not doubled.
    assert.match(buildRoundOutcomeContext({ kind: "declined", roundName: "Round 2", reason: "Low score." }), /Reason: Low score\. We wish/);
  });

  it("declined without a reason leaves out the Reason sentence", () => {
    const expected = "Thank you for your time and effort during Round 1. After careful review, we will not be moving forward with your application at this time. We wish you the very best in your career.";
    assert.equal(buildRoundOutcomeContext({ kind: "declined", roundName: "Round 1" }), expected);
    assert.equal(buildRoundOutcomeContext({ kind: "declined", roundName: "Round 1", reason: "   " }), expected);
    assert.equal(buildRoundOutcomeContext({ kind: "declined", roundName: "Round 1", reason: null }), expected);
  });

  it("reason = written reason, else the chosen reason tags", () => {
    assert.equal(declineReasonText("Not a culture fit", ["Cheating"]), "Not a culture fit");
    assert.equal(declineReasonText("", ["Cheating", "Low score"]), "Cheating, Low score");
    assert.equal(declineReasonText(null, []), "");
  });

  it("sanitises parameters: one line, no tabs, no 5+ spaces, trimmed", () => {
    assert.equal(sanitizeWhatsappParam("  a\nb\tc\r\n     d  "), "a b c d");
    const [name, ctx] = roundOutcomeWhatsappVariables("  Priya\nSharma ", { kind: "declined", roundName: "Round 1", reason: "x\ty" });
    assert.equal(name, "Priya Sharma");
    assert.ok(!/[\n\r\t]/.test(ctx) && !/ {5}/.test(ctx));
    assert.equal(roundOutcomeWhatsappVariables("", { kind: "final_approved" })[0], "there");
  });

  it("preview shows the full template text", () => {
    assert.equal(
      previewRoundOutcomeWhatsapp("Priya", { kind: "final_approved" }),
      "Hi Priya, This is an update regarding your application with RESILIENCESOFT. Congratulations! You have successfully cleared all interview rounds. Our HR team will contact you shortly with the next steps. Regards,",
    );
  });
});

describe("round-outcome senders use only next_round_update_utility (source checks)", () => {
  const src = fs.readFileSync(new URL("../src/server/decline-rejection.ts", import.meta.url), "utf8");
  it("no other outcome template is referenced", () => {
    assert.doesNotMatch(src, /WHATSAPP_(APPROVAL|DECLINE|DECLINE_WITH_REASON|NEXT_ROUND_UPDATE)_META_TEMPLATE/);
    assert.equal((src.match(/waTemplateName: WHATSAPP_ROUND_OUTCOME_TEMPLATE\.name/g) ?? []).length, 3);
  });
});
