import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { budgetSignal } from "@/lib/ai/fail-fast";
import { indexUploadedCvViaClient } from "@/lib/assistant/client";
import { assistantAudienceFromQuery, authorizeAssistantRequest } from "@/lib/assistant/http-auth";
import { resolveAssistantCandidates } from "@/lib/assistant/tool-executor";
import type { AssistantAttachment } from "@/lib/assistant/types";
import { extractCandidateProfile, heuristicCandidateProfile } from "@/lib/documents/cv-profile";
import { extractDocument, MAX_DOCUMENT_BYTES } from "@/lib/documents/extract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 70;

export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  if (!form) {
    return NextResponse.json({ error: "Expected multipart form data" }, { status: 400 });
  }

  const orgIdRaw = (form.get("orgId") as string | null)?.trim() || null;
  const projectId = (form.get("projectId") as string | null)?.trim() || null;
  const audience = assistantAudienceFromQuery(form.get("audience"));
  const kindRaw = (form.get("kind") as string | null)?.trim();
  const kind: AssistantAttachment["kind"] =
    kindRaw === "jd" || kindRaw === "doc" || kindRaw === "image" ? kindRaw : "cv";

  const auth = await authorizeAssistantRequest(req, { orgId: orgIdRaw, audience, rateMax: 20 });
  if (auth instanceof NextResponse) return auth;

  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  const single = form.get("file");
  if (!files.length && single instanceof File) files.push(single);
  if (!files.length) {
    return NextResponse.json({ error: "Attach at least one file" }, { status: 400 });
  }
  if (files.length > 20) {
    return NextResponse.json({ error: "Upload up to 20 files at once" }, { status: 400 });
  }

  const candidates = await resolveAssistantCandidates(auth.caller.orgId, audience);
  const signal = budgetSignal(50_000, req.signal);
  const attachments: AssistantAttachment[] = [];

  for (const file of files) {
    if (file.size > MAX_DOCUMENT_BYTES) {
      return NextResponse.json(
        { error: `${file.name} exceeds ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB limit` },
        { status: 413 },
      );
    }

    const buf = Buffer.from(await file.arrayBuffer());
    const doc = await extractDocument(buf, file.name, file.type, {
      organizationId: auth.caller.orgId ?? undefined,
      signal,
    });
    const text = doc.markdown.trim();
    if (!text) {
      return NextResponse.json(
        { error: doc.warnings[0] ?? `Could not extract text from ${file.name}` },
        { status: 422 },
      );
    }

    let parsedProfile: AssistantAttachment["parsedProfile"] | undefined;
    if (kind === "cv") {
      try {
        const res = await extractCandidateProfile(text, {
          organizationId: auth.caller.orgId ?? undefined,
          signal: budgetSignal(18_000, signal),
        });
        const p = res.profile;
        parsedProfile = {
          name: p.name,
          email: p.email,
          phone: p.phone,
          skills: p.techStack,
          workExperience: p.totalExperienceYears != null ? `${p.totalExperienceYears} years` : null,
          notes: p.summary,
        };
      } catch {
        const h = heuristicCandidateProfile(text, file.name);
        parsedProfile = {
          name: h.profile.name,
          email: h.profile.email,
          phone: h.profile.phone,
          skills: h.profile.techStack,
          workExperience: h.profile.totalExperienceYears != null ? `${h.profile.totalExperienceYears} years` : null,
          notes: h.profile.summary,
        };
      }
    }

    const id = randomUUID();
    if (auth.caller.orgId) {
      const hash = createHash("sha256").update(text).digest("hex").slice(0, 24);
      await indexUploadedCvViaClient({
        id: `upload:${auth.caller.orgId}:${id}`,
        organizationId: auth.caller.orgId,
        projectId: projectId && auth.caller.projectIds.includes(projectId) ? projectId : null,
        title: parsedProfile?.name ? `${parsedProfile.name} (${file.name})` : file.name,
        url: projectId ? `/batches` : "/dashboard",
        content: text.slice(0, 12_000),
        contentHash: hash,
        candidates,
      });
    }

    attachments.push({
      id,
      name: file.name,
      mime: file.type || "application/octet-stream",
      sizeBytes: file.size,
      kind,
      extractedText: text.slice(0, 6_000),
      parsedProfile,
    });
  }

  return NextResponse.json({ attachments });
}
