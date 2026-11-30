"use client";

import { InterviewResults } from "@/components/interview/interview-results";
import { CandidateManager } from "@/components/interview/candidate-manager";
import {
  browserSessionStore,
  readSessionFromSearch,
  rememberSession,
  withSessionParam,
} from "@/lib/session-tab-memory";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useEditInterview } from "../edit-context";

export default function SessionsTab() {
  const { interview, interviewId } = useEditInterview();
  const searchParams = useSearchParams();
  const initialSessionId = searchParams.get("session") || undefined;

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    initialSessionId ?? null,
  );

  // Keep ?session= in the URL (refresh / deep link) and remember it for the Sessions tab link,
  // so leaving for Content / Settings / History and coming back reopens this report.
  const selectSession = useCallback(
    (sessionId: string | null) => {
      setSelectedSessionId(sessionId);
      if (typeof window === "undefined") return;
      const { pathname, search, hash } = window.location;
      const next = withSessionParam(search, sessionId);
      if (next !== search) window.history.replaceState(window.history.state, "", `${pathname}${next}${hash}`);
      rememberSession(browserSessionStore(), interviewId, sessionId ? readSessionFromSearch(next) : null);
    },
    [interviewId],
  );

  // Opened straight from a link: remember it too.
  useEffect(() => {
    if (initialSessionId) rememberSession(browserSessionStore(), interviewId, readSessionFromSearch(window.location.search));
  }, [initialSessionId, interviewId]);

  if (selectedSessionId) {
    return (
      <InterviewResults
        interviewId={interviewId}
        initialSessionId={selectedSessionId}
        onBack={() => selectSession(null)}
      />
    );
  }

  return (
    <CandidateManager
      interviewId={interviewId}
      interview={interview}
      onViewSession={(sessionId) => selectSession(sessionId)}
    />
  );
}
