"use client";

/**
 * MagicUI Animated Theme Toggler — circle wipe from the button.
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
  root.classList.toggle("light", target === "light");
  root.style.colorScheme = target;
}

function polygonCollapsed(point: string, vertexCount: number): string {
  const pairs = Array.from({ length: vertexCount }, () => point).join(", ");
  return `polygon(${pairs})`;
}

/**
 * Percentage clip-paths (MagicUI #989 — px coords break on fractional DPR in Chrome).
 */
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
  // circle() % radius resolves against hypot(w,h)/√2 of the reference box.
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

/** Smooth ease-in — gentle initial motion that accelerates cleanly without stalling. */
const THEME_TRANSITION_EASING = "cubic-bezier(0.32, 0.05, 0.85, 0.75)";
/** Subtle blur intensity on the outgoing theme until the sharp new theme covers it. */
const OLD_THEME_BLUR_PX = "2px";

/**
 * DOM fallback when View Transitions API is missing: expand a solid circle of the
 * next theme background from the button, then apply the real theme.
 */
function runDomCircleFallback(opts: {
  x: number;
  y: number;
  durationMs: number;
  nextIsDark: boolean;
  applyTheme: () => void;
  onFinish?: () => void;
}): void {
  const { x, y, durationMs, nextIsDark, applyTheme, onFinish } = opts;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const maxRadius = Math.hypot(Math.max(x, viewportWidth - x), Math.max(y, viewportHeight - y));

  const root = document.documentElement;
  root.dataset.themeVt = "active";
  window.getComputedStyle(root).color;

  const overlay = document.createElement("div");
  overlay.setAttribute("data-theme-circle-fallback", "");
  overlay.style.cssText = [
    "position:fixed",
    "inset:0",
    "z-index:2147483646",
    "pointer-events:none",
    `background:${nextIsDark ? "hsl(0 0% 5.1%)" : "hsl(230 40% 98%)"}`,
    `clip-path:circle(0px at ${x}px ${y}px)`,
    "will-change:clip-path",
  ].join(";");
  document.body.appendChild(overlay);

  // Force style flush so the 0→R animation always starts from collapsed.
  void overlay.offsetWidth;

  const anim = overlay.animate(
    [
      { clipPath: `circle(0px at ${x}px ${y}px)` },
      { clipPath: `circle(${Math.ceil(maxRadius)}px at ${x}px ${y}px)` },
    ],
    { duration: durationMs, easing: THEME_TRANSITION_EASING, fill: "forwards" },
  );

  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    applyTheme();
    window.getComputedStyle(root).color;
    overlay.remove();
    delete root.dataset.themeVt;
    onFinish?.();
  };

  void anim.finished.then(done).catch(done);
  window.setTimeout(done, durationMs + 80);
}

/** Circle wipe from (x,y) — MagicUI View Transition flow (+ DOM fallback). */
export function runThemeCircleTransition(opts: {
  x: number;
  y: number;
  durationMs: number;
  applyTheme: () => void;
  variant?: TransitionVariant;
  onFinish?: () => void;
  /** Used by DOM fallback for overlay color. */
  nextIsDark?: boolean;
}): void {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const { x, y, durationMs, applyTheme, variant = "circle", onFinish, nextIsDark } = opts;
  const maxRadius = Math.hypot(Math.max(x, viewportWidth - x), Math.max(y, viewportHeight - y));

  const root = document.documentElement;
  const prefersReducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const startVT = document.startViewTransition?.bind(document) as
    | ((cb: () => void) => ViewTransitionLike)
    | undefined;

  // No VT API (e.g. Firefox) or reduced motion → still swap components evenly.
  if (typeof startVT !== "function" || prefersReducedMotion) {
    if (prefersReducedMotion) {
      root.dataset.themeVt = "active";
      applyTheme();
      window.getComputedStyle(root).color;
      window.setTimeout(() => {
        delete root.dataset.themeVt;
        onFinish?.();
      }, 0);
      return;
    }
    runDomCircleFallback({
      x,
      y,
      durationMs,
      nextIsDark: nextIsDark ?? !root.classList.contains("dark"),
      applyTheme,
      onFinish,
    });
    return;
  }

  if (root.dataset.themeVt === "active") {
    applyTheme();
    window.getComputedStyle(root).color;
    onFinish?.();
    return;
  }

  const clipPath = getThemeTransitionClipPaths(variant, x, y, maxRadius, viewportWidth, viewportHeight);

  root.dataset.themeVt = "active";
  // Keep VT group alive for the full circle duration (without this, wipe never shows).
  root.style.setProperty("--theme-vt-duration", `${durationMs}ms`);
  // Pin collapsed clip before ready — stops full-screen flash of the new theme.
  root.style.setProperty("--theme-vt-clip-from", clipPath[0]);
  // Flush transition: none !important before snapshots are captured.
  window.getComputedStyle(root).color;

  let cleaned = false;
  let activeAnim: Animation | null = null;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    delete root.dataset.themeVt;
    root.style.removeProperty("--theme-vt-duration");
    root.style.removeProperty("--theme-vt-clip-from");
    activeAnim = null;
    onFinish?.();
  };

  const safety = window.setTimeout(cleanup, durationMs + 500);

  try {
    const transition = startVT(() => {
      flushSync(applyTheme);
    });

    const ready = transition?.ready;
    if (ready && typeof ready.then === "function") {
      void ready
        .then(() => {
          const blurAnim = document.documentElement.animate(
            [
              { filter: "blur(0px)" },
              { filter: `blur(${OLD_THEME_BLUR_PX})` },
            ],
            {
              duration: Math.min(160, Math.round(durationMs * 0.3)),
              easing: "ease-out",
              fill: "forwards",
              pseudoElement: "::view-transition-old(root)",
            },
          );
          activeAnim = document.documentElement.animate(
            [
              { clipPath: clipPath[0] },
              { clipPath: clipPath[1] },
            ],
            {
              duration: durationMs,
              easing: variant === "star" ? "linear" : THEME_TRANSITION_EASING,
              fill: "forwards",
              pseudoElement: "::view-transition-new(root)",
            },
          );
          return Promise.allSettled([
            blurAnim.finished,
            activeAnim.finished,
            transition?.finished ?? Promise.resolve(),
          ]);
        })
        .then(() => {
          window.clearTimeout(safety);
          cleanup();
        })
        .catch(() => {
          window.clearTimeout(safety);
          cleanup();
        });
    } else if (typeof transition?.finished?.finally === "function") {
      void transition.finished.finally(() => {
        window.clearTimeout(safety);
        cleanup();
      });
    } else {
      window.clearTimeout(safety);
      cleanup();
    }
  } catch {
    window.clearTimeout(safety);
    // VT threw — fall back to visible DOM circle.
    delete root.dataset.themeVt;
    root.style.removeProperty("--theme-vt-duration");
    root.style.removeProperty("--theme-vt-clip-from");
    runDomCircleFallback({
      x,
      y,
      durationMs,
      nextIsDark: nextIsDark ?? !root.classList.contains("dark"),
      applyTheme,
      onFinish,
    });
  }
}

export function AnimatedThemeToggler({
  className,
  duration = 520,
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
      nextIsDark: next === "dark",
      applyTheme: () => {
        applyDocumentTheme(next);
        if (isControlled) {
          onThemeChange?.(next);
        } else {
          setInternalIsDark(next === "dark");
          localStorage.setItem("theme", next);
        }
      },
      onFinish: () => {
        busyRef.current = false;
      },
    });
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
