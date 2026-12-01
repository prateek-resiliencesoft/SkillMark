"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useTheme } from "next-themes";
import {
  AnimatedThemeToggler,
  applyDocumentTheme,
  runThemeCircleTransition,
} from "@/components/ui/animated-theme-toggler";
import { cn } from "@/lib/utils";

interface ThemeTransitionContextType {
  toggleTheme: (origin?: { x: number; y: number }) => void;
  setThemeWithTransition: (target: "light" | "dark", origin?: { x: number; y: number }) => void;
  isTransitioning: boolean;
}

const ThemeTransitionContext = createContext<ThemeTransitionContextType>({
  toggleTheme: () => {},
  setThemeWithTransition: () => {},
  isTransitioning: false,
});

export function useThemeTransition() {
  return useContext(ThemeTransitionContext);
}

/** Long enough for the circle fill from the button to read clearly. */
const TRANSITION_MS = 650;

export function ThemeTransitionProvider({ children }: { children: React.ReactNode }) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [isTransitioning, setIsTransitioning] = useState(false);

  const setThemeWithTransition = useCallback(
    (target: "light" | "dark", origin?: { x: number; y: number }) => {
      const current = (resolvedTheme || theme || "light") as "light" | "dark";
      if (current === target || isTransitioning) {
        return;
      }

      const x = origin?.x ?? window.innerWidth / 2;
      const y = origin?.y ?? window.innerHeight / 2;

      setIsTransitioning(true);
      runThemeCircleTransition({
        x,
        y,
        durationMs: TRANSITION_MS,
        applyTheme: () => {
          applyDocumentTheme(target);
          setTheme(target);
        },
      });
      window.setTimeout(() => setIsTransitioning(false), TRANSITION_MS + 80);
    },
    [resolvedTheme, theme, isTransitioning, setTheme],
  );

  const toggleTheme = useCallback(
    (origin?: { x: number; y: number }) => {
      const current = (resolvedTheme || theme || "light") as "light" | "dark";
      setThemeWithTransition(current === "dark" ? "light" : "dark", origin);
    },
    [resolvedTheme, theme, setThemeWithTransition],
  );

  return (
    <ThemeTransitionContext.Provider value={{ toggleTheme, setThemeWithTransition, isTransitioning }}>
      {children}
    </ThemeTransitionContext.Provider>
  );
}

/**
 * MagicUI next-themes demo wiring:
 * theme={resolvedTheme === "dark" ? "dark" : "light"} onThemeChange={setTheme}
 * Sun/moon button + circle wipe only (no floating mode label overlay).
 */
export function ThemeSwitcherButton({ className }: { className?: string; showLabel?: boolean }) {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div
        className={cn(
          "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border/50 bg-background/50",
          className,
        )}
      />
    );
  }

  return (
    <AnimatedThemeToggler
      className={className}
      duration={TRANSITION_MS}
      variant="circle"
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      onThemeChange={setTheme}
    />
  );
}
