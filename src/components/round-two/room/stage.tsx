"use client";

import { ParticipantTile, useTracks, type TrackReferenceOrPlaceholder } from "@livekit/components-react";
import { Track } from "livekit-client";
import { GripHorizontal, Maximize2, Minimize2, Pin, PinOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CANDIDATE_IDENTITY_PREFIX } from "@/lib/round-two/types";
import { cn } from "@/lib/utils";
import { LK_THEME } from "./lk-theme";

function key(t: TrackReferenceOrPlaceholder) {
  return `${t.participant.identity}:${t.source}`;
}

/**
 * Video stage: one large focus tile + overlay filmstrip.
 * Click any tile to pin it to the main stage (Meet-style); click again / unpin to restore auto focus.
 * Filmstrip is absolute so joining / mute never resizes the main tile.
 */
export function VideoStage({ className }: { className?: string }) {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  const visible = useMemo(
    () => tracks.filter((t) => !t.participant.identity.startsWith("agent:")),
    [tracks],
  );
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);

  useEffect(() => {
    if (pinnedKey && !visible.some((t) => key(t) === pinnedKey)) setPinnedKey(null);
  }, [visible, pinnedKey]);

  const screen = visible.find((t) => t.source === Track.Source.ScreenShare);
  const candidateCam = visible.find(
    (t) => t.source === Track.Source.Camera && t.participant.identity.startsWith(CANDIDATE_IDENTITY_PREFIX),
  );
  const firstRemote = visible.find((t) => t.source === Track.Source.Camera && !t.participant.isLocal);
  const autoFocus = screen ?? candidateCam ?? firstRemote ?? visible[0];
  const pinned = pinnedKey ? visible.find((t) => key(t) === pinnedKey) : undefined;
  const focus = pinned ?? autoFocus;
  const others = visible.filter((t) => !focus || key(t) !== key(focus));
  const isPinned = !!pinned;

  const pin = (t: TrackReferenceOrPlaceholder) => {
    const k = key(t);
    setPinnedKey((prev) => (prev === k ? null : k));
  };

  return (
    <div className={cn("relative min-h-0 flex-1 overflow-hidden", className)} {...LK_THEME}>
      <div className="absolute inset-0 overflow-hidden rounded-xl bg-black">
        {focus ? (
          <button
            type="button"
            className="group relative h-full w-full cursor-pointer border-0 bg-transparent p-0 text-left"
            onClick={() => {
              if (isPinned) setPinnedKey(null);
              else pin(focus);
            }}
            title={isPinned ? "Unpin" : "Pin this video"}
          >
            <ParticipantTile trackRef={focus} className="pointer-events-none h-full w-full [&_video]:object-contain" />
            <span
              className={cn(
                "absolute left-2 top-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-white shadow sm:left-3 sm:top-3",
                isPinned
                  ? "bg-primary/90"
                  : "bg-black/55 opacity-85 transition-opacity sm:opacity-0 sm:group-hover:opacity-100",
              )}
            >
              {isPinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
              {isPinned ? "Pinned · tap to unpin" : "Tap to pin"}
            </span>
          </button>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-white/60">Waiting for others to join…</div>
        )}
      </div>
      {others.length > 0 && (
        <div className="pointer-events-none absolute inset-x-2 bottom-2 z-10 flex h-20 gap-2 overflow-x-auto sm:h-24">
          {others.map((t) => {
            const k = key(t);
            const active = pinnedKey === k;
            return (
              <button
                key={k}
                type="button"
                title={`Pin ${t.participant.name || t.participant.identity}`}
                onClick={() => pin(t)}
                className={cn(
                  "pointer-events-auto relative aspect-video h-full shrink-0 overflow-hidden rounded-lg bg-black/90 transition ring-offset-1 ring-offset-black",
                  active ? "ring-2 ring-primary" : "ring-1 ring-white/20 hover:ring-2 hover:ring-white/60",
                )}
              >
                <ParticipantTile trackRef={t} className="pointer-events-none h-full w-full" />
                <span className="absolute bottom-1 left-1 inline-flex items-center gap-0.5 rounded bg-black/60 px-1 py-0.5 text-[9px] text-white">
                  <Pin className="h-2.5 w-2.5" />
                  {t.participant.name || (t.source === Track.Source.ScreenShare ? "Screen" : "Pin")}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const DEFAULT_POPUP_W = 340;
const DEFAULT_POPUP_H = 230;
const MIN_POPUP_W = 220;
const MIN_POPUP_H = 150;
const VIEWPORT_MARGIN = 12;

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

/**
 * Draggable, resizable floating video popup used when coding IDE or whiteboard is open
 * so interviewers can move/resize the candidate video anywhere and focus on the workspace.
 */
export function FloatingVideoStage() {
  const [minimized, setMinimized] = useState(false);
  const [size, setSize] = useState({ w: DEFAULT_POPUP_W, h: DEFAULT_POPUP_H });
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{
    mode: "move" | "resize";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  // Place initially at bottom-right above the control bar once window dimensions are known.
  useEffect(() => {
    const placeDefault = () => {
      const w = clamp(DEFAULT_POPUP_W, MIN_POPUP_W, window.innerWidth - VIEWPORT_MARGIN * 2);
      const h = clamp(DEFAULT_POPUP_H, MIN_POPUP_H, window.innerHeight - VIEWPORT_MARGIN * 2);
      setSize((prev) => ({
        w: clamp(prev.w, MIN_POPUP_W, window.innerWidth - VIEWPORT_MARGIN * 2),
        h: clamp(prev.h, MIN_POPUP_H, window.innerHeight - VIEWPORT_MARGIN * 2),
      }));
      setPos((prev) => {
        if (!prev) {
          return {
            x: Math.max(VIEWPORT_MARGIN, window.innerWidth - w - 24),
            y: Math.max(VIEWPORT_MARGIN, window.innerHeight - h - 88),
          };
        }
        return {
          x: clamp(prev.x, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, window.innerWidth - w - VIEWPORT_MARGIN)),
          y: clamp(prev.y, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, window.innerHeight - h - VIEWPORT_MARGIN)),
        };
      });
    };
    placeDefault();
    window.addEventListener("resize", placeDefault);
    return () => window.removeEventListener("resize", placeDefault);
  }, []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (d.mode === "move") {
        const activeW = minimized ? 220 : size.w;
        const activeH = minimized ? 36 : size.h;
        setPos({
          x: clamp(d.origX + dx, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, window.innerWidth - activeW - VIEWPORT_MARGIN)),
          y: clamp(d.origY + dy, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, window.innerHeight - activeH - VIEWPORT_MARGIN)),
        });
      } else {
        const maxW = Math.max(MIN_POPUP_W, window.innerWidth - d.origX - VIEWPORT_MARGIN);
        const maxH = Math.max(MIN_POPUP_H, window.innerHeight - d.origY - VIEWPORT_MARGIN);
        setSize({
          w: clamp(d.origW + dx, MIN_POPUP_W, maxW),
          h: clamp(d.origH + dy, MIN_POPUP_H, maxH),
        });
      }
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [minimized, size.w, size.h]);

  if (!pos) return null;

  return (
    <div
      style={{
        left: pos.x,
        top: pos.y,
        width: minimized ? 220 : size.w,
        height: minimized ? 36 : size.h,
      }}
      className="fixed z-40 flex flex-col overflow-hidden rounded-xl border border-white/15 bg-black shadow-2xl ring-1 ring-black/40 select-none"
    >
      <div
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          e.preventDefault();
          dragRef.current = {
            mode: "move",
            startX: e.clientX,
            startY: e.clientY,
            origX: pos.x,
            origY: pos.y,
            origW: size.w,
            origH: size.h,
          };
        }}
        className="flex h-9 shrink-0 cursor-grab items-center justify-between gap-2 border-b border-white/10 bg-zinc-900/95 px-2.5 text-xs text-white/90 active:cursor-grabbing"
        title="Drag to move anywhere"
      >
        <span className="flex min-w-0 items-center gap-1.5 font-medium">
          <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-white/60" aria-hidden />
          <span className="truncate">Candidate &amp; Panel</span>
        </span>
        <button
          type="button"
          onClick={() => setMinimized((m) => !m)}
          className="rounded p-1 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          title={minimized ? "Expand video" : "Minimize video"}
          aria-label={minimized ? "Expand video" : "Minimize video"}
        >
          {minimized ? <Maximize2 className="h-3.5 w-3.5" /> : <Minimize2 className="h-3.5 w-3.5" />}
        </button>
      </div>
      {!minimized && (
        <div className="relative flex min-h-0 flex-1">
          <VideoStage className="h-full w-full" />
          <div
            role="separator"
            aria-label="Resize video popup"
            title="Drag to resize"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              dragRef.current = {
                mode: "resize",
                startX: e.clientX,
                startY: e.clientY,
                origX: pos.x,
                origY: pos.y,
                origW: size.w,
                origH: size.h,
              };
            }}
            className="absolute bottom-0 right-0 z-20 flex h-5 w-5 cursor-nwse-resize items-end justify-end p-1 text-white/70 hover:text-white"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden className="pointer-events-none">
              <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </div>
        </div>
      )}
    </div>
  );
}
