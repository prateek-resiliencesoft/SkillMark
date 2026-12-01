import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { exportFrom } from "@/lib/round-two/cjs-export";

describe("exportFrom (tsx CJS interop)", () => {
  it("reads named export when present", () => {
    assert.equal(exportFrom({ x: 1 }, "x"), 1);
  });

  it("reads from default bag when named is missing (tsx/CJS)", () => {
    assert.equal(exportFrom({ default: { x: 2 } }, "x"), 2);
  });

  it("throws when export missing", () => {
    assert.throws(() => exportFrom({}, "STT_ENGINES"), /Missing export STT_ENGINES/);
  });

  it("resolves STT_ENGINES the same way the live agent does under tsx", async () => {
    const mod = (await import("../src/lib/transcript/stt-engines")) as Record<string, unknown>;
    // Reproduce the broken pattern (named destructure):
    const { STT_ENGINES: broken } = mod as { STT_ENGINES?: unknown };
    // Under tsx this is often undefined; under some loaders it works — assert exportFrom always works.
    const engines = exportFrom<typeof import("@/lib/transcript/stt-engines").STT_ENGINES>(mod, "STT_ENGINES");
    assert.ok(engines.gemini);
    assert.ok(typeof engines.gemini.transcribeClip === "function");
    if (broken == null) {
      assert.ok(true, "confirmed named destructure was undefined under this loader");
    }
  });
});
