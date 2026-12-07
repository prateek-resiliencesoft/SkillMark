"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */

import { AntiCheatingGuard } from "@/components/session/anti-cheating-banner";
import { MobileProctorGuard } from "@/components/session/mobile-proctor-guard";
import { StrikeBadge } from "@/components/session/strike-badge";
import { DisqualifiedScreen, HeadMovementGuard } from "@/components/session/head-movement-guard";
import { IntervieweeOnboarding } from "@/components/session/interviewee-onboarding";
import { ScreenShareGate } from "@/components/session/screen-share-gate";
import { PreparingScreen } from "@/components/session/preparing-screen";
import {
  CandidateThankYou,
  InviteExpiredScreen,
  LinkExpiredScreen,
  UpdatingRetryScreen,
} from "@/components/session/candidate-end-screens";
import { Card, CardContent } from "@/components/ui/card";
import { useInterviewLinkGuard } from "@/hooks/use-interview-link-guard";
import { effectiveIntegrityConfig } from "@/lib/integrity/config";
import { trpc } from "@/lib/trpc/client";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useCandidateLanguage } from "@/hooks/use-candidate-language";
import { canRestartFromLink, startSessionWithRetry } from "@/lib/session-link";
import { isTransientError, TRANSIENT_POLL_MS, transientRetryDelayMs } from "@/lib/transient-error";

const ChatInterface = dynamic(
  () => import("@/components/session/chat-interface").then((m) => m.ChatInterface),
  { ssr: false, loading: () => <PreparingScreen /> },
);
const VoiceInterface = dynamic(
  () => import("@/components/session/voice-interface").then((m) => m.VoiceInterface),
  { ssr: false, loading: () => <PreparingScreen /> },
);

