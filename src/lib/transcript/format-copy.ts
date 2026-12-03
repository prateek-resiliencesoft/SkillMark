export interface CopyTranscriptMessage {
  role: string;
  content: string;
  timestamp?: string;
  /** "chat" when the candidate typed the answer instead of speaking it. */
  transcription?: string | null;
}

export interface CopyTranscriptMeta {
  interviewTitle?: string | null;
  candidateName?: string | null;
}

const pad = (n: number) => String(n).padStart(2, "0");

function clock(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function elapsed(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h > 0 ? `${pad(h)}:` : ""}${pad(m)}:${pad(s % 60)}`;
}

/** Plain-text transcript for the clipboard: header, then one labelled, timestamped block per message. */
export function formatTranscriptForCopy(messages: CopyTranscriptMessage[], meta: CopyTranscriptMeta = {}): string {
  const name = (meta.candidateName ?? "").trim();
  const who = name || "Candidate";
  const times = messages.map((m) => new Date(m.timestamp ?? NaN).getTime());
  const start = times.find((t) => !Number.isNaN(t));

  const header = [
    meta.interviewTitle?.trim() ? `Interview: ${meta.interviewTitle.trim()}` : null,
    `Candidate: ${who}`,
    start !== undefined ? `Started: ${clock(new Date(start))}` : null,
    `Messages: ${messages.length}`,
  ].filter(Boolean);

  const lines = messages.map((m, i) => {
    const via = m.transcription === "chat" ? "Candidate, chat" : "Candidate";
    const label = m.role === "USER" ? (name ? `${name} (${via})` : via) : "Interviewer (AI)";
    const t = times[i];
    const stamp = Number.isNaN(t) || start === undefined ? "" : `[${clock(new Date(t))} | +${elapsed(t - start)}] `;
    return `${stamp}${label}:\n${m.content.trim()}`;
  });

  return `${header.join("\n")}\n\n${lines.join("\n\n")}\n`;
}
