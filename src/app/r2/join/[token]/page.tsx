"use client";

import { CandidateWaitingRoom } from "@/components/round-two/candidate-waiting-room";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc/client";
import { Loader2, Video } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PANEL_GUEST_COOKIE } from "@/lib/panel-guest-session";

/** Panel invite landing: enter a display name and join directly as a temporary guest. */
export default function RoundTwoInvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  // Re-checked so an early start or a new time reaches a panelist who is waiting.
  const info = trpc.roundTwo.inviteInfo.useQuery({ token }, { retry: false, refetchOnWindowFocus: false, refetchInterval: 30_000 });
  const guestJoin = trpc.roundTwo.guestJoin.useMutation();
  const [name, setName] = useState("");

  // Before the start time, show the countdown; the room opens by itself when it is due.
  const startsAt = info.data?.status === "scheduled" ? info.data.scheduledAt : null;
  const clockOffsetMs = info.data ? Date.parse(info.data.serverNow) - info.dataUpdatedAt : 0;
  const early = !!startsAt && Date.parse(startsAt) > Date.now() + clockOffsetMs;
  const roomId = guestJoin.data?.roundTwoId;

  useEffect(() => {
    if (roomId && !early) router.replace(`/r2/${roomId}/room`);
  }, [roomId, early, router]);

  const when = info.data?.scheduledAt
    ? new Date(info.data.scheduledAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : null;

  const joinDirectly = () => {
    const displayName = name.trim();
    if (!displayName) return;
    guestJoin.mutate(
      { token, name: displayName },
      {
        onSuccess: (result) => {
          document.cookie = `${PANEL_GUEST_COOKIE}=${encodeURIComponent(result.guestSession)}; Path=/; Max-Age=28800; SameSite=Lax${window.location.protocol === "https:" ? "; Secure" : ""}`;
        },
      },
    );
  };

  const actions = info.data && (
    <form
      className="space-y-3 text-left"
      onSubmit={(event) => {
        event.preventDefault();
        joinDirectly();
      }}
    >
      <p className="text-sm text-muted-foreground">Enter the name you want other interview participants to see.</p>
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Your name"
        autoComplete="name"
        autoFocus
        maxLength={120}
        className="h-10 w-full rounded-md border bg-background px-3 text-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring"
      />
      {guestJoin.error && <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{guestJoin.error.message}</p>}
      <Button className="w-full" type="submit" disabled={!name.trim() || guestJoin.isLoading}>
        {guestJoin.isLoading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Joining…</> : "Join interview"}
      </Button>
      <p className="text-center text-xs text-muted-foreground">No email or Google sign-in required.</p>
    </form>
  );

  if (info.data && startsAt && early) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/30 p-6">
        <CandidateWaitingRoom
          opensAt={startsAt}
          clockOffsetMs={clockOffsetMs}
          durationMin={info.data.durationMin}
          onDue={() => void info.refetch()}
          heading="You're on the interview panel"
          message={`${info.data.organizationName ? `${info.data.organizationName} · ` : ""}${info.data.title}`}
          footnote="Keep this page open. The interview room opens by itself at the scheduled time."
        >
          <div className="w-full">
            {roomId ? <p className="text-sm text-muted-foreground">Joining the interview…</p> : actions}
          </div>
        </CandidateWaitingRoom>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-6">
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 shadow-sm">
        {info.isLoading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : !info.data ? (
          <p className="text-center text-sm text-muted-foreground">This invite link is no longer valid. Ask the host for a new one.</p>
        ) : (
          <div className="space-y-5 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Video className="h-6 w-6" />
            </span>
            <div>
              <h1 className="text-xl font-bold">You&apos;re invited to an interview panel</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {info.data.organizationName ? `${info.data.organizationName} · ` : ""}
                {info.data.title}
              </p>
              {when && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {when} · {info.data.durationMin} min
                </p>
              )}
            </div>

            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
