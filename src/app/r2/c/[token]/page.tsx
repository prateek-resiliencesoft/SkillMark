"use client";

import "@livekit/components-styles";
import { CandidateFeedbackCard } from "@/components/round-two/candidate-feedback";
import { CandidateWaitingRoom } from "@/components/round-two/candidate-waiting-room";
import { candidateAccessMessage, nextAccessCheckMs, type CandidateAccess } from "@/lib/round-two/candidate-access";
import { useRoundTwoCandidateCapture } from "@/components/round-two/room/candidate-capture";
import { BoardSurfaces, CandidateTaskCard, useRoundTwoBoards, type BoardControls } from "@/components/round-two/room/boards";
import { TaskHistory } from "@/components/round-two/room/task-history";
import { useToast } from "@/hooks/use-toast";
import { AudioUnlock, LK_THEME } from "@/components/round-two/room/lk-theme";
import { RoomControls, useStartScreenShare } from "@/components/round-two/room/controls";
import { VideoStage } from "@/components/round-two/room/stage";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  LiveKitRoom,
  PreJoin,
  RoomAudioRenderer,
  useDataChannel,
  useLocalParticipant,
  useLocalParticipantPermissions,
  useRoomContext,
  type LocalUserChoices,
} from "@livekit/components-react";
import { collectDeviceInfo } from "@/lib/device-info";
import { isServerPacket, type BoardKind, type BoardReplay } from "@/lib/round-two/boards";
import { R2_ROOM_OPTIONS, r2CameraCapture } from "@/lib/round-two/media";
import { DATA_TOPICS } from "@/lib/round-two/types";
import { AlertCircle, Loader2, MonitorUp } from "lucide-react";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

type Info = {
  title: string;
  status: string;
  scheduledAt: string | null;
  durationMin: number;
  candidateName: string;
  organizationName: string;
  videoReady: boolean;
  feedbackGiven?: boolean;
  /** Server clock and the server's access decision (waiting room / open / closed). */
  serverNow?: string;
  access?: CandidateAccess;
};

