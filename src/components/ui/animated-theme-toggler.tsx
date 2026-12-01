"use client";

/**
 * MagicUI Animated Theme Toggler (circle wipe) + soft blur on the outgoing theme.
 * @see https://magicui.design/docs/components/animated-theme-toggler
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { flushSync } from "react-dom";
import { cn } from "@/lib/utils";

export type TransitionVariant =
  | "circle"
  | "square"
  | "triangle"
  | "diamond"
  | "hexagon"
  | "rectangle"
  | "star";

interface AnimatedThemeTogglerProps extends React.ComponentPropsWithoutRef<"button"> {
  duration?: number;
  variant?: TransitionVariant;
  /** Expand from viewport center instead of the button. */
  fromCenter?: boolean;
  /** Controlled theme (pair with onThemeChange + next-themes). */
  theme?: "light" | "dark";
  onThemeChange?: (theme: "light" | "dark") => void;
}

type ViewTransitionLike = {
  ready?: Promise<void>;
  finished?: Promise<void>;
};

/** Sync DOM class so View Transition snapshots the real next theme. */
export function applyDocumentTheme(target: "light" | "dark") {
  const root = document.documentElement;
  root.classList.toggle("dark", target === "dark");
  root.style.colorScheme = target;
}

function polygonCollapsed(point: string, vertexCount: number): string {
  const pairs = Array.from({ length: vertexCount }, () => point).join(", ");
  return `polygon(${pairs})`;
}

/** Percentage clip-paths (Chrome fractional DPR safe — MagicUI #989). */
function getThemeTransitionClipPaths(
  variant: TransitionVariant,
  cx: number,
  cy: number,
  maxRadius: number,
  viewportWidth: number,
  viewportHeight: number,
): [string, string] {
  const toX = (x: number) => `${(x / viewportWidth) * 100}%`;
  const toY = (y: number) => `${(y / viewportHeight) * 100}%`;
  const point = (x: number, y: number) => `${toX(x)} ${toY(y)}`;
  const toRadius = (r: number) =>
    `${(r / (Math.hypot(viewportWidth, viewportHeight) / Math.SQRT2)) * 100}%`;

  switch (variant) {
    case "square": {
      const halfW = Math.max(cx, viewportWidth - cx);
      const halfH = Math.max(cy, viewportHeight - cy);
      const halfSide = Math.max(halfW, halfH) * 1.05;
      const end = [
        point(cx - halfSide, cy - halfSide),
        point(cx + halfSide, cy - halfSide),
        point(cx + halfSide, cy + halfSide),
        point(cx - halfSide, cy + halfSide),
      ].join(", ");
      return [polygonCollapsed(point(cx, cy), 4), `polygon(${end})`];
    }
    case "triangle": {
      const scale = maxRadius * 2.2;
      const dx = (Math.sqrt(3) / 2) * scale;
      const verts = [
        point(cx, cy - scale),
        point(cx + dx, cy + 0.5 * scale),
        point(cx - dx, cy + 0.5 * scale),
      ].join(", ");
      return [polygonCollapsed(point(cx, cy), 3), `polygon(${verts})`];
    }
    case "diamond": {
      const R = maxRadius * Math.SQRT2;
      const end = [
        point(cx, cy - R),
        point(cx + R, cy),
        point(cx, cy + R),
        point(cx - R, cy),
      ].join(", ");
      return [polygonCollapsed(point(cx, cy), 4), `polygon(${end})`];
    }
    case "hexagon": {
      const R = maxRadius * Math.SQRT2;
      const verts: string[] = [];
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 3;
        verts.push(point(cx + R * Math.cos(a), cy + R * Math.sin(a)));
      }
      return [polygonCollapsed(point(cx, cy), 6), `polygon(${verts.join(", ")})`];
    }
    case "rectangle": {
      const halfW = Math.max(cx, viewportWidth - cx);
      const halfH = Math.max(cy, viewportHeight - cy);
      const end = [
        point(cx - halfW, cy - halfH),
        point(cx + halfW, cy - halfH),
        point(cx + halfW, cy + halfH),
        point(cx - halfW, cy + halfH),
      ].join(", ");
      return [polygonCollapsed(point(cx, cy), 4), `polygon(${end})`];
    }
    case "star": {
      const R = maxRadius * Math.SQRT2 * 1.03;
      const innerRatio = 0.42;
      const starPolygon = (radius: number) => {
        const verts: string[] = [];
        for (let i = 0; i < 5; i++) {
          const outerA = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
          verts.push(point(cx + radius * Math.cos(outerA), cy + radius * Math.sin(outerA)));
          const innerA = outerA + Math.PI / 5;
          verts.push(
            point(cx + radius * innerRatio * Math.cos(innerA), cy + radius * innerRatio * Math.sin(innerA)),
          );
        }
        return `polygon(${verts.join(", ")})`;
      };
      const startR = Math.max(2, R * 0.025);
      return [starPolygon(startR), starPolygon(R)];
    }
    case "circle":
    default:
      return [
        `circle(0% at ${point(cx, cy)})`,
        `circle(${toRadius(maxRadius)} at ${point(cx, cy)})`,
      ];
  }
}

