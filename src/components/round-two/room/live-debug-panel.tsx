"use client";

import { Button } from "@/components/ui/button";
import { codeFromSnapshot, TASK_STATUS_LABELS, type BoardState } from "@/lib/round-two/boards";
import { cn } from "@/lib/utils";
import { ChevronDown, ChevronUp, ScrollText } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

type LiveSlice = {
  status?: string;
  startedAt?: string | null;
  candidateAdmittedAt?: string | null;
  transcript?: Array<{
    id: string;
    speakerRole: string;
    speakerName?: string | null;
    text: string;
    startMs: number;
    endMs: number;
  }>;
  transcriptEmptyHint?: string | null;
  liveSummary?: string;
  aiError?: { stage: string; message: string; at?: string } | null;
  copilot?: Array<{ id: string; trigger: string; createdAt: string }>;
  coveredQuestionIds?: string[];
};

type Remote = { taskId: string; data: string } | null;

type LogLine = { t: number; kind: string; msg: string };

function hhmmss(ms: number) {
  const d = new Date(ms);
  return d.toLocaleTimeString("en-GB", { hour12: false }) + "." + String(d.getMilliseconds()).padStart(3, "0");
}

function pushCap(prev: LogLine[], line: LogLine, max = 400): LogLine[] {
  const next = [...prev, line];
  return next.length > max ? next.slice(next.length - max) : next;
}

/**
 * Temporary bottom debug strip for Round 2 panel room: process events, full
 * transcript, and what the candidate is typing/drawing. Remove when STT is stable.
 */
