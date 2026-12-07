"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc/client";
import { Card, CardContent } from "@/components/ui/card";
import { Link2Off } from "lucide-react";
import { PreparingScreen } from "@/components/session/preparing-screen";
import {
  CandidateThankYou,
  InviteExpiredScreen,
  LinkExpiredScreen,
  UpdatingRetryScreen,
} from "@/components/session/candidate-end-screens";
import { canRestartFromLink } from "@/lib/session-link";
import { collectDeviceInfo } from "@/lib/preflight";
import { isTransientError, TRANSIENT_POLL_MS, transientRetryDelayMs } from "@/lib/transient-error";

export default function InvitePage() {
  const params = useParams();
  const token = params.token as string;
  const router = useRouter();
  const utils = trpc.useUtils();

  const [completed, setCompleted] = useState(false);
  const sessionCreationAttempted = useRef(false);

  const candidate = trpc.candidate.getByToken.useQuery(
    { token },
    {
      // Deploy restarts / 5xx / network: retry behind the "We're updating" screen.
      // A 4xx (invalid / revoked link) is a real answer and is shown at once.
      retry: (failureCount, err) => isTransientError(err) && failureCount < 4,
      retryDelay: transientRetryDelayMs,
      refetchInterval: (data, query) => (!data && isTransientError(query.state.error) ? TRANSIENT_POLL_MS : false),
    },
  );
  // The server decides expiry (expiresAt, session state, post-expiry hard cap).
  const linkExpired = !!(candidate.data as { expired?: boolean } | undefined)?.expired;

  const sessionPath = `/i/invite/${token}/session`;

  const linkOpened = useRef(false);
  useEffect(() => {
    if (!token || !candidate.data || linkOpened.current) return;
    if (linkExpired) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const session = (candidate.data as any).session;
    if (session && (session.status === "COMPLETED" || session.status === "ABANDONED" || session.status === "DISQUALIFIED")) {
      return;
    }
    linkOpened.current = true;
    void fetch("/api/session/preflight", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token,
        sessionId: session?.id,
        type: "link_opened",
        status: "done",
        device: collectDeviceInfo(),
      }),
      keepalive: true,
    }).catch(() => {});
  }, [token, candidate.data, linkExpired]);

  const goToSession = useCallback(() => {
    router.push(sessionPath);
  }, [router, sessionPath]);

  const createSession = trpc.session.createFromInvite.useMutation({
    onSuccess: async () => {
      // Drop stale getByToken cache (no session) so the session page does not
      // bounce back here and leave the candidate stuck on PreparingScreen.
      await utils.candidate.getByToken.invalidate({ token });
      goToSession();
    },
  });

  useEffect(() => {
    router.prefetch(sessionPath);
  }, [router, sessionPath]);

  useEffect(() => {
    if (!candidate.data || completed) return;
    if (createSession.isPending || createSession.isError) return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const session = (candidate.data as any).session;
    // Abandoned attempt: fall through and create a fresh one (server supersedes the old).
    if (session && !canRestartFromLink(session.status)) {
      // One-time link: finished / already-running interviews never reopen here.
      if (
        session.status === "COMPLETED" ||
        (session.status === "IN_PROGRESS" && session.interviewBeganAt)
      ) {
        setCompleted(true);
      } else {
        goToSession();
      }
      return;
    }

    // Expired link: never create a session (the expired page is shown below).
    if (linkExpired) {
      return;
    }

    if (!sessionCreationAttempted.current) {
      sessionCreationAttempted.current = true;
      createSession.mutate({ inviteToken: token });
    }
  }, [
    candidate.data,
    completed,
    linkExpired,
    createSession,
    createSession.isPending,
    createSession.isError,
    token,
    goToSession,
  ]);

  // Loading (or retrying a transient failure)
  if (candidate.isLoading) {
    return candidate.failureCount > 0 ? <UpdatingRetryScreen attempt={candidate.failureCount} /> : <PreparingScreen />;
  }

  // Server briefly unavailable (deploy / 5xx / network): keep retrying, never a raw error.
  if (candidate.isError && !candidate.data && isTransientError(candidate.error)) {
    return <UpdatingRetryScreen attempt={candidate.failureCount} />;
  }

  // Error / invalid or revoked token
  if (candidate.isError || !candidate.data) {
    if (/expired/i.test(candidate.error?.message ?? "")) {
      return <InviteExpiredScreen />;
    }
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-muted/30 p-4">
        <Card className="w-full max-w-md">
          <CardContent className="py-12 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <Link2Off className="h-6 w-6 text-muted-foreground" />
            </div>
            <h2 className="text-xl font-semibold">Invalid Invite Link</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              This invite link is invalid or the interview is no longer available.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const session = (candidate.data as any).session;

  if (linkExpired) {
    return <InviteExpiredScreen expiresAt={candidate.data.expiresAt} />;
  }

  if (session?.status === "COMPLETED") {
    return <CandidateThankYou sessionId={session?.id ?? null} inviteToken={token} />;
  }

  // One-time link already used (finished, or running in another tab)
  if (
    completed ||
    session?.status === "COMPLETED" ||
    (session?.status === "IN_PROGRESS" && session?.interviewBeganAt)
  ) {
    return <LinkExpiredScreen reason="used" />;
  }

  if (createSession.isError && /expired/i.test(createSession.error?.message ?? "")) {
    return <InviteExpiredScreen expiresAt={candidate.data.expiresAt} />;
  }

  if (createSession.isError) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-muted/30 p-4">
        <Card className="w-full max-w-md">
          <CardContent className="py-12 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <Link2Off className="h-6 w-6 text-muted-foreground" />
            </div>
            <h2 className="text-xl font-semibold">Could not start interview</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {createSession.error?.message ||
                "Failed to create your session. Refresh the page or contact the hiring team."}
            </p>
            <button
              type="button"
              className="mt-4 text-sm font-medium text-primary hover:underline"
              onClick={() => {
                sessionCreationAttempted.current = false;
                createSession.reset();
                createSession.mutate({ inviteToken: token });
              }}
            >
              Try again
            </button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Creating session / navigating
  return <PreparingScreen />;
}
