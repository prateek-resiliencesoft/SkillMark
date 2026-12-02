"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */

import { AntiCheatingGuard } from "@/components/session/anti-cheating-banner";
import { MobileProctorGuard } from "@/components/session/mobile-proctor-guard";
import { StrikeBadge } from "@/components/session/strike-badge";
import { DisqualifiedScreen, HeadMovementGuard } from "@/components/session/head-movement-guard";
import { IntervieweeOnboarding, PreviewWrapper } from "@/components/session/interviewee-onboarding";
import { ScreenShareGate } from "@/components/session/screen-share-gate";
import { IntervieweeTourOverlay } from "@/components/session/interviewee-tour-overlay";
import { IntervieweeTourProvider } from "@/components/session/interviewee-tour-provider";
import { CandidateThankYou } from "@/components/session/candidate-end-screens";
import { PreparingScreen } from "@/components/session/preparing-screen";
import type { InterviewContext } from "@/hooks/use-voice";
import { effectiveIntegrityConfig } from "@/lib/integrity/config";
import { trpc } from "@/lib/trpc/client";
import { reportSessionError } from "@/lib/session-error-report-client";
import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCandidateLanguage } from "@/hooks/use-candidate-language";

const STORAGE_PREFIX = "aural_session_";

const ChatInterface = dynamic(
  () => import("@/components/session/chat-interface").then((m) => m.ChatInterface),
  { ssr: false, loading: () => <PreparingScreen /> },
);
const VoiceInterface = dynamic(
  () => import("@/components/session/voice-interface").then((m) => m.VoiceInterface),
  { ssr: false, loading: () => <PreparingScreen /> },
);

