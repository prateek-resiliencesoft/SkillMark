import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyAssistantInternalHeader, verifyBridgeSignature } from "@/lib/assistant/bridge-auth";
import { executeAssistantTool, resolveAssistantCaller } from "@/lib/assistant/tool-executor";
import type { AssistantCallerContext } from "@/lib/assistant/types";
import { getUserById } from "@/lib/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  caller: z.object({
    userId: z.string().uuid(),
    audience: z.enum(["org", "admin"]),
    orgId: z.string().uuid().nullable(),
  }),
  toolName: z.string().min(1),
  args: z.record(z.string(), z.unknown()).default({}),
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
    return NextResponse.json({ error: "Invalid bridge payload" }, { status: 400 });
  }

  const user = await getUserById(parsed.data.caller.userId);
  if (!user) {
    return NextResponse.json({ error: "User inactive or not found" }, { status: 401 });
  }

  try {
    // Re-resolve live permissions and project ACLs from DB — never trust client-asserted roles.
    const liveCaller: AssistantCallerContext = await resolveAssistantCaller(
      user,
      parsed.data.caller.orgId,
      parsed.data.caller.audience,
    );
    const result = await executeAssistantTool(liveCaller, parsed.data.toolName, parsed.data.args, user);
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Tool execution failed";
    const status = /permission|forbidden|denied/i.test(msg) ? 403 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
