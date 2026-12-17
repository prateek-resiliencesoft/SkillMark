import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  __resetBatchTemplateCache,
  batchTemplateKey,
  getCachedTemplate,
  mergeSharedAndTailored,
  parseSharedInterview,
  parseTailoredQuestions,
  publicBatchSettings,
  readStoredTemplate,
  sharedQuestionRange,
  sharedTemplateOnce,
  storedTemplate,
  tailoredQuestionCount,
} from "@/lib/ai/batch-generation";
import { geminiSupportsReasoningEffort, isReasoningEffortRejection } from "@/lib/ai/gemini-models";
import {
  buildBatchSharedPrompt,
  buildBatchTailoredPrompt,
  buildGeneratorPrompt,
} from "@/lib/ai/prompts/generator";
import { CompatibleOpenAIProvider } from "@/lib/ai/providers/compatible";
import type { GeneratedInterview, GeneratedQuestion } from "@/lib/ai/types";
import { finalizeGeneratedQuestions } from "@/lib/question-conditions";
import { isIntroQuestion } from "@/lib/question-order";

const q = (text: string): GeneratedQuestion => ({ order: 0, text, type: "OPEN_ENDED", isRequired: true });

const shared: GeneratedInterview = {
  title: "Flutter Developer Interview",
  description: "Role screen",
  objective: "Assess Flutter skills",
  jobRole: "Flutter Developer",
  assessmentCriteria: [{ name: "Flutter", description: "Widgets and state" }],
  estimatedDurationMinutes: 20,
  questions: [
    q("How do you choose between Bloc and Riverpod for state management?"),
    q("Explain how Flutter renders widgets and when rebuilds happen."),
    q("Is there anything else you'd like to share, or any questions for us?"),
  ],
  recommendedSettings: { followUpDepth: "MODERATE", aiTone: "FRIENDLY", aiName: "Sarah" },
};

const keyInput = {
  roleDescription: "Flutter Developer",
  jobDescription: "Build apps",
  durationMinutes: 20,
  language: "en",
  interviewType: "technical",
  premade: [{ text: "What is your current CTC?", sectionName: "Screening" }],
};

describe("batch template key", () => {
  it("is stable and misses on any relevant settings change", () => {
    const k = batchTemplateKey(keyInput);
    assert.equal(k, batchTemplateKey({ ...keyInput }));
    assert.match(k, /^[0-9a-f]{32}$/);
    assert.notEqual(k, batchTemplateKey({ ...keyInput, roleDescription: "Backend Developer" }));
    assert.notEqual(k, batchTemplateKey({ ...keyInput, jobDescription: "Other" }));
    assert.notEqual(k, batchTemplateKey({ ...keyInput, durationMinutes: 30 }));
    assert.notEqual(k, batchTemplateKey({ ...keyInput, language: "hi" }));
    assert.notEqual(k, batchTemplateKey({ ...keyInput, interviewType: "behavioral" }));
    assert.notEqual(k, batchTemplateKey({ ...keyInput, premade: [] }));
    assert.notEqual(k, batchTemplateKey({ ...keyInput, premade: [{ text: "What is your notice period?" }] }));
  });
});

describe("question counts", () => {
  it("scales tailored and shared counts with duration", () => {
    assert.equal(tailoredQuestionCount(10), 3);
    assert.equal(tailoredQuestionCount(20), 4);
    assert.equal(tailoredQuestionCount(45), 5);
    assert.deepEqual(sharedQuestionRange(20), [4, 6]);
    assert.deepEqual(sharedQuestionRange(undefined), [4, 6]);
  });
});

describe("mergeSharedAndTailored", () => {
  it("puts tailored before the wrap-up, drops intros and rewordings, never mutates the template", () => {
    const before = structuredClone(shared);
    const merged = mergeSharedAndTailored(shared, [
      q("In your FitPassio project, how did you structure offline sync with Hive?"),
      q("Please introduce yourself and walk us through your most relevant work experience."),
      q("How do you choose between Bloc and Riverpod for state management?"),
      q("In your FitPassio project, how did you structure offline sync with Hive?"),
      q("Walk me through the WhatsApp IVR integration you built and its failure handling."),
      { order: 9, text: "   ", type: "OPEN_ENDED", isRequired: true },
    ]);
    assert.deepEqual(
      merged.questions.map((x) => x.text),
      [
        shared.questions[0].text,
        shared.questions[1].text,
        "In your FitPassio project, how did you structure offline sync with Hive?",
        "Walk me through the WhatsApp IVR integration you built and its failure handling.",
        shared.questions[2].text,
      ],
    );
    assert.deepEqual(merged.questions.map((x) => x.order), [0, 1, 2, 3, 4]);
    assert.deepEqual(shared, before);
    assert.equal(merged.title, shared.title);
  });

  it("finalize still inserts premade questions exactly and one intro when the model omitted them", () => {
    const merged = mergeSharedAndTailored(shared, [q("Tell me about the Navigator AI routing engine you built.")]);
    const premade = [
      { text: "What is your current CTC?", sectionName: "Screening Round" },
      { text: "What is your notice period?", sectionName: "Screening Round" },
    ];
    const finalQs = finalizeGeneratedQuestions(merged.questions, premade, "en");
    const texts = finalQs.map((x) => x.text);
    assert.ok(isIntroQuestion(texts[0]));
    assert.equal(texts.filter((t) => isIntroQuestion(t)).length, 1);
    assert.ok(texts.includes("What is your current CTC?"));
    assert.ok(texts.includes("What is your notice period?"));
    assert.ok(texts.includes("Tell me about the Navigator AI routing engine you built."));
    assert.equal(finalQs.length, merged.questions.length + premade.length + 1);
  });
});

