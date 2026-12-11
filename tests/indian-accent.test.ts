import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  INDIAN_ENGLISH_ACCENT_INSTRUCTION,
  interviewerPromptIdentity,
  resolveGeminiVoice,
} from "../src/lib/interviewer-persona";
import { getGeminiInterviewLanguageCode, getInterviewSpeechLocale } from "../src/lib/interview-language";

test("English interviews use the Indian English locale (en-IN)", () => {
  assert.equal(getGeminiInterviewLanguageCode("en"), "en-IN");
  assert.equal(getGeminiInterviewLanguageCode(undefined), "en-IN");
  assert.equal(getGeminiInterviewLanguageCode("multi"), "en-IN");
  assert.equal(getInterviewSpeechLocale("en"), "en-IN");
  // Other languages unchanged.
  assert.equal(getGeminiInterviewLanguageCode("hi"), "hi-IN");
  assert.equal(getGeminiInterviewLanguageCode("zh"), "cmn-CN");
  assert.equal(getGeminiInterviewLanguageCode("es"), "es-ES");
  assert.equal(getGeminiInterviewLanguageCode("fr"), "fr-FR");
});

test("female and male interviewer prompts ask for a natural Indian English accent", () => {
  for (const [gender, name, word] of [
    ["FEMALE", "Sarah", "female"],
    ["MALE", "Alex", "male"],
  ] as const) {
    const { line } = interviewerPromptIdentity(null, gender, "professional", "en");
    assert.ok(line.includes(`You are "${name}"`), line);
    assert.ok(line.includes(`${word} AI interviewer`), line);
    assert.ok(line.includes(INDIAN_ENGLISH_ACCENT_INSTRUCTION), line);
    assert.match(line, /natural, clear Indian English accent/);
    assert.match(line, /never exaggerated/);
  }
  assert.match(INDIAN_ENGLISH_ACCENT_INSTRUCTION, /Hindi or Hinglish/);
  // Gender voices unchanged.
  assert.equal(resolveGeminiVoice("MALE"), "Charon");
});

test("Chinese interviewer prompt gets no English accent line", () => {
  const { line } = interviewerPromptIdentity(null, "FEMALE", "professional", "zh");
  assert.ok(!line.includes("ACCENT"));
});

test("every spoken-interviewer prompt path goes through interviewerPromptIdentity", () => {
  for (const f of ["server/gemini-voice-relay.ts", "server/openai-voice-relay.ts", "server/voice-relay-prompts.ts", "src/lib/ai/prompts/interviewer.ts"]) {
    assert.match(readFileSync(f, "utf8"), /interviewerPromptIdentity\(.*"en"\)/, f);
  }
  assert.match(readFileSync("server/gemini-voice-relay.ts", "utf8"), /languageCode: opts\.langCode/);
});
