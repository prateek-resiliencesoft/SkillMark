"use client";

import { cn } from "@/lib/utils";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

// Below this the report would be squeezed too much, so the panel becomes a full-screen overlay.
const DESKTOP_QUERY = "(min-width: 1280px)";

function useIsDesktop() {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia(DESKTOP_QUERY);
    setDesktop(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setDesktop(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return desktop;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Main content with an optional resizable side panel.
 *
 * Desktop (xl+): content and panel sit side by side; drag the divider (or focus it and use
 * ←/→, Home/End; double-click resets) to resize. The panel width is a percentage of the
 * container and is remembered in localStorage under `storageKey`.
 * Smaller screens: the panel opens as a full-screen overlay instead.
 *
 * `children` stay mounted in the same place whether the panel is open or not, so opening the
 * panel never resets the content's state.
 */
export function ResizableSplit({
  open,
  panel,
  children,
  defaultPanelPct = 40,
  minPanelPct = 25,
  maxPanelPct = 75,
  storageKey,
  className,
}: {
  open: boolean;
  panel: ReactNode;
  children: ReactNode;
  /** Panel width as a percentage of the whole container (default 40). */
  defaultPanelPct?: number;
  minPanelPct?: number;
  maxPanelPct?: number;
  storageKey?: string;
  className?: string;
}) {
  const isDesktop = useIsDesktop();
  const containerRef = useRef<HTMLDivElement>(null);
  const [pct, setPct] = useState(defaultPanelPct);
  const [dragging, setDragging] = useState(false);
  const [panelHeight, setPanelHeight] = useState<number | null>(null);
  const pctRef = useRef(pct);
  pctRef.current = pct;

  useEffect(() => {
    if (!storageKey) return;
    try {
      const saved = Number(window.localStorage.getItem(storageKey));
      if (Number.isFinite(saved) && saved > 0) setPct(clamp(saved, minPanelPct, maxPanelPct));
    } catch {
      /* storage unavailable */
    }
  }, [storageKey, minPanelPct, maxPanelPct]);

  const persist = useCallback(
    (value: number) => {
      if (!storageKey) return;
      try {
        window.localStorage.setItem(storageKey, String(Math.round(value * 10) / 10));
      } catch {
        /* storage unavailable */
      }
    },
    [storageKey],
  );

  // The dashboard scrolls inside <main>; keep the docked panel as tall as that viewport.
  useEffect(() => {
    if (!open || !isDesktop) return;
    const scroller = containerRef.current?.closest("main") ?? null;
    const measure = () => {
      const h = scroller ? scroller.clientHeight : window.innerHeight;
      setPanelHeight(Math.max(320, h - 16));
    };
    measure();
    window.addEventListener("resize", measure);
    const ro = scroller && typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (scroller) ro?.observe(scroller);
    return () => {
      window.removeEventListener("resize", measure);
      ro?.disconnect();
    };
  }, [open, isDesktop]);

  const updateFromPointer = (clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    setPct(clamp(((rect.right - clientX) / rect.width) * 100, minPanelPct, maxPanelPct));
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging) updateFromPointer(e.clientX);
  };
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
    persist(pctRef.current);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    const step = e.shiftKey ? 5 : 2;
    if (e.key === "ArrowLeft") next = pct + step;
    else if (e.key === "ArrowRight") next = pct - step;
    else if (e.key === "Home") next = maxPanelPct;
    else if (e.key === "End") next = minPanelPct;
    else if (e.key === "Enter") next = defaultPanelPct;
    if (next === null) return;
    e.preventDefault();
    const v = clamp(next, minPanelPct, maxPanelPct);
    setPct(v);
    persist(v);
  };

  const docked = open && isDesktop;
  const overlay = open && !isDesktop;

  return (
    <div
      ref={containerRef}
      className={cn("relative", docked && "flex items-start", dragging && "select-none", className)}
    >
      <div className="min-w-0 flex-1">{children}</div>

      {docked && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize panel"
            aria-valuemin={minPanelPct}
            aria-valuemax={maxPanelPct}
            aria-valuenow={Math.round(pct)}
            tabIndex={0}
            title="Drag to resize · double-click to reset"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={onKeyDown}
            onDoubleClick={() => {
              setPct(defaultPanelPct);
              persist(defaultPanelPct);
            }}
            className="no-print group relative z-10 w-3 shrink-0 cursor-col-resize touch-none self-stretch outline-none"
          >
            <div
              className={cn(
                "sticky top-[40vh] mx-auto h-16 w-1 rounded-full bg-border transition-colors",
                "group-hover:bg-primary/60 group-focus-visible:bg-primary",
                dragging && "bg-primary",
              )}
            />
          </div>
          <aside
            className="no-print sticky top-2 shrink-0 self-start overflow-hidden rounded-xl border bg-card shadow-sm"
            style={{ width: `${pct}%`, minWidth: 380, height: panelHeight ?? undefined }}
          >
            {panel}
          </aside>
          {/* While dragging, keep iframes/canvases from swallowing pointer events. */}
          {dragging && <div className="fixed inset-0 z-50 cursor-col-resize" />}
        </>
      )}

      {overlay &&
        createPortal(
          <aside className="no-print fixed inset-0 z-50 flex flex-col bg-background">{panel}</aside>,
          document.body,
        )}
    </div>
  );
}

