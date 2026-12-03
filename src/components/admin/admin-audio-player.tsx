"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import {
  AlertCircle,
  Download,
  Mic,
  RefreshCw,
  Trash2,
  Volume2,
} from "lucide-react";

export type AdminPrimaryAudio = {
  streamUrl: string;
  downloadUrl: string;
  downloadFilename: string;
  contentType: string;
  sizeBytes: number;
  source: "assembled" | "merged_mic_parts" | "merged_recording_parts" | "other_audio";
  partCount?: number;
  estimatedDurationSec?: number;
  micFallbackUrl?: string;
  micFallbackDownloadUrl?: string;
  micFallbackFilename?: string;
  micFallbackPartCount?: number;
};

function fmtClock(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return "0:00";
  const whole = Math.floor(sec);
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

function fmtSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${parseFloat((bytes / Math.pow(1024, i)).toFixed(1))} ${units[i]}`;
}

export function AdminAudioPlayer({
  audio,
  onDelete,
  deleteDisabled,
  compact = false,
  className,
}: {
  audio: AdminPrimaryAudio;
  onDelete?: () => void;
  deleteDisabled?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const [track, setTrack] = useState<"primary" | "mic">("primary");
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number | null>(null);
  const [isInfinityDuration, setIsInfinityDuration] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const hasMicTrack = Boolean(audio.micFallbackUrl);
  const usingMic = track === "mic" && hasMicTrack;
  const baseStreamUrl = usingMic ? audio.micFallbackUrl! : audio.streamUrl;
  const activeStreamUrl =
    reloadNonce > 0
      ? `${baseStreamUrl}${baseStreamUrl.includes("?") ? "&" : "?"}_r=${reloadNonce}`
      : baseStreamUrl;
  const activeDownloadUrl = usingMic
    ? (audio.micFallbackDownloadUrl ?? audio.downloadUrl)
    : audio.downloadUrl;
  const activeFilename = usingMic
    ? (audio.micFallbackFilename ?? audio.downloadFilename)
    : audio.downloadFilename;

  useEffect(() => {
    setCurrentTime(0);
    setDuration(null);
    setIsInfinityDuration(false);
    setErrorMsg(null);
  }, [activeStreamUrl]);

  const syncDuration = (el: HTMLAudioElement) => {
    const d = el.duration;
    if (d === Infinity) {
      setIsInfinityDuration(true);
      setDuration(null);
    } else if (Number.isFinite(d) && d > 0) {
      setIsInfinityDuration(false);
      setDuration(d);
    }
  };

  const sourceLabel = usingMic
    ? `Candidate mic (${audio.micFallbackPartCount ?? "merged"} parts)`
    : audio.source === "assembled"
      ? "Complete recording"
      : audio.source === "merged_mic_parts"
        ? `Merged mic track (${audio.partCount ?? 1} parts)`
        : audio.source === "merged_recording_parts"
          ? `Merged recording (${audio.partCount ?? 1} parts)`
          : "Audio recording";

  const timeStatus = (() => {
    if (duration !== null) {
      return `${fmtClock(currentTime)} / ${fmtClock(duration)}`;
    }
    if (isInfinityDuration) {
      if (audio.estimatedDurationSec && audio.estimatedDurationSec > 0) {
        return `${fmtClock(currentTime)} / ~${fmtClock(audio.estimatedDurationSec)} (WebM stream)`;
      }
      return `${fmtClock(currentTime)} elapsed (WebM stream)`;
    }
    if (audio.estimatedDurationSec && audio.estimatedDurationSec > 0) {
      return `${fmtClock(currentTime)} / ~${fmtClock(audio.estimatedDurationSec)}`;
    }
    return currentTime > 0 ? `${fmtClock(currentTime)} elapsed` : "Ready to play";
  })();

  return (
    <div
      className={cn(
        "rounded-xl border border-indigo-500/20 bg-indigo-500/[0.04] dark:border-indigo-500/20 dark:bg-indigo-950/20",
        compact ? "p-3 space-y-2" : "p-3.5 space-y-2.5",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-500">
            {usingMic || audio.source === "merged_mic_parts" ? (
              <Mic className="h-3.5 w-3.5" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-foreground">{sourceLabel}</span>
              <span className="rounded bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] text-indigo-600 dark:text-indigo-300">
                {usingMic ? "audio/webm" : audio.contentType}
              </span>
              {!usingMic ? (
                <span className="font-mono text-[10px] text-muted-foreground">
                  {fmtSize(audio.sizeBytes)}
                </span>
              ) : null}
            </div>
            <p className="font-mono text-[10px] text-muted-foreground truncate" title={activeFilename}>
              {timeStatus} · {activeFilename}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasMicTrack ? (
            <div className="inline-flex rounded-lg border border-border/60 bg-background/80 p-0.5 text-[10px] dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => setTrack("primary")}
                className={cn(
                  "rounded-md px-2 py-1 font-semibold transition-colors",
                  track === "primary"
                    ? "bg-indigo-600 text-white"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Full
              </button>
              <button
                type="button"
                onClick={() => setTrack("mic")}
                className={cn(
                  "rounded-md px-2 py-1 font-semibold transition-colors",
                  track === "mic"
                    ? "bg-indigo-600 text-white"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Mic Only
              </button>
            </div>
          ) : null}

          <a
            href={activeDownloadUrl}
            download={activeFilename}
            className="inline-flex items-center gap-1 rounded-lg border border-border/70 bg-background px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:border-indigo-500/50 hover:text-indigo-600 dark:border-white/[0.08] dark:bg-zinc-900 dark:hover:text-indigo-400 transition-colors"
            title={`Download ${activeFilename}`}
          >
            <Download className="h-3 w-3" />
            <span>Download</span>
          </a>

          {onDelete ? (
            <button
              type="button"
              disabled={deleteDisabled}
              onClick={onDelete}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/20 dark:text-rose-400 disabled:opacity-50 transition-colors"
              title="Delete session audio"
            >
              <Trash2 className="h-3 w-3" />
              <span>Delete Audio</span>
            </button>
          ) : null}
        </div>
      </div>

      {errorMsg ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-600 dark:text-rose-400">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setReloadNonce((n) => n + 1);
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded bg-rose-500/20 px-2 py-0.5 font-semibold hover:bg-rose-500/30"
          >
            <RefreshCw className="h-3 w-3" />
            Retry
          </button>
        </div>
      ) : null}

      <audio
        ref={audioRef}
        key={activeStreamUrl}
        controls
        preload="metadata"
        src={activeStreamUrl}
        className="w-full h-9"
        onLoadedMetadata={(e) => {
          setErrorMsg(null);
          syncDuration(e.currentTarget);
        }}
        onDurationChange={(e) => syncDuration(e.currentTarget)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onError={() => {
          setErrorMsg("Browser could not decode this audio stream. Try downloading or switching tracks.");
        }}
      />
    </div>
  );
}