export default function CandidateRoundTwoPage() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [joining, setJoining] = useState(false);
  const [conn, setConn] = useState<{ url: string; token: string; choices: LocalUserChoices } | null>(null);
  const [left, setLeft] = useState(false);
  const [inAppBrowser, setInAppBrowser] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  useEffect(() => {
    setInAppBrowser(!!collectDeviceInfo()?.isInAppBrowser);
  }, []);

  /** Server now − device now, so the countdown ignores a wrong device clock. */
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [checkSeq, setCheckSeq] = useState(0);
  const loadedRef = useRef(false);
  const recheck = useCallback(() => setCheckSeq((n) => n + 1), []);

  useEffect(() => {
    fetch(`/api/round-two/candidate?token=${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || "This interview link is not valid");
        const next = body as Info;
        const serverMs = next.serverNow ? Date.parse(next.serverNow) : NaN;
        if (Number.isFinite(serverMs)) setClockOffsetMs(serverMs - Date.now());
        loadedRef.current = true;
        setInfo(next);
      })
      .catch((e: Error) => {
        // A failed re-check keeps the waiting room; only the first load shows the error.
        if (!loadedRef.current) setError(e.message);
      });
  }, [token, checkSeq]);

  // Waiting room: re-check with the server every minute, and right when the countdown ends.
  const waitingMs = info?.access?.state === "waiting" ? info.access.msUntilOpen : null;
  useEffect(() => {
    if (waitingMs === null) return;
    const t = window.setTimeout(recheck, nextAccessCheckMs(waitingMs));
    return () => window.clearTimeout(t);
  }, [waitingMs, checkSeq, recheck]);

  const join = async (choices: LocalUserChoices) => {
    setJoining(true);
    setError(null);
    try {
      const device = collectDeviceInfo();
      const r = await fetch("/api/round-two/candidate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, consent: true, ...(device ? { device } : {}) }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok && body.access) {
        // Not open yet (or no longer): the server decides; show the matching screen.
        setInfo((prev) => (prev ? { ...prev, access: body.access as CandidateAccess } : prev));
        if (body.serverNow) setClockOffsetMs(Date.parse(body.serverNow) - Date.now());
      }
      if (!r.ok) throw new Error(body.error || "Couldn't join");
      setConn({ url: body.url, token: body.token, choices });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't join");
    } finally {
      setJoining(false);
    }
  };

  if (left) return <LeftScreen token={token} />;

  if (conn) {
    return (
      <LiveKitRoom
        serverUrl={conn.url}
        token={conn.token}
        connect
        options={R2_ROOM_OPTIONS}
        audio={false}
        video={false}
        onDisconnected={() => setLeft(true)}
        className="!h-[100dvh] overflow-hidden !bg-background text-foreground"
      >
        <CandidateRoom choices={conn.choices} linkToken={token} />
        <RoomAudioRenderer />
        <AudioUnlock />
      </LiveKitRoom>
    );
  }

  if (!info) {
    return (
      <Centered>
        {error ? (
          <>
            <AlertCircle className="h-8 w-8 text-destructive" />
            <h1 className="text-lg font-semibold">We couldn&apos;t open this interview</h1>
            <p className="max-w-sm text-sm text-muted-foreground">{error}. Please check the link in your email or contact the hiring team.</p>
          </>
        ) : (
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        )}
      </Centered>
    );
  }

  const when = info.scheduledAt ? new Date(info.scheduledAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : null;
  // Older API without `access`: same rule as before (status only).
  const accessState = info.access?.state ?? (info.status === "scheduled" || info.status === "live" ? "open" : info.status === "ended" ? "completed" : "invalid");
  const closed = accessState !== "open" && accessState !== "waiting";
  const waiting = accessState === "waiting" && !!info.access?.opensAt;

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-5 bg-background px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] text-foreground sm:gap-6 sm:p-6">
      {inAppBrowser && (
        <div className="flex w-full max-w-lg flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              In-app browser detected. For reliable audio and video, copy this link and open it in Safari or Chrome.
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 shrink-0"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(window.location.href);
                setLinkCopied(true);
                window.setTimeout(() => setLinkCopied(false), 2000);
              } catch {
                /* ignore */
              }
            }}
          >
            {linkCopied ? "Copied" : "Copy link"}
          </Button>
        </div>
      )}
      <div className="max-w-lg text-center">
        <h1 className="text-xl font-bold">Hi {info.candidateName}</h1>
        <p className="text-sm text-muted-foreground">
          {info.organizationName ? `${info.organizationName} · ` : ""}
          {info.title}
          {when ? ` · ${when}` : ""}
        </p>
      </div>
      {waiting ? (
        <CandidateWaitingRoom opensAt={info.access!.opensAt!} clockOffsetMs={clockOffsetMs} durationMin={info.durationMin} onDue={recheck} />
      ) : closed ? (
        accessState === "completed" ? (
          <>
            <p className="text-sm text-muted-foreground">{candidateAccessMessage("completed")}</p>
            {!info.feedbackGiven && <CandidateFeedbackCard token={token} />}
          </>
        ) : (
          <div className="flex max-w-lg items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-left text-sm" role="alert">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <span>{candidateAccessMessage(accessState)}</span>
          </div>
        )
      ) : !info.videoReady ? (
        <p className="text-sm text-muted-foreground">Video isn&apos;t available right now. Please try again in a few minutes.</p>
      ) : (
        <>
          <p className="max-w-lg text-center text-sm text-muted-foreground">
            Check your camera and microphone below. Use a quiet place and a laptop if you can.
          </p>
          <label className="flex max-w-lg items-start gap-2 rounded-lg border bg-card p-3 text-sm text-card-foreground">
            <Checkbox className="mt-0.5" checked={consent} onCheckedChange={(v) => setConsent(v === true)} />
            <span>
              I understand this interview is conducted live by the hiring team, that the audio is recorded and transcribed
              with AI assistance, and that photos are taken from my camera during the interview, to help the panel take
              notes and write their evaluation.
            </span>
          </label>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className={consent ? "w-full max-w-lg overflow-hidden rounded-xl" : "pointer-events-none w-full max-w-lg overflow-hidden rounded-xl opacity-50"} {...LK_THEME}>
            <PreJoin
              defaults={{ username: info.candidateName }}
              userLabel="Your name"
              joinLabel={joining ? "Joining…" : "Join interview"}
              persistUserChoices
              onSubmit={(choices) => void join(choices)}
            />
          </div>
        </>
      )}
    </div>
  );
}

/** After leaving: if the interview has ended, a short optional feedback form; otherwise the rejoin note. */
function LeftScreen({ token }: { token: string }) {
  const [info, setInfo] = useState<Info | null | undefined>(undefined);
  useEffect(() => {
    fetch(`/api/round-two/candidate?token=${encodeURIComponent(token)}`)
      .then((r) => (r.ok ? (r.json() as Promise<Info>) : null))
      .then(setInfo)
      .catch(() => setInfo(null));
  }, [token]);
  if (info === undefined) return <Centered><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></Centered>;
  if (info?.status === "ended") {
    return (
      <Centered>
        <h1 className="text-xl font-bold">Thanks for your time</h1>
        <p className="text-sm text-muted-foreground">The interview has ended. The hiring team will be in touch.</p>
        {!info.feedbackGiven && <CandidateFeedbackCard token={token} />}
      </Centered>
    );
  }
  return (
    <Centered>
      <h1 className="text-xl font-bold">Thanks for your time</h1>
      <p className="text-sm text-muted-foreground">You&apos;ve left the interview. If this was a mistake, reopen your link to rejoin.</p>
      <Button onClick={() => window.location.reload()}>Rejoin</Button>
    </Centered>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full min-h-screen flex-col items-center justify-center gap-4 bg-background p-6 text-center text-foreground">{children}</div>;
}

const BOARD_API = "/api/round-two/candidate/board";

/** Lobby until the host admits (publish permission arrives), then the call. */
function CandidateRoom({ choices, linkToken }: { choices: LocalUserChoices; linkToken: string }) {
  const room = useRoomContext();
  const perms = useLocalParticipantPermissions();
  const { localParticipant, isScreenShareEnabled } = useLocalParticipant();
  const admitted = perms?.canPublish === true;
  // Audio recording + camera snapshots, like round 1 (accepted on the join screen).
  useRoundTwoCandidateCapture(linkToken, admitted);
  const loadReplay = useCallback(async (): Promise<BoardReplay | null> => {
    const res = await fetch(`${BOARD_API}?token=${encodeURIComponent(linkToken)}`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as BoardReplay) : null;
  }, [linkToken]);
  const persist = useCallback(
    (kind: BoardKind, taskId: string, data: string, keepalive: boolean) =>
      fetch(BOARD_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: linkToken, kind, taskId, data }),
        // keepalive bodies are capped at 64 KB by browsers; bigger flushes rely on the last throttled save.
        keepalive: keepalive && data.length < 60_000,
      }).then((r) => {
        if (!r.ok && r.status !== 409) throw new Error(String(r.status));
      }),
    [linkToken],
  );
  const boards = useRoundTwoBoards({ side: "candidate", enabled: admitted, loadReplay, persist });
  const startShare = useStartScreenShare();
  const { toast } = useToast();
  const controls = useRef<BoardControls>({});
  const [submitting, setSubmitting] = useState(false);
  const [mobileTab, setMobileTab] = useState<"task" | "workspace">("task");
  const task = boards.state.task;
  const taskId = task?.id ?? null;
  const announced = useRef<string | null>(null);
  useEffect(() => {
    // A task arrives (or was already open when we joined): tell the candidate once.
    if (!admitted || !taskId || announced.current === taskId) return;
    announced.current = taskId;
    toast({ title: "New task from your interviewer", description: "It's open on your screen." });
  }, [admitted, taskId, toast]);
  const submit = async () => {
    if (!task) return;
    setSubmitting(true);
    try {
      let data: string | null;
      let preview: string | undefined;
      if (task.kind === "coding") data = controls.current.coding?.() ?? null;
      else {
        const w = await controls.current.whiteboard?.();
        data = w?.data ?? null;
        preview = w?.preview ?? undefined;
      }
      if (!data) {
        toast({ title: "Nothing to submit yet", description: task.kind === "coding" ? "Write some code first." : "Draw something first." });
        return;
      }
      const res = await fetch(BOARD_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: linkToken, kind: task.kind, taskId: task.id, data, submit: true, runOutput: controls.current.lastRun?.() ?? undefined, preview }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Couldn't submit");
      boards.setState(body.state);
      toast({ title: "Answer submitted ✓", description: "The interviewers can see it now." });
    } catch (e) {
      toast({ title: "Couldn't submit", description: e instanceof Error ? e.message : "Try again", variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };
  const [shareAsk, setShareAsk] = useState<string | null>(null);
  useDataChannel(DATA_TOPICS.shareRequest, (msg) => {
    if (!isServerPacket(msg.from)) return;
    try {
      const by = (JSON.parse(new TextDecoder().decode(msg.payload)) as { by?: unknown }).by;
      setShareAsk(typeof by === "string" && by ? by : "The interviewer");
    } catch {
      setShareAsk("The interviewer");
    }
  });
  useEffect(() => {
    if (isScreenShareEnabled) setShareAsk(null);
  }, [isScreenShareEnabled]);
  const published = useRef(false);

  useEffect(() => {
    if (!admitted || published.current) return;
    published.current = true;
    void localParticipant.setMicrophoneEnabled(choices.audioEnabled, choices.audioEnabled ? { deviceId: choices.audioDeviceId } : undefined);
    void localParticipant.setCameraEnabled(
      choices.videoEnabled,
      choices.videoEnabled ? r2CameraCapture(choices.videoDeviceId) : undefined,
    );
  }, [admitted, choices, localParticipant]);

  if (!admitted) {
    return (
      <Centered>
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        <h1 className="text-lg font-semibold">Waiting for the interviewer to let you in</h1>
        <p className="max-w-sm text-sm text-muted-foreground">Please keep this tab open. You&apos;ll join automatically.</p>
        <Button variant="outline" onClick={() => void room.disconnect()}>
          Leave
        </Button>
      </Centered>
    );
  }

  const boardsOpen = !!task && (boards.state.coding || boards.state.whiteboard);
  const banner = shareAsk && (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
      <span>
        <strong>{shareAsk}</strong> asked you to share your screen. Pick the window you&apos;re working in.
      </span>
      <span className="flex gap-2">
        <Button size="sm" onClick={() => void startShare()}>
          <MonitorUp className="mr-1.5 h-4 w-4" /> Share screen
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setShareAsk(null)}>
          Not now
        </Button>
      </span>
    </div>
  );

  if (boardsOpen && task) {
    // Working layout: desktop split grid; mobile uses a 2-tab switcher with pinned controls.
    return (
      <div className="flex h-full min-h-0 flex-col gap-2 overflow-hidden bg-background px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:gap-3 sm:p-3">
        {banner}
        <div className="flex shrink-0 gap-1 rounded-lg border bg-muted/30 p-1 lg:hidden" role="tablist" aria-label="Interview view">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "task"}
            onClick={() => setMobileTab("task")}
            className={`flex-1 rounded-md py-2 text-xs font-medium transition-colors ${
              mobileTab === "task" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            Video &amp; Task
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "workspace"}
            onClick={() => setMobileTab("workspace")}
            className={`flex-1 rounded-md py-2 text-xs font-medium transition-colors ${
              mobileTab === "workspace" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            {task.kind === "coding" ? "Code Editor" : "Whiteboard"}
          </button>
        </div>
        <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)]">
          <div className={`min-h-0 flex-col gap-2 ${mobileTab === "task" ? "flex" : "hidden lg:flex"}`}>
            <VideoStage className="h-32 min-h-0 flex-none lg:h-40" />
            <CandidateTaskCard task={task} status={boards.state.status} submitting={submitting} onSubmit={() => void submit()} className="min-h-[160px] flex-1 overflow-auto" />
            <TaskHistory items={boards.history} activeId={task.id} className="max-h-24 shrink-0 overflow-auto" />
            <div className="hidden lg:block">
              <RoomControls onLeave={() => void room.disconnect()} />
            </div>
          </div>
          <BoardSurfaces
            state={boards.state}
            writer
            showTask={false}
            onSnapshot={boards.publishSnapshot}
            remoteCoding={boards.remoteCoding}
            remoteWhiteboard={boards.remoteWhiteboard}
            roundTwo={{ token: linkToken }}
            controls={controls}
            className={`min-h-0 ${mobileTab === "workspace" ? "flex-1" : "hidden lg:block"}`}
          />
        </div>
        <div className="shrink-0 lg:hidden">
          <RoomControls onLeave={() => void room.disconnect()} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 bg-background px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:p-3">
      {banner}
      <VideoStage className="min-h-[200px] flex-1" />
      <TaskHistory items={boards.history} className="max-h-24 shrink-0 overflow-auto" />
      <div className="shrink-0">
        <RoomControls onLeave={() => void room.disconnect()} />
      </div>
    </div>
  );
}
