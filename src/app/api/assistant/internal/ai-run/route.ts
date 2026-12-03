import { NextResponse } from "next/server";
import { z } from "zod";
import type { ReasoningStep } from "@/lib/ai/graph/types";
import { recordAiRun } from "@/lib/ai/usage-recorder";
import { verifyAssistantInternalHeader, verifyBridgeSignature } from "@/lib/assistant/bridge-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  organizationId: z.string().uuid(),
  userId: z.string().uuid().optional().nullable(),
  threadId: z.string().min(1).max(120),
  subjectType: z.enum(["assistant_thread", "knowledge_doc"]).optional(),
  steps: z.array(z.record(z.string(), z.unknown())).max(100),
  tokens: z.number().int().min(0),
  status: z.enum(["done", "error"]).default("done"),
  error: z.string().max(500).nullable().optional(),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
});

export async function POST(req: Request) {
  if (!verifyAssistantInternalHeader(req.headers.get("x-assistant-secret"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const raw = await req.text();
  if (
    !verifyBridgeSignature(
      raw,
      req.headers.get("x-assistant-ts"),
      req.headers.get("x-assistant-sig"),
    )
  ) {
    return NextResponse.json({ error: "Invalid bridge signature" }, { status: 401 });
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = BodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const id = await recordAiRun({
    organizationId: parsed.data.organizationId,
    flow: "assistant",
    userId: parsed.data.userId ?? null,
    subject: { type: parsed.data.subjectType ?? "assistant_thread", id: parsed.data.threadId },
    status: parsed.data.status,
    steps: parsed.data.steps as unknown as ReasoningStep[],
    tokens: parsed.data.tokens,
    error: parsed.data.error ?? null,
    startedAt: parsed.data.startedAt,
    endedAt: parsed.data.endedAt ?? null,
  });

  return NextResponse.json({ ok: true, id });
}
