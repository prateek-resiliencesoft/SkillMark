"use client";

import { Button } from "@/components/ui/button";
import { codeFromSnapshot, TASK_STATUS_LABELS, type BoardState } from "@/lib/round-two/boards";
import { CANDIDATE_IDENTITY_PREFIX, USER_IDENTITY_PREFIX } from "@/lib/round-two/types";
import { cn } from "@/lib/utils";
import { useRoomContext } from "@livekit/components-react";
import { RoomEvent, Track } from "livekit-client";
import { Check, ChevronDown, ChevronUp, Copy, ScrollText } from "lucide-react";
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
  transcriptDebug?: {
    secretOk: boolean;
    agentAgeMs: number | null;
    sttProviders: string[];
    agentAudio: {
      at: number;
      peaks: { identity: string; peakRms: number; frames: number; utterances: number; tip?: string }[];
      lastError?: string | null;
    } | null;
  } | null;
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

function whoLabel(identity: string, name?: string | null) {
  if (identity.startsWith(CANDIDATE_IDENTITY_PREFIX)) return `Candidate${name ? ` (${name})` : ""}`;
  if (identity.startsWith(USER_IDENTITY_PREFIX)) return `Panel${name ? ` (${name})` : ""} · ${identity.slice(0, 18)}`;
  if (identity.startsWith("agent:")) return "Transcriber agent";
  return identity;
}

function pushCap(prev: LogLine[], line: LogLine, max = 500): LogLine[] {
  const next = [...prev, line];
  return next.length > max ? next.slice(next.length - max) : next;
}

