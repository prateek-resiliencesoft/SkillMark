import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatTranscriptForCopy } from "@/lib/transcript/format-copy";

const t0 = new Date(2026, 11, 3, 15, 4, 12);
const at = (s: number) => new Date(t0.getTime() + s * 1000).toISOString();

describe("formatTranscriptForCopy", () => {
  it("labels AI and candidate turns with time and elapsed offset", () => {
    const text = formatTranscriptForCopy(
      [
        { role: "ASSISTANT", content: "Tell me about yourself.", timestamp: at(0) },
        { role: "USER", content: "I build web apps.", timestamp: at(75) },
        { role: "USER", content: "typed answer", timestamp: at(3700), transcription: "chat" },
      ],
      { interviewTitle: "Frontend Dev", candidateName: "Asha" },
    );
    assert.match(text, /^Interview: Frontend Dev\nCandidate: Asha\nStarted: 2026-12-03 15:04:12\nMessages: 3\n/);
    assert.match(text, /\[2026-12-03 15:04:12 \| \+00:00\] Interviewer \(AI\):\nTell me about yourself\./);
    assert.match(text, /\[2026-12-03 15:05:27 \| \+01:15\] Asha \(Candidate\):\nI build web apps\./);
    assert.match(text, /\| \+01:01:40\] Asha \(Candidate, chat\):\ntyped answer/);
  });

  it("copes with missing name, title and timestamps", () => {
    const text = formatTranscriptForCopy([{ role: "USER", content: " hi " }]);
    assert.equal(text, "Candidate: Candidate\nMessages: 1\n\nCandidate:\nhi\n");
  });
});
