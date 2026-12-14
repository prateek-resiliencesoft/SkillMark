import assert from "node:assert/strict";
import test from "node:test";
import {
  APPROVAL_EMAIL_BODY,
  APPROVAL_EMAIL_SUBJECT,
  DECLINE_EMAIL_BODY,
  DECLINE_EMAIL_SUBJECT,
  DECLINE_WITH_REASON_EMAIL_BODY,
  DECLINE_WITH_REASON_EMAIL_SUBJECT,
  WHATSAPP_APPROVAL_META_TEMPLATE,
  WHATSAPP_NEXT_ROUND_UPDATE_META_TEMPLATE,
  WHATSAPP_DECLINE_META_TEMPLATE,
  WHATSAPP_DECLINE_WITH_REASON_META_TEMPLATE,
  approvalEmailHtml,
  declineEmailHtml,
  declineWithReasonEmailHtml,
  formatApprovalNextRoundDetails,
  formatDeclineDeliverySummary,
  renderApprovalEmailText,
  renderDeclineEmailText,
  renderDeclineWithReasonEmailText,
  renderRoundUpdateEmailText,
  roundUpdateEmailHtml,
  roundUpdateEmailSubject,
  whatsappRoundUpdateBodyVariables,
  whatsappApprovalBodyVariables,
  whatsappDeclineBodyVariables,
  whatsappDeclineWithReasonBodyVariables,
} from "../src/lib/messaging/templates";

test("decline Meta template name and single name variable", () => {
  assert.equal(WHATSAPP_DECLINE_META_TEMPLATE.name, "regarding_your_application_with_resiliencesoft");
  assert.equal(WHATSAPP_DECLINE_META_TEMPLATE.category, "UTILITY");
  const placeholders = WHATSAPP_DECLINE_META_TEMPLATE.body.match(/\{\{\d\}\}/g) ?? [];
  assert.deepEqual(placeholders, ["{{1}}"]);
  assert.match(WHATSAPP_DECLINE_META_TEMPLATE.body, /RESILIENCESOFT/);
  assert.match(WHATSAPP_DECLINE_META_TEMPLATE.body, /Team RESILIENCESOFT/);
});

