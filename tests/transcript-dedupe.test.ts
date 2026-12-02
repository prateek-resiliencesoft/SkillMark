import assert from "node:assert/strict";
import test from "node:test";

import { handleVoiceSave } from "@/app/api/voice/save/logic";
import { compareUserLines, dedupeStackedRecordingRows, dropRepeatedUserLines, joinTranscriptChunk } from "@/lib/transcript/dedupe";
import { shouldResumeAfterClose, silentPcmBase64 } from "@/lib/voice/relay-keepalive";

const ANSWER =
  "Yeah, as per the company norms and market standard, I'll be happy and approx like 4.5 to 5 LPA.";

test("joinTranscriptChunk adds a space where streaming chunks would glue words", () => {
  assert.equal(joinTranscriptChunk("My expectation is", "Yes. Ah."), "My expectation is Yes. Ah.");
  assert.equal(joinTranscriptChunk("5 LPA.", "My expectation"), "5 LPA. My expectation");
  assert.equal(joinTranscriptChunk("I was", " getting"), "I was getting");
  assert.equal(joinTranscriptChunk("work", "ing"), "working");
  assert.equal(joinTranscriptChunk("", "Hello"), "Hello");
});

test("compareUserLines spots repeats regardless of punctuation and case", () => {
  assert.equal(compareUserLines(ANSWER, ANSWER), "same");
  assert.equal(compareUserLines(ANSWER, ANSWER.toUpperCase().replace(/,/g, "")), "same");
  assert.equal(compareUserLines(ANSWER, "as per the company norms and market standard"), "contained");
  assert.equal(compareUserLines(ANSWER, `${ANSWER} My expectation is 5 LPA`), "extends");
  assert.equal(
    compareUserLines(ANSWER, "Yes, as per the company norms and market standard, I'll be happy and approx 4.5 to 5 LPA."),
    "similar",
  );
  assert.equal(compareUserLines("Yes.", "Yes."), "same");
  assert.equal(compareUserLines("I worked on Apex triggers.", "I also used batch Apex for large data volumes."), null);
  assert.equal(compareUserLines(null, ANSWER), null);
});

test("dropRepeatedUserLines removes repeated candidate lines but keeps new content", () => {
  const msgs = [
    { role: "user", content: ANSWER },
    { role: "user", content: ANSWER },
    { role: "user", content: `${ANSWER} My expectation is negotiable.` },
    { role: "assistant", content: "Are you willing to relocate?" },
    { role: "user", content: "Yes, I am willing to relocate." },
  ];
  const { kept, dropped } = dropRepeatedUserLines({ role: "USER", content: ANSWER }, msgs);
  assert.equal(dropped, 2);
  assert.deepEqual(
    kept.map((m) => m.content),
    [`${ANSWER} My expectation is negotiable.`, "Are you willing to relocate?", "Yes, I am willing to relocate."],
  );
  // An interviewer line in between means a repeat is a fresh answer.
  const r = dropRepeatedUserLines({ role: "ASSISTANT", content: "Could you repeat?" }, [{ role: "user", content: "Yes." }]);
  assert.equal(r.dropped, 0);
});

test("voice save skips a candidate line that repeats the last saved one", async () => {
  const inserted: string[] = [];
  const result = await handleVoiceSave(
    {
      sessionId: "s1",
      messages: [
        { role: "user", content: "Yes, in my previous organization I was getting 2.17 LPA." },
        { role: "assistant", content: "And what is your expected CTC range?" },
      ],
    },
    {
      async insertMessages(_id, messages) {
        inserted.push(...messages.map((m) => m.content));
      },
      async loadLastMessage() {
        return { role: "USER", content: "Yes, in my previous organization I was getting 2.17 LPA." };
      },
      async loadSessionForCompletion() { return null; },
      async loadFirstMessageTimestamp() { return null; },
      async loadSessionForProgress() { return null; },
      async updateSession() {},
      async generateSummary() {},
      log: { info() {}, error() {} },
      now: () => new Date("2026-11-13T06:00:00Z"),
    },
  );
  assert.equal(result.status, 200);
  assert.deepEqual(inserted, ["And what is your expected CTC range?"]);
});

test("relay keepalive helpers", () => {
  assert.equal(Buffer.from(silentPcmBase64(), "base64").length, 3200);
  assert.ok(Buffer.from(silentPcmBase64(), "base64").every((b) => b === 0));
  assert.equal(shouldResumeAfterClose(1008, "Session closed due to client inactivity."), true);
  assert.equal(shouldResumeAfterClose(1011, "Internal error encountered."), false);
  assert.equal(shouldResumeAfterClose(1001, ""), true);
});

test("dedupeStackedRecordingRows collapses concurrent retranscribe duplicates at the same timestamp", () => {
  const rows = [
    { id: "a0", role: "ASSISTANT", content: "Tell me about ChatNova.", timestamp: "2026-12-02T10:04:16.000Z", transcription: null },
    { id: "u1", role: "USER", content: "I am connected API for Gorg API and I can using HTML, CSS, JavaScript, React, for front-end and back-end. I can use Node.js.", timestamp: "2026-12-02T10:04:35.000Z", transcription: "recording" },
    { id: "u2", role: "USER", content: "I am connected API for Ghosh API and I can using HTML, CSS, JavaScript, React, JS for front-end and back-end. I can use Node.js.", timestamp: "2026-12-02T10:04:35.000Z", transcription: "recording" },
    { id: "a1", role: "ASSISTANT", content: "How did you handle async responses?", timestamp: "2026-12-02T10:04:54.000Z", transcription: null },
    { id: "u3", role: "USER", content: "I am using Ghosh API. This is open source free API so I can use", timestamp: "2026-12-02T10:05:02.000Z", transcription: "recording" },
    { id: "u4", role: "USER", content: "I am using Gorg API. This is open source free API so I can use", timestamp: "2026-12-02T10:05:02.000Z", transcription: "recording" },
    { id: "u5", role: "USER", content: "No, no, that's not it.", timestamp: "2026-12-02T10:05:09.000Z", transcription: "recording" },
    { id: "u6", role: "USER", content: "No, no, that's not it.", timestamp: "2026-12-02T10:05:09.000Z", transcription: "recording" },
  ];
  const deduped = dedupeStackedRecordingRows(rows);
  assert.equal(deduped.length, 5);
  assert.deepEqual(deduped.map((r) => r.role), ["ASSISTANT", "USER", "ASSISTANT", "USER", "USER"]);
});

test("dedupeStackedRecordingRows keeps legitimate repeated lines at different timestamps and chat lines", () => {
  const rows = [
    { id: "u1", role: "USER", content: "Yes ma'am.", timestamp: "2026-12-02T10:07:54.000Z", transcription: "recording" },
    { id: "u2", role: "USER", content: "Yes, ma'am, I'm here.", timestamp: "2026-12-02T10:07:58.000Z", transcription: "recording" },
    { id: "u3", role: "USER", content: "Yes ma'am.", timestamp: "2026-12-02T10:08:20.000Z", transcription: null },
    { id: "u4", role: "USER", content: "Yes ma'am.", timestamp: "2026-12-02T10:08:20.000Z", transcription: "chat" },
  ];
  assert.equal(dedupeStackedRecordingRows(rows).length, 4);
});

