"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useTheme } from "next-themes";
import {
  AnimatedThemeToggler,
  applyDocumentTheme,
  runThemeCircleTransition,
} from "@/components/ui/animated-theme-toggler";
import { cn } from "@/lib/utils";

type ThemeMode = "light" | "dark" | "system";

interface ThemeTransitionContextType {
  toggleTheme: (origin?: { x: number; y: number }) => void;
  setThemeWithTransition: (target: ThemeMode, origin?: { x: number; y: number }) => void;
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

/** Smooth circle wipe duration for subtle blur-to-sharp theme reveal. */
const TRANSITION_MS = 520;

function resolveEffectiveTheme(target: ThemeMode): "light" | "dark" {
  if (target !== "system") return target;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeTransitionProvider({ children }: { children: React.ReactNode }) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [isTransitioning, setIsTransitioning] = useState(false);

  const setThemeWithTransition = useCallback(
    (target: ThemeMode, origin?: { x: number; y: number }) => {
      const effectiveCurrent = (resolvedTheme === "dark" ? "dark" : "light") as "light" | "dark";
      const effectiveTarget = resolveEffectiveTheme(target);

      if (effectiveCurrent === effectiveTarget) {
        if (theme !== target) {
          setTheme(target);
        }
        return;
      }

      if (isTransitioning) {
        return;
      }

      const x = origin?.x ?? window.innerWidth / 2;
      const y = origin?.y ?? window.innerHeight / 2;

      setIsTransitioning(true);
      runThemeCircleTransition({
        x,
        y,
        durationMs: TRANSITION_MS,
        nextIsDark: effectiveTarget === "dark",
        applyTheme: () => {
          applyDocumentTheme(effectiveTarget);
          setTheme(target);
        },
        onFinish: () => setIsTransitioning(false),
      });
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