test("decline email subject and body brand RESILIENCESOFT and substitute name", () => {
  assert.equal(DECLINE_EMAIL_SUBJECT, "Regarding Your Application with RESILIENCESOFT");
  assert.match(DECLINE_EMAIL_BODY, /\{\{name\}\}/);
  const text = renderDeclineEmailText("prateek");
  assert.match(text, /^Hi prateek,/m);
  assert.match(text, /RESILIENCESOFT/);
  assert.match(text, /will not be moving forward/);
  assert.match(text, /Team RESILIENCESOFT/);
  assert.doesNotMatch(text, /\{\{/);
});

test("whatsappDeclineBodyVariables is just the candidate name", () => {
  assert.deepEqual(whatsappDeclineBodyVariables("Priya Sharma"), ["Priya Sharma"]);
});

test("declineEmailHtml has no Start interview CTA", () => {
  const html = declineEmailHtml("prateek");
  assert.match(html, /prateek/);
  assert.doesNotMatch(html, /Start interview/i);
});

test("formatDeclineDeliverySummary", () => {
  assert.equal(
    formatDeclineDeliverySummary(
      { status: "sent" },
      { status: "skipped", error: "No phone number" },
    ),
    "Email sent · WhatsApp skipped (No phone number)",
  );
  assert.equal(
    formatDeclineDeliverySummary({ status: "failed", error: "Resend is not configured" }, { status: "sent" }),
    "Email failed (Resend is not configured) · WhatsApp sent",
  );
  assert.equal(formatDeclineDeliverySummary(undefined, undefined), "");
});

test("approval Meta template name and two variables (name + next-round details)", () => {
  assert.equal(WHATSAPP_APPROVAL_META_TEMPLATE.name, "candidate_next_round_selected");
  assert.equal(WHATSAPP_APPROVAL_META_TEMPLATE.category, "UTILITY");
  const placeholders = WHATSAPP_APPROVAL_META_TEMPLATE.body.match(/\{\{\d\}\}/g) ?? [];
  assert.deepEqual(placeholders, ["{{1}}", "{{2}}"]);
  assert.match(WHATSAPP_APPROVAL_META_TEMPLATE.body, /RESILIENCESOFT/);
  assert.match(WHATSAPP_APPROVAL_META_TEMPLATE.body, /shortlisted/i);
  assert.doesNotMatch(WHATSAPP_APPROVAL_META_TEMPLATE.body, /🎉/);
});

test("approval email subject and body brand RESILIENCESOFT and substitute name + details", () => {
  assert.equal(APPROVAL_EMAIL_SUBJECT, "Congratulations! You've Been Shortlisted – RESILIENCESOFT");
  assert.match(APPROVAL_EMAIL_BODY, /\{\{name\}\}/);
  assert.match(APPROVAL_EMAIL_BODY, /\{\{details\}\}/);
  const text = renderApprovalEmailText("prateek");
  assert.match(text, /^Hi prateek,/m);
  assert.doesNotMatch(text, /\bna\b/);
  assert.match(text, /Further details regarding your next round will be shared shortly/);
  assert.match(text, /shortlisted for the next round/i);
  assert.match(text, /Team RESILIENCESOFT/);
  assert.doesNotMatch(text, /\{\{/);
});

test("whatsappApprovalBodyVariables is name and next-round details (no literal na)", () => {
  const [name, details] = whatsappApprovalBodyVariables("Priya Sharma");
  assert.equal(name, "Priya Sharma");
  assert.doesNotMatch(details, /^na$/i);
  assert.match(details, /Further details regarding your next round will be shared shortly/);
  assert.deepEqual(
    whatsappApprovalBodyVariables("Priya Sharma", "Next round: Mon 10am. Join: https://x.test/r2"),
    ["Priya Sharma", "Next round: Mon 10am. Join: https://x.test/r2"],
  );
});

test("approvalEmailHtml has no Start interview CTA", () => {
  const html = approvalEmailHtml("prateek");
  assert.match(html, /prateek/);
  assert.doesNotMatch(html, /Start interview/i);
  assert.doesNotMatch(html, />\s*na\s*</);
});

test("formatApprovalNextRoundDetails includes join link and duration", () => {
  const text = formatApprovalNextRoundDetails({
    scheduledAt: "2026-12-01T10:00:00.000Z",
    durationMin: 45,
    candidateLink: "https://app.example/r2/c/tok",
  });
  assert.match(text, /Join: https:\/\/app\.example\/r2\/c\/tok/);
  assert.match(text, /45 min/);
  assert.match(text, /^Next round:/);
});

test("with-reason Meta template name and name+reason variables", () => {
  assert.equal(WHATSAPP_DECLINE_WITH_REASON_META_TEMPLATE.name, "rejection_notice_with_reason");
  assert.equal(WHATSAPP_DECLINE_WITH_REASON_META_TEMPLATE.category, "UTILITY");
  const placeholders = WHATSAPP_DECLINE_WITH_REASON_META_TEMPLATE.body.match(/\{\{\d\}\}/g) ?? [];
  assert.deepEqual(placeholders, ["{{1}}", "{{2}}"]);
  assert.match(WHATSAPP_DECLINE_WITH_REASON_META_TEMPLATE.body, /RESILIENCESOFT/);
  assert.match(WHATSAPP_DECLINE_WITH_REASON_META_TEMPLATE.body, /Recruitment Team/);
});

test("with-reason email subject Application Update and substitutes name+reason", () => {
  assert.equal(DECLINE_WITH_REASON_EMAIL_SUBJECT, "Application Update");
  assert.match(DECLINE_WITH_REASON_EMAIL_BODY, /\{\{name\}\}/);
  assert.match(DECLINE_WITH_REASON_EMAIL_BODY, /\{\{reason\}\}/);
  const text = renderDeclineWithReasonEmailText(
    "John Doe",
    "We have decided to move forward with candidates whose salary expectations align with our budget.",
  );
  assert.match(text, /^Hi John Doe,/m);
  assert.match(text, /salary expectations align with our budget/);
  assert.match(text, /RESILIENCESOFT Recruitment Team/);
  assert.doesNotMatch(text, /\{\{/);
});

test("whatsappDeclineWithReasonBodyVariables is name then reason", () => {
  assert.deepEqual(
    whatsappDeclineWithReasonBodyVariables("Priya Sharma", "Skills did not match the role requirements."),
    ["Priya Sharma", "Skills did not match the role requirements."],
  );
});

test("declineWithReasonEmailHtml escapes reason and has no Start interview CTA", () => {
  const html = declineWithReasonEmailHtml("prateek", "Budget <script>alert(1)</script>");
  assert.match(html, /prateek/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /Start interview/i);
});

test("next_round_update Meta template: name, en_US, 3 ordered variables, ends on fixed text", () => {
  const t = WHATSAPP_NEXT_ROUND_UPDATE_META_TEMPLATE;
  assert.equal(t.name, "next_round_update");
  // Meta approved it as MARKETING; switch to UTILITY once re-categorised.
  assert.equal(t.category, "MARKETING");
  assert.equal(t.language, "en_US");
  assert.deepEqual(t.body.match(/\{\{\d\}\}/g), ["{{1}}", "{{2}}", "{{3}}"]);
  assert.match(t.body, /Team RESILIENCESOFT$/);
  assert.equal(t.example.length, 3);
});

test("round update variables: passed + details pending", () => {
  const [name, outcome, details] = whatsappRoundUpdateBodyVariables("Priya Sharma", {
    kind: "passed",
    roundNumber: 1,
  });
  assert.equal(name, "Priya Sharma");
  assert.match(outcome, /^Congratulations! You have cleared Round 1 /);
  assert.match(details, /will share the details and joining link/);
});

test("round update variables: passed + details are one line, key/value, link last", () => {
  const [, outcome, details] = whatsappRoundUpdateBodyVariables("Priya", {
    kind: "passed",
    roundNumber: 2,
    nextRound: {
      roundName: "Technical Round 3",
      format: "AI video\ninterview",
      duration: "45 minutes",
      schedule: "Sat, 2 Nov 2026, 10:00 AM IST",
      position: "",
      link: "https://app.example.com/i/invite/abc",
    },
  });
  assert.match(outcome, /cleared Round 2/);
  assert.equal(
    details,
    "Round: Technical Round 3 | Format: AI video interview | Duration: 45 minutes | Schedule: Sat, 2 Nov 2026, 10:00 AM IST | Join: https://app.example.com/i/invite/abc",
  );
  for (const v of [outcome, details]) assert.doesNotMatch(v, /[\n\t]| {4}/);
});

test("round update variables: not passed, with and without reason", () => {
  const [, outcome, withoutReason] = whatsappRoundUpdateBodyVariables("Priya", { kind: "not_passed", roundNumber: 2 });
  assert.match(outcome, /taking part in Round 2/);
  assert.match(outcome, /will not be moving forward/);
  assert.match(withoutReason, /apply again for future openings/);
  const [, , withReason] = whatsappRoundUpdateBodyVariables("Priya", {
    kind: "not_passed",
    roundNumber: 2,
    reason: "Skills did not\nmatch the role.",
  });
  assert.match(withReason, /^Skills did not match the role\. We encourage you/);
});

test("round update email: subject, bulleted details, no leftover placeholders or CTA", () => {
  const passed = {
    kind: "passed" as const,
    roundNumber: 1,
    nextRound: { roundName: "Technical Round 2", duration: "45 minutes", link: "https://x.test/r2" },
  };
  assert.equal(roundUpdateEmailSubject(passed), "Congratulations! You've cleared Round 1 – RESILIENCESOFT");
  const text = renderRoundUpdateEmailText("prateek", passed);
  assert.match(text, /^Hi prateek,/m);
  assert.match(text, /ROUND DETAILS\n• Round: Technical Round 2\n• Duration: 45 minutes/);
  assert.match(text, /JOIN HERE\nhttps:\/\/x\.test\/r2/);
  assert.match(text, /Team RESILIENCESOFT$/);
  assert.doesNotMatch(text, /\{\{/);
  assert.doesNotMatch(roundUpdateEmailHtml("prateek", passed), /Start interview/i);

  const pending = renderRoundUpdateEmailText("prateek", { kind: "passed", roundNumber: 1 });
  assert.match(pending, /will share the details and joining link/);
  assert.doesNotMatch(pending, /ROUND DETAILS/);

  const failed = { kind: "not_passed" as const, roundNumber: 2 };
  assert.equal(roundUpdateEmailSubject(failed), "Your Round 2 update – RESILIENCESOFT");
  assert.match(renderRoundUpdateEmailText("prateek", failed), /will not be moving forward/);
});

test("round update: detailsText (recruiter-visible next-round text) wins and stays one line", () => {
  const text = "Next round: Sat, 2 Nov 2026, 10:00 AM IST (45 min). Join: https://x.test/r2";
  const [, outcome, details] = whatsappRoundUpdateBodyVariables("Priya", {
    kind: "passed",
    roundNumber: 1,
    detailsText: `${text}\n`,
    nextRound: { roundName: "ignored" },
  });
  assert.match(outcome, /cleared Round 1/);
  assert.equal(details, text);
  assert.match(renderRoundUpdateEmailText("Priya", { kind: "passed", roundNumber: 1, detailsText: text }), /Join: https:\/\/x\.test\/r2/);
});
