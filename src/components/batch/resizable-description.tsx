"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ChevronDown, ChevronUp, GripHorizontal } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const PREFIX = "sm:desc-height:";

/** Clamp a stored/dragged height between the collapsed and full content heights. */
export function clampDescriptionHeight(h: number, collapsed: number, full: number): number {
  const lo = Math.min(collapsed, full);
  return Math.round(Math.min(full, Math.max(lo, h)));
}

/**
 * A text box that shows the first few lines and can be dragged taller/shorter
 * (bottom handle) or toggled to the full text. The height persists in
 * localStorage under `sm:desc-height:<storageId>`. Line breaks are kept.
 */
export function ResizableDescription({
  text,
  storageId,
  label = "Description",
  collapsedLines = 4,
  className,
}: {
  text: string;
  storageId: string;
  label?: string;
  collapsedLines?: number;
  className?: string;
}) {
  const storageKey = `${PREFIX}${storageId}`;
  const contentRef = useRef<HTMLParagraphElement>(null);
  const [full, setFull] = useState(0);
  const [lineHeight, setLineHeight] = useState(22);
  const [height, setHeight] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    try {
      const v = Number(window.localStorage.getItem(storageKey));
      setHeight(Number.isFinite(v) && v > 0 ? v : null);
    } catch {
      setHeight(null);
    }
  }, [storageKey]);

  // Track the natural content height (changes with width/text).
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const measure = () => {
      setFull(el.scrollHeight);
      const lh = parseFloat(getComputedStyle(el).lineHeight);
      if (Number.isFinite(lh) && lh > 0) setLineHeight(lh);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);

  const collapsed = Math.ceil(lineHeight * collapsedLines);
  const overflowing = full > collapsed + 2;
  const shown = overflowing ? clampDescriptionHeight(height ?? collapsed, collapsed, full) : undefined;
  const expanded = !overflowing || (shown ?? 0) >= full - 1;

  const save = useCallback(
    (h: number | null) => {
      try {
        if (h == null) window.localStorage.removeItem(storageKey);
        else window.localStorage.setItem(storageKey, String(Math.round(h)));
      } catch {
        /* ignore */
      }
    },
    [storageKey],
  );

  const onGripDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!overflowing) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = shown ?? collapsed;
    let next = startH;
    setDragging(true);
    const move = (ev: PointerEvent) => {
      next = clampDescriptionHeight(startH + ev.clientY - startY, collapsed, full);
      setHeight(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDragging(false);
      save(next);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onGripKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!overflowing) return;
    const step = e.shiftKey ? lineHeight * 4 : lineHeight;
    let next: number | null = null;
    if (e.key === "ArrowDown") next = (shown ?? collapsed) + step;
    if (e.key === "ArrowUp") next = (shown ?? collapsed) - step;
    if (next == null) return;
    e.preventDefault();
    next = clampDescriptionHeight(next, collapsed, full);
    setHeight(next);
    save(next);
  };

  const toggle = () => {
    const next = expanded ? collapsed : full;
    setHeight(next);
    save(expanded ? null : next);
  };

  return (
    <div className={cn("min-w-0 rounded-lg border bg-muted/30", className)}>
      <div className="flex items-center justify-between gap-2 px-4 pt-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        {overflowing && (
          <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={toggle} aria-expanded={expanded}>
            {expanded ? <ChevronUp className="mr-1 h-3.5 w-3.5" /> : <ChevronDown className="mr-1 h-3.5 w-3.5" />}
            {expanded ? "Show less" : "Show full"}
          </Button>
        )}
      </div>
      <div className="relative px-4 pb-3 pt-1">
        <div
          className={cn("overflow-hidden", !dragging && "transition-[height] duration-150")}
          style={shown != null ? { height: shown } : undefined}
        >
          <p ref={contentRef} className="whitespace-pre-line break-words text-sm leading-relaxed text-foreground/80">
            {text}
          </p>
        </div>
        {overflowing && !expanded && (
          <div className="pointer-events-none absolute inset-x-4 bottom-3 h-6 bg-gradient-to-t from-muted/80 to-transparent" />
        )}
      </div>
      {overflowing && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={`Resize ${label.toLowerCase()}`}
          aria-valuemin={Math.min(collapsed, full)}
          aria-valuemax={full}
          aria-valuenow={shown}
          tabIndex={0}
          title="Drag to show more or less"
          onPointerDown={onGripDown}
          onKeyDown={onGripKey}
          onDoubleClick={toggle}
          className={cn(
            "flex h-4 cursor-row-resize touch-none select-none items-center justify-center rounded-b-lg border-t text-muted-foreground/60 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
            dragging && "bg-muted",
          )}
        >
          <GripHorizontal className="h-3.5 w-3.5" aria-hidden />
        </div>
      )}
    </div>
  );
}
