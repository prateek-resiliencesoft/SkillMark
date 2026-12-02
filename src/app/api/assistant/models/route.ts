import { NextResponse } from "next/server";
import { assistantAudienceFromQuery, authorizeAssistantRequest } from "@/lib/assistant/http-auth";
import { listSafeAssistantModels } from "@/lib/assistant/tool-executor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const audience = assistantAudienceFromQuery(url.searchParams.get("audience"));
  const orgId = url.searchParams.get("orgId");
  const auth = await authorizeAssistantRequest(req, { orgId, audience, rateMax: 60 });
  if (auth instanceof NextResponse) return auth;

  const models = await listSafeAssistantModels(auth.caller.orgId, audience);
  return NextResponse.json({ models });
}