export default function InviteSessionPage() {
  const params = useParams();
  const token = params.token as string;
  const router = useRouter();

  const [completed, setCompleted] = useState(false);
  // Set as soon as the interview starts finishing (before saves complete).
  const endingRef = useRef(false);
  const [completionReason, setCompletionReason] = useState<string | undefined>();
  const [disqualified, setDisqualified] = useState(false);
  const [onboardingDone, setOnboardingDone] = useState(false);
  const [linkExpired, setLinkExpired] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  /** A start request was sent for this session (it may have landed even if it errored). */
  const [startRequested, setStartRequested] = useState(false);

  const handleComplete = (reason?: string) => {
    setCompletionReason(reason);
    setCompleted(true);
  };

  const candidate = trpc.candidate.getByToken.useQuery(
    { token },
    {
      // Deploy restarts / 5xx / network: retry (never bounce a live candidate away);
      // a 4xx (invalid / revoked link) still goes back to the invite page.
      retry: (failureCount, err) => isTransientError(err) && failureCount < 4,
      retryDelay: transientRetryDelayMs,
      refetchInterval: (data, query) => (!data && isTransientError(query.state.error) ? TRANSIENT_POLL_MS : false),
      // Always revalidate — invite page may have cached a pre-session payload.
      refetchOnMount: "always",
      staleTime: 0,
    },
  );
  // Server verdict (expiresAt, session state, post-expiry hard cap) from the latest fetch.
  const serverExpired = !!(candidate.data as { expired?: boolean } | undefined)?.expired;

  useEffect(() => {
    if (candidate.isError) {
      if (!isTransientError(candidate.error)) router.replace(`/i/invite/${token}`);
      return;
    }
    if (!candidate.data || candidate.isFetching) return;
    const session = (candidate.data as any).session;
    // Only bounce after a fresh fetch confirms there is still no session. An
    // abandoned attempt goes back too: the invite page starts a fresh one.
    if (!session || (canRestartFromLink(session.status) && !startRequested)) {
      router.replace(`/i/invite/${token}`);
    }
  }, [candidate.data, candidate.isError, candidate.error, candidate.isFetching, token, router, startRequested]);

  // The live guard / start call reported the link closed: re-ask the server so a deadline
  // shows the expired page (an interrupted attempt keeps its restart screen).
  const refetchCandidate = candidate.refetch;
  useEffect(() => {
    if (linkExpired) void refetchCandidate();
  }, [linkExpired, refetchCandidate]);

  const session = (candidate.data as any)?.session ?? null;
  const interview = (candidate.data as any)?.interview;
  const { candidateLanguage, chooseLanguage } = useCandidateLanguage(session?.id, interview?.language, session?.language);

  // Heartbeats from the first start request: a start that landed but whose
  // response was lost must not go stale while the candidate retries.
  useInterviewLinkGuard({
    sessionId: session?.id,
    active: (onboardingDone || startRequested) && !completed && !disqualified && !linkExpired,
    onExpired: () => setLinkExpired(true),
    // Until the start is confirmed the interview has not begun: no local cut-off and no
    // abandon beacon (a start that landed anyway goes stale server-side and restarts cleanly).
    isEnding: () => endingRef.current || !onboardingDone,
  });

  // Onboarding accepted → mark the interview as begun. Retries reuse the same session.
  const startInterview = async () => {
    if (starting || !session?.id) return;
    const isRetry = startRequested;
    setStarting(true);
    setStartRequested(true);
    try {
      const result = await startSessionWithRetry(session.id, { retry: isRetry });
      if (result.ok) {
        setStartError(null);
        setOnboardingDone(true);
      } else if (result.expired) {
        if (canRestartFromLink(result.status)) router.replace(`/i/invite/${token}`);
        else setLinkExpired(true);
      } else {
        setStartError(result.error);
      }
    } finally {
      setStarting(false);
    }
  };

  // Server briefly unavailable before we have any data: keep retrying, never a raw error.
  if (!candidate.data && (candidate.isLoading ? candidate.failureCount > 0 : candidate.isError && isTransientError(candidate.error))) {
    return <UpdatingRetryScreen attempt={candidate.failureCount} />;
  }

  // Wait through first load / cache refresh until session appears (or redirect).
  if (candidate.isLoading || !candidate.data || (!session && candidate.isFetching)) {
    return <PreparingScreen />;
  }

  if (!session) {
    return <PreparingScreen />;
  }

  // Fresh completion in this tab → thank-you. Any other visit to a finished link → expired.
  if (completed) {
    return <CandidateThankYou timeLimitReached={completionReason === "TIME_LIMIT_EXCEEDED"} sessionId={session.id} inviteToken={token} />;
  }

  // Expired per the server (never the local clock: an interview that began before the
  // deadline may finish within its hard cap, and the heartbeat reports when that ends).
  if (serverExpired && session.status !== "COMPLETED") {
    return <InviteExpiredScreen expiresAt={candidate.data.expiresAt} />;
  }

  if (disqualified || session.status === "DISQUALIFIED") {
    return <DisqualifiedScreen />;
  }

  if (linkExpired || session.status === "ABANDONED") {
    // Opened on an abandoned attempt: the effect above sends it back for a fresh one.
    if (!linkExpired && !startRequested) return <PreparingScreen />;
    return (
      <LinkExpiredScreen
        reason="interrupted"
        sessionId={session.id}
        inviteToken={token}
        onRestart={() => window.location.assign(`/i/invite/${token}`)}
      />
    );
  }

  if (session.status === "COMPLETED") {
    // Reload after finishing: the same thank-you screen, nothing else.
    return <CandidateThankYou sessionId={session.id} inviteToken={token} />;
  }

  if (startError) {
    const needsDeviceChecks =
      /screen shar|face photo|microphone test|required before the interview/i.test(startError);
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-muted/30 p-4">
        <Card className="w-full max-w-md">
          <CardContent className="py-12 text-center">
            <h2 className="text-xl font-semibold">Could not start interview</h2>
            <p className="mt-2 text-sm text-muted-foreground">{startError}</p>
            <button
              type="button"
              className="mt-4 text-sm font-medium text-primary hover:underline disabled:opacity-60"
              disabled={starting}
              onClick={() => {
                if (needsDeviceChecks) {
                  setStartError(null);
                  setStartRequested(false);
                  setOnboardingDone(false);
                  return;
                }
                void startInterview();
              }}
            >
              {starting
                ? "Retrying…"
                : needsDeviceChecks
                  ? "Back to device checks"
                  : "Try again"}
            </button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!onboardingDone) {
    return (
      <IntervieweeOnboarding
        sessionId={session?.id}
        inviteToken={token}
        interviewTitle={interview.title}
        interviewDescription={interview.description}
        questionCount={interview.questions?.length ?? 0}
        timeLimitMinutes={interview.timeLimitMinutes}
        language={interview.language}
        candidateLanguage={candidateLanguage}
        onLanguageChange={chooseLanguage}
        antiCheatingEnabled={!!interview.antiCheatingEnabled}
        voiceEnabled={!!interview.voiceEnabled}
        chatEnabled={!!interview.chatEnabled}
        aiName={interview.aiName}
        questionTypes={(interview.questions ?? []).map((q: any) => q.type as string)}
        scheduledAt={candidate.data.scheduledAt}
        expiresAt={candidate.data.expiresAt}
        oneTimeLink
        onComplete={() => void startInterview()}
      />
    );
  }

  const useVoice = interview.voiceEnabled;
  const integrity = effectiveIntegrityConfig(interview);

  if (useVoice) {
    const interviewContext = {
      title: interview.title,
      objective: interview.objective,
      aiName: interview.aiName,
      aiGender: interview.aiGender,
      aiTone: interview.aiTone,
      language: interview.language,
      candidateLanguage,
      followUpDepth: interview.followUpDepth,
      integrityProbing: integrity.integrityChecksEnabled,
      candidateFocus:
        (candidate.data as any).tailorInterview !== false
          ? {
              skills: (candidate.data as any).skills ?? [],
              questions: (candidate.data as any).tailoredQuestions ?? [],
            }
          : null,
      questions: interview.questions.map((q: any) => ({
        text: q.text,
        type: q.type,
        description: q.description,
        options: q.options,
        starterCode: q.starterCode as { language: string; code: string } | null,
        order: q.order,
        skipIf: q.skipIf ?? null,
      })),
    };

    return (
      <ScreenShareGate sessionId={session.id} inviteToken={token}>
        <AntiCheatingGuard enabled={!!interview.antiCheatingEnabled} sessionId={session.id} integrityChecksEnabled={integrity.integrityChecksEnabled} livenessChallengesEnabled={integrity.livenessChallengesEnabled} onDisqualified={() => setDisqualified(true)} />
        <MobileProctorGuard sessionId={session.id} interviewId={interview.id} candidateId={candidate.data.id} sendHeartbeat={false} onDisqualified={() => setDisqualified(true)} />
        <StrikeBadge sessionId={session.id} enabled={!!interview.antiCheatingEnabled} />
        <HeadMovementGuard enabled={!!interview.antiCheatingEnabled && !!interview.headMovementDetectionEnabled} sessionId={session.id} onDisqualified={() => setDisqualified(true)} />
        <VoiceInterface
          sessionId={session.id}
          interviewId={interview.id}
          interviewTitle={interview.title}
          aiName={interview.aiName}
          questionCount={interview.questions.length}
          interviewContext={interviewContext}
          durationMinutes={interview.timeLimitMinutes ?? undefined}
          chatEnabled={!!interview.chatEnabled}
          onComplete={handleComplete}
          onEnding={() => {
            endingRef.current = true;
          }}
          videoMode={!!interview.videoEnabled}
        />
      </ScreenShareGate>
    );
  }

  return (
    <ScreenShareGate sessionId={session.id} inviteToken={token}>
      <AntiCheatingGuard enabled={!!interview.antiCheatingEnabled} sessionId={session.id} integrityChecksEnabled={integrity.integrityChecksEnabled} livenessChallengesEnabled={integrity.livenessChallengesEnabled} onDisqualified={() => setDisqualified(true)} />
      <MobileProctorGuard sessionId={session.id} interviewId={interview.id} candidateId={candidate.data.id} sendHeartbeat={false} onDisqualified={() => setDisqualified(true)} />
      <StrikeBadge sessionId={session.id} enabled={!!interview.antiCheatingEnabled} />
        <HeadMovementGuard enabled={!!interview.antiCheatingEnabled && !!interview.headMovementDetectionEnabled} sessionId={session.id} onDisqualified={() => setDisqualified(true)} />
      <ChatInterface
        sessionId={session.id}
        interview={{
          ...interview,
          questions: interview.questions.map((q: any) => ({
            ...q,
            starterCode: q.starterCode as { language: string; code: string } | null,
          })),
        }}
        durationMinutes={interview.timeLimitMinutes ?? undefined}
        onComplete={handleComplete}
      />
    </ScreenShareGate>
  );
}