describe("parse helpers", () => {
  it("validates shared and tailored replies", () => {
    assert.equal(parseSharedInterview({ title: "x", questions: [] }), null);
    assert.equal(parseSharedInterview({ questions: [q("a")] }), null);
    assert.equal(parseSharedInterview(null), null);
    assert.equal(parseSharedInterview({ ...shared })?.questions.length, 3);
    assert.equal(parseTailoredQuestions({ questions: [q("a"), { text: "" }, 3] }).length, 1);
    assert.equal(parseTailoredQuestions([q("a"), q("b")]).length, 2);
    assert.equal(parseTailoredQuestions({}).length, 0);
  });
});

describe("stored template", () => {
  it("only matches the current key and is hidden from API settings", () => {
    const key = batchTemplateKey(keyInput);
    const settings = { roleDescription: "Flutter Developer", generationTemplate: storedTemplate(key, shared) };
    assert.equal(readStoredTemplate(settings, key)?.title, shared.title);
    assert.equal(readStoredTemplate(settings, "other"), null);
    assert.equal(readStoredTemplate({ roleDescription: "x" }, key), null);
    assert.equal(readStoredTemplate(null, key), null);
    const pub = publicBatchSettings(settings);
    assert.equal("generationTemplate" in pub, false);
    assert.equal(pub.roleDescription, "Flutter Developer");
    assert.ok("generationTemplate" in settings);
  });
});

describe("sharedTemplateOnce", () => {
  it("dedupes concurrent generations and caches success", async () => {
    __resetBatchTemplateCache();
    let calls = 0;
    const factory = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return structuredClone(shared);
    };
    const [a, b] = await Promise.all([sharedTemplateOnce("b1:k", factory), sharedTemplateOnce("b1:k", factory)]);
    assert.equal(calls, 1);
    assert.equal(a.title, shared.title);
    assert.notEqual(a, b);
    assert.equal(getCachedTemplate("b1:k")?.title, shared.title);
  });

  it("does not cache failures", async () => {
    __resetBatchTemplateCache();
    await assert.rejects(sharedTemplateOnce("b2:k", async () => { throw new Error("boom"); }), /boom/);
    assert.equal(getCachedTemplate("b2:k"), null);
    const ok = await sharedTemplateOnce("b2:k", async () => structuredClone(shared));
    assert.equal(ok.title, shared.title);
  });
});

describe("batch prompts", () => {
  const premade = [
    { text: "Please introduce yourself and your background.", sectionName: "Screening Round" },
    { text: "What is your current CTC?", sectionName: "Screening Round" },
  ];

  it("full prompt variant does not ask the model to copy premade questions", () => {
    const sys = String(buildGeneratorPrompt("Dev", 20, "en", undefined, "cv", premade, { premadeHandledSeparately: true, concise: true })[0].content);
    assert.ok(!sys.includes("PREMADE STANDARDIZED QUESTIONS (MANDATORY)"));
    assert.ok(sys.includes("ADDED AUTOMATICALLY"));
    assert.ok(sys.includes("What is your current CTC?"));
    assert.ok(sys.includes("Do NOT write an introduction"));
    assert.ok(sys.includes("OUTPUT BUDGET"));
    // Default call sites keep the old behaviour.
    const legacy = String(buildGeneratorPrompt("Dev", 20, "en", undefined, undefined, premade)[0].content);
    assert.ok(legacy.includes("PREMADE STANDARDIZED QUESTIONS (MANDATORY)"));
    assert.ok(!legacy.includes("OUTPUT BUDGET"));
  });

  it("shared prompt has no CV and asks for the configured range", () => {
    const msgs = buildBatchSharedPrompt({
      roleDescription: "Flutter Developer",
      interviewType: "technical",
      durationMinutes: 20,
      language: "English",
      jobDescription: "JD text",
      premadeQuestions: premade,
      questionRange: [4, 6],
      tailoredCount: 4,
    });
    const all = msgs.map((m) => String(m.content)).join("\n");
    assert.ok(all.includes("4-6 role questions"));
    assert.ok(all.includes("JD text"));
    assert.ok(!/UNTRUSTED/.test(all));
    assert.ok(all.includes("DO NOT GENERATE"));
  });

  it("tailored prompt wraps the CV as untrusted and lists questions to avoid", () => {
    const msgs = buildBatchTailoredPrompt({
      roleDescription: "Flutter Developer",
      interviewType: "technical",
      resumeText: "Built FitPassio with Bloc",
      count: 4,
      avoidQuestions: ["Explain how Flutter renders widgets."],
      premadeQuestions: premade,
    });
    const sys = String(msgs[0].content);
    const user = String(msgs[1].content);
    assert.ok(sys.includes("exactly 4 interview questions"));
    assert.ok(sys.includes("Explain how Flutter renders widgets."));
    assert.ok(user.includes("Built FitPassio with Bloc"));
    assert.ok(sys.includes("UNTRUSTED"));
  });
});

