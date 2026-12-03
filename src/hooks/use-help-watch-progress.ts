"use client";

import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "skillmark_help_watch_progress_v1";
const SYNC_EVENT = "skillmark-help-watch-progress-sync";

export interface HelpVideoWatchEntry {
  lastTimeSec: number;
  durationSec: number;
  completed: boolean;
  updatedAt: string;
}

export type HelpWatchProgressMap = Record<string, HelpVideoWatchEntry>;

function readProgressMap(): HelpWatchProgressMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as HelpWatchProgressMap) : {};
  } catch {
    return {};
  }
}

function writeProgressMap(next: HelpWatchProgressMap) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(SYNC_EVENT));
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

export function useHelpWatchProgress() {
  const [progress, setProgress] = useState<HelpWatchProgressMap>({});

  useEffect(() => {
    setProgress(readProgressMap());
    const sync = () => setProgress(readProgressMap());
    window.addEventListener(SYNC_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SYNC_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const recordProgress = useCallback((slug: string, currentTimeSec: number, durationSec: number) => {
    if (!slug || !Number.isFinite(currentTimeSec)) return;
    const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
    const ratio = safeDuration > 0 ? currentTimeSec / safeDuration : 0;
    const map = readProgressMap();
    const prev = map[slug];
    const completed = Boolean(prev?.completed || ratio >= 0.85);
    const next: HelpWatchProgressMap = {
      ...map,
      [slug]: {
        lastTimeSec: Math.max(0, Math.floor(currentTimeSec)),
        durationSec: Math.round(safeDuration || prev?.durationSec || 0),
        completed,
        updatedAt: new Date().toISOString(),
      },
    };
    writeProgressMap(next);
    setProgress(next);
  }, []);

  const toggleCompleted = useCallback((slug: string, durationSec = 0) => {
    const map = readProgressMap();
    const prev = map[slug];
    const completed = !prev?.completed;
    const next: HelpWatchProgressMap = {
      ...map,
      [slug]: {
        lastTimeSec: completed ? Math.round(durationSec || prev?.durationSec || 0) : 0,
        durationSec: Math.round(durationSec || prev?.durationSec || 0),
        completed,
        updatedAt: new Date().toISOString(),
      },
    };
    writeProgressMap(next);
    setProgress(next);
  }, []);

  const isWatched = useCallback((slug: string) => Boolean(progress[slug]?.completed), [progress]);

  const getEntry = useCallback((slug: string) => progress[slug], [progress]);

  return {
    progress,
    isWatched,
    getEntry,
    recordProgress,
    toggleCompleted,
  };
}