export function RoomLiveDebugPanel({
  live,
  board,
  remoteCoding,
  remoteWhiteboard,
  remotes,
  inLobby,
  candidateName,
}: {
  live: LiveSlice | undefined;
  board: BoardState;
  remoteCoding: Remote;
  remoteWhiteboard: Remote;
  remotes: { identity: string; name?: string }[];
  inLobby: boolean;
  candidateName?: string | null;
}) {
  const [open, setOpen] = useState(true);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  const seenTranscript = useRef<Set<string>>(new Set());
  const lastHint = useRef<string | null>(null);
  const lastBoardSig = useRef("");
  const lastCodeSig = useRef("");
  const lastRemotes = useRef("");

  const coding = useMemo(() => codeFromSnapshot(remoteCoding?.data), [remoteCoding?.data]);
  const transcript = live?.transcript ?? [];

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [logs.length, transcript.length, coding?.code, open]);

  // Process / room events
  useEffect(() => {
    const sig = remotes.map((r) => r.identity).sort().join(",");
    if (sig === lastRemotes.current) return;
    lastRemotes.current = sig;
    const names = remotes.map((r) => `${r.identity}${r.name ? `(${r.name})` : ""}`).join(" · ") || "(none)";
    setLogs((p) =>
      pushCap(p, {
        t: Date.now(),
        kind: "room",
        msg: `participants=${remotes.length} lobby=${inLobby ? "yes" : "no"} · ${names}`,
      }),
    );
  }, [remotes, inLobby]);

  useEffect(() => {
    const hint = live?.transcriptEmptyHint ?? null;
    if (hint === lastHint.current) return;
    lastHint.current = hint;
    if (hint) {
      setLogs((p) => pushCap(p, { t: Date.now(), kind: "stt", msg: hint }));
    }
  }, [live?.transcriptEmptyHint]);

  useEffect(() => {
    if (live?.aiError) {
      setLogs((p) =>
        pushCap(p, {
          t: Date.now(),
          kind: "ai",
          msg: `${live.aiError!.stage}: ${live.aiError!.message}`,
        }),
      );
    }
  }, [live?.aiError?.at, live?.aiError?.message, live?.aiError?.stage]);

  useEffect(() => {
    for (const s of transcript) {
      if (seenTranscript.current.has(s.id)) continue;
      seenTranscript.current.add(s.id);
      const who = s.speakerRole === "candidate" ? "Candidate" : s.speakerName || "Interviewer";
      setLogs((p) =>
        pushCap(p, {
          t: Date.now(),
          kind: "say",
          msg: `${who}: ${s.text}`,
        }),
      );
    }
  }, [transcript]);

  useEffect(() => {
    const sig = `${board.coding}|${board.whiteboard}|${board.status}|${board.task?.id ?? ""}|${board.task?.title ?? ""}`;
    if (sig === lastBoardSig.current) return;
    lastBoardSig.current = sig;
    const status = board.status ? TASK_STATUS_LABELS[board.status] : "idle";
    setLogs((p) =>
      pushCap(p, {
        t: Date.now(),
        kind: "board",
        msg: `coding=${board.coding} whiteboard=${board.whiteboard} status=${status}${board.task ? ` task="${board.task.title}"` : ""}`,
      }),
    );
  }, [board]);

  useEffect(() => {
    if (!coding) return;
    const sig = `${remoteCoding?.taskId ?? ""}:${coding.code.length}:${coding.code.slice(-80)}`;
    if (sig === lastCodeSig.current) return;
    lastCodeSig.current = sig;
    const preview = coding.code.slice(-500);
    setLogs((p) =>
      pushCap(p, {
        t: Date.now(),
        kind: "type",
        msg: `[${coding.language}] ${coding.code.length} chars · …${preview.replace(/\s+/g, " ")}`,
      }),
    );
  }, [coding, remoteCoding?.taskId]);

  useEffect(() => {
    if (!remoteWhiteboard?.data) return;
    setLogs((p) =>
      pushCap(p, {
        t: Date.now(),
        kind: "draw",
        msg: `whiteboard snapshot ${remoteWhiteboard.data.length} chars (task ${remoteWhiteboard.taskId})`,
      }),
    );
  }, [remoteWhiteboard?.taskId, remoteWhiteboard?.data?.length]);

  return (
    <div className="shrink-0 border-t bg-zinc-950 text-zinc-100">
      <div className="flex items-center gap-2 px-3 py-1.5">
        <ScrollText className="h-3.5 w-3.5 text-emerald-400" />
        <span className="text-xs font-semibold tracking-wide text-emerald-300">Live debug</span>
        <span className="text-[10px] text-zinc-400">
          {candidateName ?? "Candidate"} · transcript {transcript.length} · logs {logs.length}
          {live?.status ? ` · ${live.status}` : ""}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="ml-auto h-7 px-2 text-zinc-300 hover:bg-zinc-800 hover:text-white"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          {open ? "Hide" : "Show"}
        </Button>
      </div>
      {open && (
        <div className="grid max-h-[42vh] grid-cols-1 gap-0 border-t border-zinc-800 md:grid-cols-3">
          <section className="min-h-0 overflow-auto border-b border-zinc-800 p-2 md:border-b-0 md:border-r">
            <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Process log</h3>
            <div className="space-y-0.5 font-mono text-[11px] leading-snug">
              {logs.length === 0 && <p className="text-zinc-500">Waiting for room events…</p>}
              {logs.map((l, i) => (
                <div key={`${l.t}-${i}`} className="flex gap-2">
                  <span className="shrink-0 text-zinc-500">{hhmmss(l.t)}</span>
                  <span
                    className={cn(
                      "shrink-0 uppercase",
                      l.kind === "say" && "text-sky-400",
                      l.kind === "type" && "text-amber-400",
                      l.kind === "stt" && "text-rose-400",
                      l.kind === "ai" && "text-fuchsia-400",
                      l.kind === "board" && "text-lime-400",
                      l.kind === "room" && "text-zinc-400",
                      l.kind === "draw" && "text-violet-400",
                    )}
                  >
                    {l.kind}
                  </span>
                  <span className="min-w-0 break-words text-zinc-200">{l.msg}</span>
                </div>
              ))}
              <div ref={bottom} />
            </div>
          </section>

          <section className="min-h-0 overflow-auto border-b border-zinc-800 p-2 md:border-b-0 md:border-r">
            <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Transcript ({transcript.length})
            </h3>
            {!transcript.length ? (
              <p className="text-[11px] text-rose-300">
                {live?.transcriptEmptyHint || "No transcript lines yet."}
              </p>
            ) : (
              <div className="space-y-1.5 text-[12px]">
                {transcript.map((s) => (
                  <div key={s.id} className="rounded border border-zinc-800 bg-zinc-900/80 px-2 py-1">
                    <div className="text-[10px] font-semibold text-emerald-400">
                      {s.speakerRole === "candidate" ? "Candidate" : s.speakerName || "Interviewer"}{" "}
                      <span className="font-normal text-zinc-500">
                        {Math.floor(s.startMs / 1000)}s–{Math.floor(s.endMs / 1000)}s
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap text-zinc-100">{s.text}</p>
                  </div>
                ))}
              </div>
            )}
            {live?.liveSummary ? (
              <p className="mt-2 border-t border-zinc-800 pt-2 text-[11px] text-zinc-400">
                Summary: {live.liveSummary}
              </p>
            ) : null}
            {live?.aiError ? (
              <p className="mt-1 text-[11px] text-rose-300">
                AI error ({live.aiError.stage}): {live.aiError.message}
              </p>
            ) : null}
          </section>

          <section className="min-h-0 overflow-auto p-2">
            <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Candidate writing
            </h3>
            <p className="mb-1 text-[10px] text-zinc-500">
              boards: coding={String(board.coding)} whiteboard={String(board.whiteboard)} ·{" "}
              {board.status ? TASK_STATUS_LABELS[board.status] : "no task"}
              {board.task ? ` · ${board.task.title}` : ""}
            </p>
            {coding ? (
              <pre className="max-h-48 overflow-auto rounded border border-zinc-800 bg-zinc-900 p-2 font-mono text-[11px] text-amber-100">
                {`// ${coding.language}\n${coding.code || "(empty)"}`}
              </pre>
            ) : (
              <p className="text-[11px] text-zinc-500">No live coding snapshot yet.</p>
            )}
            {remoteWhiteboard?.data ? (
              <p className="mt-2 text-[11px] text-violet-300">
                Whiteboard live data: {remoteWhiteboard.data.length} chars (task {remoteWhiteboard.taskId})
              </p>
            ) : (
              <p className="mt-2 text-[11px] text-zinc-500">No live whiteboard snapshot.</p>
            )}
            {!!live?.copilot?.length && (
              <p className="mt-2 text-[11px] text-zinc-400">
                Copilot events: {live.copilot.map((c) => c.trigger).join(", ")}
              </p>
            )}
            {!!live?.coveredQuestionIds?.length && (
              <p className="mt-1 text-[11px] text-zinc-400">Covered Qs: {live.coveredQuestionIds.join(", ")}</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