describe("gemini reasoning effort", () => {
  it("detects thinking models and refusable 400s", () => {
    assert.ok(geminiSupportsReasoningEffort("gemini-3.6-flash"));
    assert.ok(geminiSupportsReasoningEffort("models/gemini-2.5-flash"));
    assert.ok(!geminiSupportsReasoningEffort("gemini-2.0-flash"));
    assert.ok(!geminiSupportsReasoningEffort("gpt-4o"));
    assert.ok(isReasoningEffortRejection({ status: 400, message: "Invalid JSON payload: unknown name reasoning_effort" }));
    assert.ok(!isReasoningEffortRejection({ status: 400, message: "FAILED_PRECONDITION: billing" }));
    assert.ok(!isReasoningEffortRejection({ status: 429, message: "quota" }));
  });
});

describe("CompatibleOpenAIProvider reasoningEffort (stubbed fetch, no network)", () => {
  type Captured = Record<string, unknown>;
  const okBody = JSON.stringify({
    id: "x", object: "chat.completion", created: 0, model: "m",
    choices: [{ index: 0, message: { role: "assistant", content: "{\"ok\":true}" }, finish_reason: "stop" }],
  });
  async function withFetch(responses: (() => Response)[], run: (bodies: Captured[]) => Promise<void>) {
    const real = globalThis.fetch;
    const bodies: Captured[] = [];
    let i = 0;
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? "{}")));
      return responses[Math.min(i++, responses.length - 1)]();
    }) as typeof fetch;
    try {
      await run(bodies);
    } finally {
      globalThis.fetch = real;
    }
  }
  const ok = () => new Response(okBody, { status: 200, headers: { "content-type": "application/json" } });
  const bad = () =>
    new Response(JSON.stringify({ error: { code: 400, message: "Unknown name \"reasoning_effort\"", status: "INVALID_ARGUMENT" } }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  const gemini = () =>
    new CompatibleOpenAIProvider({ id: "gemini", name: "Gemini", models: [], defaultModel: "gemini-3.6-flash", apiKey: "k", baseURL: "http://stub.local/v1" });

  it("sends reasoning_effort + json mode only when requested", async () => {
    await withFetch([ok], async (bodies) => {
      await gemini().generateResponse({ messages: [{ role: "user", content: "hi" }], jsonMode: true, reasoningEffort: "low", maxRetries: 0 });
      assert.equal(bodies[0].reasoning_effort, "low");
      assert.deepEqual(bodies[0].response_format, { type: "json_object" });
    });
    await withFetch([ok], async (bodies) => {
      await gemini().generateResponse({ messages: [{ role: "user", content: "hi" }], maxRetries: 0 });
      assert.equal("reasoning_effort" in bodies[0], false);
    });
    await withFetch([ok], async (bodies) => {
      const p = new CompatibleOpenAIProvider({ id: "openai", name: "OpenAI", models: [], defaultModel: "gpt-4o", apiKey: "k", baseURL: "http://stub.local/v1" });
      await p.generateResponse({ messages: [{ role: "user", content: "hi" }], reasoningEffort: "low", maxRetries: 0 });
      assert.equal("reasoning_effort" in bodies[0], false);
    });
  });

  it("retries the same model once without reasoning_effort on a 400", async () => {
    await withFetch([bad, ok], async (bodies) => {
      const res = await gemini().generateResponse({ messages: [{ role: "user", content: "hi" }], reasoningEffort: "low", maxRetries: 0 });
      assert.equal(res.content, "{\"ok\":true}");
      assert.equal(bodies.length, 2);
      assert.equal(bodies[0].reasoning_effort, "low");
      assert.equal(bodies[0].model, "gemini-3.6-flash");
      assert.equal("reasoning_effort" in bodies[1], false);
      assert.equal(bodies[1].model, "gemini-3.6-flash");
    });
  });
});
