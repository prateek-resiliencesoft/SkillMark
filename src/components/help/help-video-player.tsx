"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from "react";
import {
  Captions,
  CheckCircle2,
  Film,
  PictureInPicture2,
  Play,
  RotateCcw,
} from "lucide-react";
import { formatDuration, type ResolvedHelpVideo } from "@/content/help-videos";
import { useHelpWatchProgress } from "@/hooks/use-help-watch-progress";
import { cn } from "@/lib/utils";

const SPEEDS = [1, 1.25, 1.5, 2] as const;

export interface HelpVideoPlayerHandle {
  seekTo: (sec: number, autoPlay?: boolean) => void;
}

export interface HelpVideoPlayerProps {
  video: ResolvedHelpVideo;
  variant?: "theater" | "drawer" | "compact";
  startSec?: number;
  autoPlay?: boolean;
  onTimeChange?: (currentSec: number, durationSec: number) => void;
  className?: string;
}

export const HelpVideoPlayer = forwardRef<HelpVideoPlayerHandle, HelpVideoPlayerProps>(
  function HelpVideoPlayer(
    { video, variant = "theater", startSec, autoPlay = false, onTimeChange, className },
    ref,
  ) {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const lastSavedRef = useRef<number>(0);
    const { getEntry, recordProgress } = useHelpWatchProgress();

    const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
    const [captionsOn, setCaptionsOn] = useState(true);
    const [missingMedia, setMissingMedia] = useState(false);
    const [isPlaying, setIsPlaying] = useState(false);
    const [pipSupported, setPipSupported] = useState(false);

    useEffect(() => {
      setPipSupported(
        typeof document !== "undefined" &&
          "pictureInPictureEnabled" in document &&
          Boolean(document.pictureInPictureEnabled),
      );
    }, []);

    useEffect(() => {
      setMissingMedia(false);
      setIsPlaying(false);
      lastSavedRef.current = 0;
    }, [video.slug]);

    const seekTo = useCallback((sec: number, playAfter = true) => {
      const el = videoRef.current;
      if (!el) return;
      el.currentTime = Math.max(0, sec);
      if (playAfter) {
        void el.play().catch(() => {});
      }
    }, []);

    useImperativeHandle(ref, () => ({ seekTo }), [seekTo]);

    const applyTrackMode = useCallback((enabled: boolean) => {
      const el = videoRef.current;
      if (!el || !el.textTracks) return;
      for (let i = 0; i < el.textTracks.length; i++) {
        el.textTracks[i].mode = enabled ? "showing" : "hidden";
      }
    }, []);

    useEffect(() => {
      applyTrackMode(captionsOn);
    }, [captionsOn, applyTrackMode, video.slug]);

    const handleLoadedMetadata = () => {
      const el = videoRef.current;
      if (!el) return;
      el.playbackRate = speed;
      applyTrackMode(captionsOn);

      const saved = getEntry(video.slug);
      const targetStart =
        typeof startSec === "number" && startSec > 0
          ? startSec
          : saved && !saved.completed && saved.lastTimeSec > 2 && saved.lastTimeSec < (el.duration || video.durationSec) - 2
            ? saved.lastTimeSec
            : 0;
      if (targetStart > 0) {
        el.currentTime = targetStart;
      }
      if (autoPlay) {
        void el.play().catch(() => {});
      }
    };

    const handleTimeUpdate = () => {
      const el = videoRef.current;
      if (!el) return;
      const cur = el.currentTime;
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : video.durationSec;
      onTimeChange?.(cur, dur);

      if (Math.abs(cur - lastSavedRef.current) >= 3) {
        lastSavedRef.current = cur;
        recordProgress(video.slug, cur, dur);
      }
    };

    const handleEnded = () => {
      const el = videoRef.current;
      const dur = el && Number.isFinite(el.duration) ? el.duration : video.durationSec;
      recordProgress(video.slug, dur, dur);
      setIsPlaying(false);
    };

    const cycleSpeed = () => {
      const idx = SPEEDS.indexOf(speed);
      const next = SPEEDS[(idx + 1) % SPEEDS.length];
      setSpeed(next);
      if (videoRef.current) videoRef.current.playbackRate = next;
    };

    const togglePip = async () => {
      const el = videoRef.current;
      if (!el || !pipSupported) return;
      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        } else {
          await el.requestPictureInPicture();
        }
      } catch {
        // Ignore browser PiP rejection.
      }
    };

    const saved = getEntry(video.slug);

    return (
      <div
        className={cn(
          "overflow-hidden rounded-xl border border-border bg-zinc-950 text-white shadow-sm",
          className,
        )}
      >
        <div className="relative aspect-video w-full bg-zinc-950">
          {missingMedia ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-zinc-900 via-zinc-950 to-zinc-900 px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-white/5">
                <Film className="h-5 w-5 text-amber-400" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-white">{video.title}</p>
                <p className="max-w-sm text-xs text-zinc-400">
                  Walkthrough recording not uploaded to storage yet. Run{" "}
                  <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
                    npm run help:record -- {video.slug}
                  </code>{" "}
                  to capture and upload 1080p video.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMissingMedia(false)}
                className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/20"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry stream
              </button>
            </div>
          ) : (
            <>
              <video
                key={video.slug}
                ref={videoRef}
                src={video.videoUrl}
                poster={video.posterUrl}
                controls
                playsInline
                preload="metadata"
                crossOrigin="anonymous"
                onLoadedMetadata={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={handleEnded}
                onError={() => setMissingMedia(true)}
                className="h-full w-full object-contain"
              >
                <track
                  kind="captions"
                  src={video.captionsUrl}
                  srcLang="en"
                  label="English"
                  default={captionsOn}
                />
              </video>
              {!isPlaying && saved && !saved.completed && saved.lastTimeSec > 3 ? (
                <button
                  type="button"
                  onClick={() => seekTo(saved.lastTimeSec, true)}
                  className="absolute bottom-14 left-3 inline-flex items-center gap-1.5 rounded-full bg-black/75 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm transition-colors hover:bg-black/90"
                >
                  <Play className="h-3 w-3 fill-current" />
                  Resume at {formatDuration(saved.lastTimeSec)}
                </button>
              ) : null}
            </>
          )}
        </div>

        {/* Utility control bar */}
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-zinc-900/95 px-3 py-1.5 text-xs text-zinc-300",
            variant === "compact" && "px-2.5 py-1 text-[11px]",
          )}
        >
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
              1080p · {formatDuration(video.durationSec)}
            </span>
            {saved?.completed ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Watched
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={cycleSpeed}
              title="Playback speed"
              className="rounded px-2 py-0.5 font-mono text-[11px] text-zinc-200 transition-colors hover:bg-white/10"
            >
              {speed}x
            </button>
            <button
              type="button"
              onClick={() => setCaptionsOn((v) => !v)}
              title={captionsOn ? "Hide captions" : "Show captions"}
              aria-pressed={captionsOn}
              className={cn(
                "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] transition-colors",
                captionsOn
                  ? "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                  : "text-zinc-400 hover:bg-white/10 hover:text-zinc-200",
              )}
            >
              <Captions className="h-3.5 w-3.5" />
              {variant !== "compact" ? <span>CC</span> : null}
            </button>
            {pipSupported ? (
              <button
                type="button"
                onClick={() => void togglePip()}
                title="Picture in Picture"
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                <PictureInPicture2 className="h-3.5 w-3.5" />
                {variant === "theater" ? <span>PiP</span> : null}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  },
);
