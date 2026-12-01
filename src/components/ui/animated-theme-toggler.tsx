"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { flushSync } from "react-dom";
import { cn } from "@/lib/utils";

interface AnimatedThemeTogglerProps extends React.ComponentPropsWithoutRef<"button"> {
  duration?: number;
  /** Expand from viewport center instead of the button. */
  fromCenter?: boolean;
  /** Controlled theme (pair with onThemeChange + next-themes). */
  theme?: "light" | "dark";
  onThemeChange?: (theme: "light" | "dark") => void;
}

type ViewTransitionLike = {
  ready: Promise<void>;
  finished: Promise<void>;
};

/** Sync DOM class so View Transition sees a real change (next-themes setTheme is async). */
export function applyDocumentTheme(target: "light" | "dark") {
  const root = document.documentElement;
  root.classList.toggle("dark", target === "dark");
  root.style.colorScheme = target;
}

function circleClipPaths(
  cx: number,
  cy: number,
  maxRadius: number,
  viewportWidth: number,
  viewportHeight: number,
): [string, string] {
  const toX = (x: number) => `${(x / viewportWidth) * 100}%`;
  const toY = (y: number) => `${(y / viewportHeight) * 100}%`;
  const point = `${toX(cx)} ${toY(cy)}`;
  // circle() % radius resolves against hypot(w,h)/√2 of the reference box.
  const toRadius = (r: number) =>
    `${(r / (Math.hypot(viewportWidth, viewportHeight) / Math.SQRT2)) * 100}%`;
  return [`circle(0% at ${point})`, `circle(${toRadius(maxRadius)} at ${point})`];
}

/** Circle wipe + soft blur on the outgoing theme (sharp where new theme covers). */
export function runThemeCircleTransition(opts: {
  x: number;
  y: number;
  durationMs: number;
  applyTheme: () => void;
}): void {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const { x, y, durationMs, applyTheme } = opts;
  const maxRadius = Math.hypot(Math.max(x, viewportWidth - x), Math.max(y, viewportHeight - y));
  const clipPath = circleClipPaths(x, y, maxRadius, viewportWidth, viewportHeight);

  const startVT = (
    document as Document & {
      startViewTransition?: (cb: () => void) => ViewTransitionLike;
    }
  ).startViewTransition;

  // No VT API, or a previous wipe still marked active: change theme, never block clicks.
  if (typeof startVT !== "function" || document.documentElement.dataset.themeVt === "active") {
    applyTheme();
    return;
  }

  const root = document.documentElement;
  root.dataset.themeVt = "active";
  root.style.setProperty("--theme-vt-duration", `${durationMs}ms`);
  root.style.setProperty("--theme-vt-clip-from", clipPath[0]);

  let cleaned = false;
  let activeAnim: Animation | null = null;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    delete root.dataset.themeVt;
    root.style.removeProperty("--theme-vt-duration");
    root.style.removeProperty("--theme-vt-clip-from");
    activeAnim?.cancel();
    activeAnim = null;
  };

  // Always clear the lock even if View Transition promises hang.
  const safety = window.setTimeout(cleanup, durationMs + 400);

  try {
    const transition = startVT(() => {
      flushSync(applyTheme);
    });

    void transition.finished.finally(() => {
      window.clearTimeout(safety);
      cleanup();
    });

    void transition.ready
      .then(() => {
        activeAnim = document.documentElement.animate(
          { clipPath },
          {
            duration: durationMs,
            easing: "ease-in",
            // Avoid fill forwards — can pin VT layer and freeze later clicks.
            fill: "none",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {
        window.clearTimeout(safety);
        cleanup();
      });
  } catch {
    window.clearTimeout(safety);
    cleanup();
    applyTheme();
  }
}

export function AnimatedThemeToggler({
  className,
  duration = 700,
  fromCenter = false,
  theme,
  onThemeChange,
  ...props
}: AnimatedThemeTogglerProps) {
  const isControlled = theme !== undefined;
  const [internalIsDark, setInternalIsDark] = useState(false);
  const isDark = isControlled ? theme === "dark" : internalIsDark;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    if (isControlled) return;
    const sync = () => setInternalIsDark(document.documentElement.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [isControlled]);

  const toggleTheme = useCallback(() => {
    const button = buttonRef.current;
    if (!button || busyRef.current) return;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    let x: number;
    let y: number;
    if (fromCenter) {
      x = viewportWidth / 2;
      y = viewportHeight / 2;
    } else {
      const rect = button.getBoundingClientRect();
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
    }

    const next = isDark ? "light" : "dark";
    busyRef.current = true;
    runThemeCircleTransition({
      x,
      y,
      durationMs: duration,
      applyTheme: () => {
        applyDocumentTheme(next);
        if (isControlled) {
          onThemeChange?.(next);
        } else {
          setInternalIsDark(next === "dark");
          localStorage.setItem("theme", next);
        }
      },
    });
    window.setTimeout(() => {
      busyRef.current = false;
    }, duration + 80);
  }, [duration, fromCenter, isControlled, isDark, onThemeChange]);

  return (
    <button
      type="button"
      ref={buttonRef}
      {...props}
      onClick={(e) => {
        props.onClick?.(e);
        if (e.defaultPrevented) return;
        toggleTheme();
      }}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      className={cn(
        "relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border/60 bg-background/80 text-foreground transition-colors",
        "hover:border-primary/50 hover:bg-muted/80 hover:text-primary",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1",
        className,
      )}
    >
      {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-primary" />}
      <span className="sr-only">Toggle theme</span>
    </button>
  );
}