/**
 * Full-viewport left/right split (e.g. Round 2 interviewer room).
 * Drag the divider (←/→, Home/End, double-click reset). Width remembered via `storageKey`.
 * Below `lg`, stacks vertically with no drag.
 */
export function FillResizableSplit({
  left,
  right,
  defaultRightPct = 34,
  minRightPct = 22,
  maxRightPct = 58,
  storageKey,
  className,
}: {
  left: ReactNode;
  right: ReactNode;
  defaultRightPct?: number;
  minRightPct?: number;
  maxRightPct?: number;
  storageKey?: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pct, setPct] = useState(defaultRightPct);
  const [dragging, setDragging] = useState(false);
  const [wide, setWide] = useState(false);
  const pctRef = useRef(pct);
  pctRef.current = pct;

  useEffect(() => {
    const mql = window.matchMedia("(min-width: 1024px)");
    setWide(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setWide(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!storageKey) return;
    try {
      const saved = Number(window.localStorage.getItem(storageKey));
      if (Number.isFinite(saved) && saved > 0) setPct(clamp(saved, minRightPct, maxRightPct));
    } catch {
      /* storage unavailable */
    }
  }, [storageKey, minRightPct, maxRightPct]);

  const persist = useCallback(
    (value: number) => {
      if (!storageKey) return;
      try {
        window.localStorage.setItem(storageKey, String(Math.round(value * 10) / 10));
      } catch {
        /* storage unavailable */
      }
    },
    [storageKey],
  );

  const updateFromPointer = (clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    setPct(clamp(((rect.right - clientX) / rect.width) * 100, minRightPct, maxRightPct));
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging) updateFromPointer(e.clientX);
  };
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
    persist(pctRef.current);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    const step = e.shiftKey ? 5 : 2;
    if (e.key === "ArrowLeft") next = pct + step;
    else if (e.key === "ArrowRight") next = pct - step;
    else if (e.key === "Home") next = maxRightPct;
    else if (e.key === "End") next = minRightPct;
    else if (e.key === "Enter") next = defaultRightPct;
    if (next === null) return;
    e.preventDefault();
    const v = clamp(next, minRightPct, maxRightPct);
    setPct(v);
    persist(v);
  };

  if (!wide) {
    return (
      <div ref={containerRef} className={cn("flex h-full min-h-0 flex-col", className)}>
        <div className="min-h-0 min-w-0 flex-[1.2] overflow-hidden">{left}</div>
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden border-t">{right}</div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn("flex h-full min-h-0", dragging && "select-none", className)}
    >
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{left}</div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        aria-valuemin={minRightPct}
        aria-valuemax={maxRightPct}
        aria-valuenow={Math.round(pct)}
        tabIndex={0}
        title="Drag to resize · double-click to reset"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        onDoubleClick={() => {
          setPct(defaultRightPct);
          persist(defaultRightPct);
        }}
        className="group relative z-10 w-3 shrink-0 cursor-col-resize touch-none self-stretch outline-none"
      >
        <div
          className={cn(
            "absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border transition-colors",
            "group-hover:bg-primary/50 group-focus-visible:bg-primary",
            dragging && "bg-primary",
          )}
        />
        <div
          className={cn(
            "absolute left-1/2 top-1/2 h-12 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-border transition-colors",
            "group-hover:bg-primary/60 group-focus-visible:bg-primary",
            dragging && "bg-primary",
          )}
        />
      </div>
      <aside
        className="flex min-h-0 shrink-0 flex-col overflow-hidden border-l bg-card text-card-foreground"
        style={{ width: `${pct}%`, minWidth: 280 }}
      >
        {right}
      </aside>
      {dragging && <div className="fixed inset-0 z-50 cursor-col-resize" />}
    </div>
  );
}
