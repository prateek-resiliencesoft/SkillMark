"use client";

import React, { createContext, useCallback, useContext, useState } from "react";

export interface OpenHelpDrawerOptions {
  slug?: string;
  screenId?: string;
  startSec?: number;
}

interface HelpVideosContextValue {
  open: boolean;
  activeSlug: string | null;
  focusedScreenId: string | null;
  startSec: number | undefined;
  setOpen: (open: boolean) => void;
  openDrawer: (opts?: OpenHelpDrawerOptions) => void;
  closeDrawer: () => void;
  selectVideo: (slug: string, startSec?: number) => void;
}

const HelpVideosContext = createContext<HelpVideosContextValue | null>(null);

export function HelpVideosProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const [focusedScreenId, setFocusedScreenId] = useState<string | null>(null);
  const [startSec, setStartSec] = useState<number | undefined>(undefined);

  const openDrawer = useCallback((opts?: OpenHelpDrawerOptions) => {
    if (opts?.slug !== undefined) setActiveSlug(opts.slug);
    if (opts?.screenId !== undefined) setFocusedScreenId(opts.screenId);
    setStartSec(opts?.startSec);
    setOpen(true);
  }, []);

  const closeDrawer = useCallback(() => {
    setOpen(false);
  }, []);

  const selectVideo = useCallback((slug: string, sec?: number) => {
    setActiveSlug(slug);
    setStartSec(sec);
  }, []);

  return (
    <HelpVideosContext.Provider
      value={{
        open,
        activeSlug,
        focusedScreenId,
        startSec,
        setOpen,
        openDrawer,
        closeDrawer,
        selectVideo,
      }}
    >
      {children}
    </HelpVideosContext.Provider>
  );
}

export function useHelpVideos() {
  const ctx = useContext(HelpVideosContext);
  if (!ctx) throw new Error("useHelpVideos must be used inside HelpVideosProvider");
  return ctx;
}

export function useHelpVideosSafe() {
  return useContext(HelpVideosContext);
}