/**
 * Temporary bottom debug strip for Round 2 panel room: LiveKit joins/tracks,
 * agent STT hearing, full transcript, candidate typing. Remove when STT is stable.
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
  const room = useRoomContext();
  const [open, setOpen] = useState(true);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [copied, setCopied] = useState(false);
  const logPane = useRef<HTMLDivElement>(null);
  const stickBottom = useRef(true);
  const seenTranscript = useRef<Set<string>>(new Set());
  const lastHint = useRef<string | null>(null);
  const lastBoardSig = useRef("");
  const lastCodeSig = useRef("");
  const lastDiagSig = useRef("");
  const lastRemotes = useRef("");
  const lastSpeakers = useRef("");

  const coding = useMemo(() => codeFromSnapshot(remoteCoding?.data), [remoteCoding?.data]);
  const transcript = live?.transcript ?? [];
  const dbg = live?.transcriptDebug;

  const add = (kind: string, msg: string) => {
    setLogs((p) => pushCap(p, { t: Date.now(), kind, msg }));
  };

  // Scroll only inside the log pane — never scrollIntoView (that jumps the whole room UI).
  useEffect(() => {
    const el = logPane.current;
    if (!el || !stickBottom.current) return;
    el.scrollTop = el.scrollHeight;
  }, [logs.length, open]);

  // LiveKit room lifecycle — who joins, tracks, speaking.
  useEffect(() => {
    if (!room) return;
    add("room", `connected as ${room.localParticipant.identity || "(no id yet)"} · state=${room.state}`);

    const onJoin = (p: { identity: string; name?: string }) => {
      add("join", `${whoLabel(p.identity, p.name)} joined`);
    };
    const onLeave = (p: { identity: string; name?: string }) => {
      add("leave", `${whoLabel(p.identity, p.name)} left`);
    };
    const onTrack = (pub: { kind?: Track.Kind; source?: Track.Source }, p: { identity: string; name?: string }) => {
      add("track", `${whoLabel(p.identity, p.name)} published ${pub.kind ?? "?"} / ${pub.source ?? "?"}`);
    };
    const onSpeak = () => {
      const speakers = room.activeSpeakers.map((p) => whoLabel(p.identity, p.name)).join(", ") || "(silence)";
      if (speakers === lastSpeakers.current) return;
      lastSpeakers.current = speakers;
      add("speak", speakers);
    };
    const onData = (payload: Uint8Array, participant?: { identity?: string } | undefined, _?: unknown, topic?: string) => {
      const from = participant?.identity ? whoLabel(participant.identity) : "server/unknown";
      add("data", `topic=${topic || "?"} from=${from} bytes=${payload.byteLength}`);
    };

    room.on(RoomEvent.ParticipantConnected, onJoin);
    room.on(RoomEvent.ParticipantDisconnected, onLeave);
    room.on(RoomEvent.TrackPublished, onTrack);
    room.on(RoomEvent.ActiveSpeakersChanged, onSpeak);
    room.on(RoomEvent.DataReceived, onData);

    for (const p of room.remoteParticipants.values()) {
      add("room", `already here: ${whoLabel(p.identity, p.name)} tracks=${p.trackPublications.size}`);
    }

    return () => {
      room.off(RoomEvent.ParticipantConnected, onJoin);
      room.off(RoomEvent.ParticipantDisconnected, onLeave);
      room.off(RoomEvent.TrackPublished, onTrack);
      room.off(RoomEvent.ActiveSpeakersChanged, onSpeak);
      room.off(RoomEvent.DataReceived, onData);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- bind once per room instance
  }, [room]);

  useEffect(() => {
    const sig = remotes.map((r) => r.identity).sort().join(",");
    if (sig === lastRemotes.current) return;
    lastRemotes.current = sig;
    const names = remotes.map((r) => whoLabel(r.identity, r.name)).join(" · ") || "(none)";
    add("room", `remotes=${remotes.length} lobby=${inLobby ? "yes" : "no"} · ${names}`);
  }, [remotes, inLobby]);

  useEffect(() => {
    const hint = live?.transcriptEmptyHint ?? null;
    if (hint === lastHint.current) return;
    lastHint.current = hint;
    if (hint) add("stt", hint);
  }, [live?.transcriptEmptyHint]);

  useEffect(() => {
    if (!dbg) return;
    const audio = dbg.agentAudio;
    // Ignore poll-age churn — only log when STT/secret/audio peaks/error change.
    const sig = JSON.stringify({
      secret: dbg.secretOk,
      stt: dbg.sttProviders,
      peaks: audio?.peaks,
      err: audio?.lastError,
      at: audio?.at ?? null,
    });
    if (sig === lastDiagSig.current) return;
    const first = !lastDiagSig.current;
    lastDiagSig.current = sig;
    if (first) {
      const age = dbg.agentAgeMs == null ? "never" : `${Math.round(dbg.agentAgeMs / 1000)}s ago`;
      add(
        "agent",
        `poll=${age} secret=${dbg.secretOk ? "ok" : "MISSING"} stt=[${dbg.sttProviders.join(", ") || "none"}]`,
      );
    }
    if (audio?.peaks?.length) {
      for (const p of audio.peaks) {
        add(
          "hear",
          `${whoLabel(p.identity)} peakRms=${p.peakRms} frames=${p.frames} utterances=${p.utterances}${p.tip ? ` ${p.tip}` : ""}`,
        );
      }
    } else if (!first && !audio) {
      add("agent", "still no hear posts — transcriber not attaching room audio");
    }
    if (audio?.lastError) add("stt", `agent error: ${audio.lastError}`);
  }, [dbg]);

  useEffect(() => {
    if (live?.aiError) {
      add("ai", `${live.aiError.stage}: ${live.aiError.message}`);
    }
  }, [live?.aiError?.at, live?.aiError?.message, live?.aiError?.stage]);

  useEffect(() => {
    for (const s of transcript) {
      if (seenTranscript.current.has(s.id)) continue;
      seenTranscript.current.add(s.id);
      const who = s.speakerRole === "candidate" ? "Candidate" : s.speakerName || "Interviewer";
      add("say", `${who}: ${s.text}`);
    }
  }, [transcript]);

  useEffect(() => {
    const sig = `${board.coding}|${board.whiteboard}|${board.status}|${board.task?.id ?? ""}|${board.task?.title ?? ""}`;
    if (sig === lastBoardSig.current) return;
    lastBoardSig.current = sig;
    const status = board.status ? TASK_STATUS_LABELS[board.status] : "idle";
    add(
      "board",
      `coding=${board.coding} whiteboard=${board.whiteboard} status=${status}${board.task ? ` task="${board.task.title}"` : ""}`,
    );
  }, [board]);

  useEffect(() => {
    if (!coding) return;
    const sig = `${remoteCoding?.taskId ?? ""}:${coding.code.length}:${coding.code.slice(-80)}`;
    if (sig === lastCodeSig.current) return;
    lastCodeSig.current = sig;
    const preview = coding.code.slice(-500);
    add("type", `[${coding.language}] ${coding.code.length} chars · …${preview.replace(/\s+/g, " ")}`);
  }, [coding, remoteCoding?.taskId]);

  useEffect(() => {
    if (!remoteWhiteboard?.data) return;
    add("draw", `whiteboard snapshot ${remoteWhiteboard.data.length} chars (task ${remoteWhiteboard.taskId})`);
  }, [remoteWhiteboard?.taskId, remoteWhiteboard?.data?.length]);

  const copyLogs = async () => {
    const header = [
      `round debug · ${candidateName ?? "candidate"} · status=${live?.status ?? "?"}`,
      `agentAgeMs=${dbg?.agentAgeMs ?? "null"} secretOk=${dbg?.secretOk} stt=${dbg?.sttProviders?.join(",") ?? ""}`,
      `transcriptLines=${transcript.length} hint=${live?.transcriptEmptyHint ?? ""}`,
      `agentAudio=${JSON.stringify(dbg?.agentAudio ?? null)}`,
      "--- process log ---",
    ].join("\n");
    const body = logs.map((l) => `${hhmmss(l.t)}\t${l.kind}\t${l.msg}`).join("\n");
    const tx = transcript
      .map((s) => `${s.speakerRole}\t${s.startMs}-${s.endMs}\t${s.text}`)
      .join("\n");
    const text = `${header}\n${body}\n--- transcript ---\n${tx || "(empty)"}\n`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="shrink-0 border-t bg-zinc-950 text-zinc-100">
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
        <ScrollText className="h-3.5 w-3.5 text-emerald-400" />
        <span className="text-xs font-semibold tracking-wide text-emerald-300">Live debug</span>
        <span className="text-[10px] text-zinc-400">
          {candidateName ?? "Candidate"} · say {transcript.length} · log {logs.length}
          {live?.status ? ` · ${live.status}` : ""}
          {dbg?.agentAgeMs != null ? ` · agent ${Math.round(dbg.agentAgeMs / 1000)}s` : " · agent ?"}
          {dbg?.sttProviders?.length ? ` · ${dbg.sttProviders.join("→")}` : ""}
          {dbg?.agentAudio ? " · hear=yes" : " · hear=no"}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 gap-1 px-2 text-zinc-300 hover:bg-zinc-800 hover:text-white"
          onClick={() => void copyLogs()}
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied" : "Copy logs"}
        </Button>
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
        <div className="grid h-[36vh] max-h-[36vh] grid-cols-1 gap-0 border-t border-zinc-800 lg:grid-cols-3">
          <section className="flex min-h-0 flex-col border-b border-zinc-800 p-2 lg:border-b-0 lg:border-r">
            <h3 className="mb-1 shrink-0 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Process log (join / speak / hear / say / type)
            </h3>
            <div
              ref={logPane}
              className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain font-mono text-[11px] leading-snug"
              onScroll={(e) => {
                const el = e.currentTarget;
                stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
              }}
            >
              {logs.length === 0 && <p className="text-zinc-500">Waiting for room events…</p>}
              {logs.map((l, i) => (
                <div key={`${l.t}-${i}`} className="flex gap-2">
                  <span className="shrink-0 text-zinc-500">{hhmmss(l.t)}</span>
                  <span
                    className={cn(
                      "w-12 shrink-0 uppercase",
                      l.kind === "say" && "text-sky-400",
                      l.kind === "type" && "text-amber-400",
                      l.kind === "stt" && "text-rose-400",
                      l.kind === "ai" && "text-fuchsia-400",
                      l.kind === "board" && "text-lime-400",
                      l.kind === "room" && "text-zinc-400",
                      l.kind === "join" && "text-emerald-400",
                      l.kind === "leave" && "text-orange-400",
                      l.kind === "track" && "text-cyan-400",
                      l.kind === "speak" && "text-teal-300",
                      l.kind === "hear" && "text-yellow-300",
                      l.kind === "agent" && "text-green-300",
                      l.kind === "data" && "text-zinc-500",
                      l.kind === "draw" && "text-violet-400",
                    )}
                  >
                    {l.kind}
                  </span>
                  <span className="min-w-0 break-words text-zinc-200">{l.msg}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="min-h-0 overflow-auto border-b border-zinc-800 p-2 lg:border-b-0 lg:border-r">
            <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Transcript ({transcript.length})
            </h3>
            {!transcript.length ? (
              <div className="space-y-1 text-[11px] text-rose-300">
                <p>{live?.transcriptEmptyHint || "No transcript lines yet."}</p>
                {dbg?.agentAudio?.peaks?.length ? (
                  <p className="text-yellow-300">
                    Agent audio:{" "}
                    {dbg.agentAudio.peaks
                      .map((p) => `${whoLabel(p.identity)} rms=${p.peakRms} utt=${p.utterances}`)
                      .join(" · ")}
                  </p>
                ) : (
                  <p className="text-zinc-500">No agent audio diag yet (waiting for hear posts).</p>
                )}
                {dbg?.agentAudio?.lastError ? <p>Last STT error: {dbg.agentAudio.lastError}</p> : null}
              </div>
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
              <p className="mt-2 border-t border-zinc-800 pt-2 text-[11px] text-zinc-400">Summary: {live.liveSummary}</p>
            ) : null}
            {live?.aiError ? (
              <p className="mt-1 text-[11px] text-rose-300">
                AI error ({live.aiError.stage}): {live.aiError.message}
              </p>
            ) : null}
          </section>

          <section className="min-h-0 overflow-auto p-2">
            <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Candidate writing</h3>
            <p className="mb-1 text-[10px] text-zinc-500">
              boards: coding={String(board.coding)} whiteboard={String(board.whiteboard)} ·{" "}
              {board.status ? TASK_STATUS_LABELS[board.status] : "no task"}
              {board.task ? ` · ${board.task.title}` : ""}
            </p>
            {coding ? (
              <pre className="max-h-56 overflow-auto rounded border border-zinc-800 bg-zinc-900 p-2 font-mono text-[11px] text-amber-100">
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
              <p className="mt-2 text-[11px] text-zinc-400">Copilot events: {live.copilot.map((c) => c.trigger).join(", ")}</p>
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
