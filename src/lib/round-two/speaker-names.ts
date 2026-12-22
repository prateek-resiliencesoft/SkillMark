import { USER_IDENTITY_PREFIX } from "./types";

export interface PanelParticipantLike {
  userId?: string | null;
  name?: string | null;
  email?: string | null;
  role?: string | null;
  status?: string | null;
}

function cleanName(raw: string | null | undefined): string {
  const t = (raw ?? "").trim();
  if (!t) return "";
  const lower = t.toLowerCase();
  if (lower === "interviewer" || lower === "panel") return "";
  return t;
}

function nameFromEmail(email: string | null | undefined): string {
  const raw = (email ?? "").trim();
  if (!raw || raw.endsWith("@guest.invalid")) return "";
  const local = raw.split("@")[0]?.trim() ?? "";
  return local;
}

/**
 * Resolve the human-readable panelist name for a transcript line.
 * Never returns the generic "Interviewer" placeholder when a panelist name exists.
 */
export function panelSpeakerLabel(
  participants: PanelParticipantLike[],
  participantId: string | null | undefined,
  rawSpeakerName: string | null | undefined,
): string {
  const direct = cleanName(rawSpeakerName);
  if (direct) return direct;

  const pid = (participantId ?? "").trim();
  if (pid.startsWith(USER_IDENTITY_PREFIX)) {
    const userId = pid.slice(USER_IDENTITY_PREFIX.length);
    const match = participants.find((p) => p.userId === userId);
    const matched = cleanName(match?.name) || nameFromEmail(match?.email);
    if (matched) return matched;
  }

  const activeNames = Array.from(
    new Set(
      participants
        .filter((p) => p.status !== "revoked")
        .map((p) => cleanName(p.name) || nameFromEmail(p.email))
        .filter(Boolean),
    ),
  );
  if (activeNames.length === 1) return activeNames[0];
  if (activeNames.length > 1) return activeNames.slice(0, 2).join(" / ");
  return "Panelist";
}