export default function SlugSessionPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const slug = params.slug as string;
  const sidParam = searchParams.get("sid");
  const isPreview = searchParams.get("preview") === "true";

  const [completed, setCompleted] = useState(false);
  const [completionReason, setCompletionReason] = useState<string | undefined>();
  const [disqualified, setDisqualified] = useState(false);
  const [onboardingDone, setOnboardingDone] = useState(isPreview);
  const [previewTourDone, setPreviewTourDone] = useState(false);

  const handleComplete = (reason?: string) => {
    setCompletionReason(reason);
    setCompleted(true);
  };

  const handleTourReady = useCallback(() => {
    setPreviewTourDone(true);
  }, []);

  const sessionId = useMemo(() => {
    if (sidParam) return sidParam;
    try { return localStorage.getItem(STORAGE_PREFIX + slug); } catch { return null; }
  }, [sidParam, slug]);

  const interview = trpc.interview.getBySlug.useQuery({ slug }, { retry: false });
  const session = trpc.session.getById.useQuery(
    { id: sessionId! },
    { enabled: !!sessionId, retry: false },
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sessionRow = session.data as any;
  const { candidateLanguage, chooseLanguage } = useCandidateLanguage(sessionRow?.id, interview.data?.language, sessionRow?.language);

  useEffect(() => {
    if (!sessionId || session.isError) {
      router.replace(`/i/${slug}`);
    }
  }, [sessionId, session.isError, slug, router]);

  // Report uncaught browser errors to this session's Error Log report.
  useEffect(() => {
    if (!sessionId) return;
    const onErr = (e: ErrorEvent) =>
      reportSessionError(sessionId, {
        category: "client",
        message: e.message || "Uncaught error",
        context: { stage: "window.onerror", file: e.filename?.split("?")[0], line: e.lineno, col: e.colno },
      });
    const onRej = (e: PromiseRejectionEvent) => {
      const r = e.reason as { message?: string } | string | undefined;
      reportSessionError(sessionId, {
        category: "client",
        message: typeof r === "string" ? r : r?.message || "Unhandled promise rejection",
        context: { stage: "unhandledrejection" },
      });
    };
    window.addEventListener("error", onErr);
    window.addEventListener("unhandledrejection", onRej);
    return () => {
      window.removeEventListener("error", onErr);
      window.removeEventListener("unhandledrejection", onRej);
    };
  }, [sessionId]);


  if (interview.isLoading || session.isLoading || !interview.data || !session.data) {
    return <PreparingScreen />;
  }

  if (disqualified || session.data.status === "DISQUALIFIED") {
    try { localStorage.removeItem(STORAGE_PREFIX + slug); } catch { /* noop */ }
    return <DisqualifiedScreen />;
  }

  if (session.data.status === "COMPLETED" || completed) {
    try { localStorage.removeItem(STORAGE_PREFIX + slug); } catch { /* noop */ }
    return <CandidateThankYou timeLimitReached={completionReason === "TIME_LIMIT_EXCEEDED"} sessionId={isPreview ? null : session.data.id} />;
  }

  const antiCheatingEnabled = !isPreview && !!interview.data.antiCheatingEnabled;
  const integrity = effectiveIntegrityConfig({ ...interview.data, antiCheatingEnabled });

  if (!onboardingDone) {
    return (
      <IntervieweeOnboarding
        sessionId={session.data?.id}
        interviewTitle={interview.data.title}
        interviewDescription={interview.data.description}
        questionCount={interview.data.questions.length}
        timeLimitMinutes={interview.data.timeLimitMinutes}
        language={interview.data.language}
        candidateLanguage={candidateLanguage}
        onLanguageChange={isPreview ? undefined : chooseLanguage}
        antiCheatingEnabled={antiCheatingEnabled}
        voiceEnabled={!!interview.data.voiceEnabled}
        chatEnabled={!!interview.data.chatEnabled}
        aiName={interview.data.aiName}
        questionTypes={interview.data.questions.map((q: any) => q.type as string)}
        onComplete={() => setOnboardingDone(true)}
      />
    );
  }

  // Derive resume state
  const resumeMessages = session.data.messages;
  const resumeQuestionIndex = (() => {
    const { currentQuestionId } = session.data;
    if (currentQuestionId) {
      const idx = interview.data.questions.findIndex((q: any) => q.id === currentQuestionId);
      if (idx >= 0) return idx;
    }
    return 0;
  })();

  const isResuming = resumeMessages && resumeMessages.length > 0;

  const resumeTextMessages = resumeMessages
    ?.filter((m: any) => m.contentType === "TEXT")
    .map((m: any) => ({ id: m.id, role: m.role, content: m.content }));

  const resumeDrawings = resumeMessages
    ?.filter((m: any) => m.contentType === "WHITEBOARD" && m.whiteboardData)
    .map((m: any) => ({
      id: m.content,
      label: (m.whiteboardData as Record<string, unknown>)?.label as string ?? "Drawing",
      snapshotData: JSON.stringify(m.whiteboardData),
    }));

  const useVoice = interview.data.voiceEnabled;

  const showPreviewTour = isPreview && !previewTourDone;

  if (showPreviewTour) {
    const mode = useVoice ? "voice" : "chat";
    const mockContext: InterviewContext = {
      title: interview.data.title,
      aiName: interview.data.aiName ?? "ResilienceSoft Interview",
      aiGender: interview.data.aiGender ?? "FEMALE",
      aiTone: "professional",
      language: interview.data.language ?? "en-US",
      followUpDepth: "medium",
      questions: interview.data.questions.map((q: any, i: number) => ({
        text: q.text,
        type: q.type as string,
        order: i,
      })),
    };

    return (
      <IntervieweeTourProvider mode={mode}>
        <PreviewWrapper onReady={handleTourReady}>
          {mode === "voice" ? (
            <VoiceInterface
              sessionId="__preview__"
              interviewId="__preview__"
              interviewTitle={interview.data.title}
              aiName={interview.data.aiName ?? "ResilienceSoft Interview"}
              questionCount={interview.data.questions.length}
              interviewContext={mockContext}
              durationMinutes={interview.data.timeLimitMinutes ?? undefined}
              chatEnabled={!!interview.data.chatEnabled}
              onComplete={() => {}}
              preview
            />
          ) : (
            <ChatInterface
              sessionId="__preview__"
              interview={{
                id: "__preview__",
                title: interview.data.title,
                aiName: interview.data.aiName ?? "ResilienceSoft Interview",
                mode: "CHAT",
                questions: mockContext.questions.map((q, i) => ({
                  id: `preview-q-${i}`,
                  text: q.text,
                  type: q.type,
                })),
              }}
              durationMinutes={interview.data.timeLimitMinutes ?? undefined}
              onComplete={() => {}}
              preview
            />
          )}
        </PreviewWrapper>
        <IntervieweeTourOverlay />
      </IntervieweeTourProvider>
    );
  }

  if (useVoice) {
    const interviewContext = {
      title: interview.data.title,
      objective: interview.data.objective,
      aiName: interview.data.aiName,
      aiGender: interview.data.aiGender,
      aiTone: interview.data.aiTone,
      language: interview.data.language,
      candidateLanguage,
      followUpDepth: interview.data.followUpDepth,
      integrityProbing: integrity.integrityChecksEnabled,
      startQuestionIndex: isResuming ? resumeQuestionIndex : undefined,
      // Reload mid-interview: the AI continues from the saved transcript
      // instead of greeting again (questions before the current one count as asked).
      resume: isResuming
        ? {
            recent: (resumeTextMessages ?? []).slice(-8).map((m: any) => ({
              role: m.role === "USER" ? ("user" as const) : ("assistant" as const),
              text: String(m.content ?? ""),
            })),
            askedQuestionIndexes: [],
          }
        : undefined,
      questions: interview.data.questions.map((q: any) => ({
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
      <ScreenShareGate optional={isPreview} sessionId={sessionId ?? undefined}>
        <AntiCheatingGuard enabled={antiCheatingEnabled} sessionId={sessionId!} integrityChecksEnabled={integrity.integrityChecksEnabled} livenessChallengesEnabled={integrity.livenessChallengesEnabled} onDisqualified={() => setDisqualified(true)} />
        <MobileProctorGuard enabled={!isPreview} sessionId={sessionId!} interviewId={interview.data.id} onDisqualified={() => setDisqualified(true)} />
        <StrikeBadge sessionId={sessionId!} enabled={antiCheatingEnabled} />
        <HeadMovementGuard enabled={antiCheatingEnabled && !!interview.data.headMovementDetectionEnabled} sessionId={sessionId!} onDisqualified={() => setDisqualified(true)} />
        <VoiceInterface
          sessionId={sessionId!}
          interviewId={interview.data.id}
          interviewTitle={interview.data.title}
          aiName={interview.data.aiName}
          questionCount={interview.data.questions.length}
          interviewContext={interviewContext}
          durationMinutes={interview.data.timeLimitMinutes ?? undefined}
          initialMessages={isResuming ? resumeTextMessages : undefined}
          initialDrawings={isResuming && resumeDrawings?.length ? resumeDrawings : undefined}
          chatEnabled={!!interview.data.chatEnabled}
          onComplete={handleComplete}
          videoMode={isPreview ? false : !!interview.data.videoEnabled}
        />
      </ScreenShareGate>
    );
  }

  return (
    <ScreenShareGate optional={isPreview} sessionId={sessionId ?? undefined}>
      <AntiCheatingGuard enabled={antiCheatingEnabled} sessionId={sessionId!} integrityChecksEnabled={integrity.integrityChecksEnabled} livenessChallengesEnabled={integrity.livenessChallengesEnabled} onDisqualified={() => setDisqualified(true)} />
      <MobileProctorGuard enabled={!isPreview} sessionId={sessionId!} interviewId={interview.data.id} onDisqualified={() => setDisqualified(true)} />
      <StrikeBadge sessionId={sessionId!} enabled={antiCheatingEnabled} />
        <HeadMovementGuard enabled={antiCheatingEnabled && !!interview.data.headMovementDetectionEnabled} sessionId={sessionId!} onDisqualified={() => setDisqualified(true)} />
      <ChatInterface
        sessionId={sessionId!}
        interview={{
          ...interview.data,
          questions: interview.data.questions.map((q: any) => ({
            ...q,
            starterCode: q.starterCode as { language: string; code: string } | null,
          })),
        }}
        durationMinutes={interview.data.timeLimitMinutes ?? undefined}
        initialMessages={resumeMessages
          ?.filter((m: any) => m.contentType !== "WHITEBOARD")
          .map((m: any) => ({
            id: m.id,
            role: m.role as "USER" | "ASSISTANT" | "SYSTEM",
            content: m.content,
            timestamp: m.timestamp.toString(),
          }))}
        initialQuestionIndex={isResuming ? resumeQuestionIndex : undefined}
        onComplete={handleComplete}
      />
    </ScreenShareGate>
  );
}