/** Circle (or variant) wipe — MagicUI VT flow. */
export function runThemeCircleTransition(opts: {
  x: number;
  y: number;
  durationMs: number;
  applyTheme: () => void;
  variant?: TransitionVariant;
}): void {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const { x, y, durationMs, applyTheme, variant = "circle" } = opts;
  const maxRadius = Math.hypot(Math.max(x, viewportWidth - x), Math.max(y, viewportHeight - y));

  const startVT = (
    document as Document & {
      startViewTransition?: (cb: () => void) => ViewTransitionLike;
    }
  ).startViewTransition;

  if (typeof startVT !== "function") {
    applyTheme();
    return;
  }

  const root = document.documentElement;
  // Still apply theme if a wipe is mid-flight — never leave the button dead.
  if (root.dataset.themeVt === "active") {
    applyTheme();
    return;
  }

  const clipPath = getThemeTransitionClipPaths(variant, x, y, maxRadius, viewportWidth, viewportHeight);

  root.dataset.themeVt = "active";
  root.style.setProperty("--theme-vt-duration", `${durationMs}ms`);
  // Pin collapsed clip so Firefox does not flash the full new theme before JS anim.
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

  const safety = window.setTimeout(cleanup, durationMs + 500);

  try {
    const transition = startVT(() => {
      flushSync(applyTheme);
    });

    if (typeof transition?.finished?.finally === "function") {
      void transition.finished.finally(() => {
        window.clearTimeout(safety);
        cleanup();
      });
    } else {
      window.clearTimeout(safety);
      cleanup();
    }

    const ready = transition?.ready;
    if (ready && typeof ready.then === "function") {
      void ready
        .then(() => {
          activeAnim = document.documentElement.animate(
            { clipPath },
            {
              duration: durationMs,
              // User ask: smooth ease-in. Star stays linear (MagicUI).
              easing: variant === "star" ? "linear" : "ease-in",
              // Hold expanded clip until VT finishes (MagicUI). fill:none snaps back to
              // collapsed CSS clip mid-transition and kills the wipe.
              fill: "forwards",
              pseudoElement: "::view-transition-new(root)",
            },
          );
        })
        .catch(() => {
          window.clearTimeout(safety);
          cleanup();
        });
    }
  } catch {
    window.clearTimeout(safety);
    cleanup();
    applyTheme();
  }
}

export function AnimatedThemeToggler({
  className,
  duration = 500,
  variant = "circle",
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

    const next: "light" | "dark" = isDark ? "light" : "dark";
    busyRef.current = true;
    runThemeCircleTransition({
      x,
      y,
      durationMs: duration,
      variant,
      applyTheme: () => {
        // Sync class inside VT callback (next-themes setTheme alone is async).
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
  }, [duration, fromCenter, isControlled, isDark, onThemeChange, variant]);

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
