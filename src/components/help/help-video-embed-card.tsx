"use client";

import { useState } from "react";
import Link from "next/link";
import { Clock, ExternalLink, Lightbulb, PanelRightOpen, Play } from "lucide-react";
import { findHelpVideo, formatDuration } from "@/content/help-videos";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HelpScreenIcon } from "./screen-icon";
import { HelpVideoPlayer } from "./help-video-player";
import { useHelpVideosSafe } from "./help-videos-provider";

export function HelpVideoEmbedCard({
  slug,
  startSec,
  onNavigate,
}: {
  slug: string;
  startSec?: number;
  onNavigate?: (href: string) => void;
}) {
  const video = findHelpVideo(slug);
  const helpDrawer = useHelpVideosSafe();
  const [playing, setPlaying] = useState(false);
  const [posterError, setPosterError] = useState(false);

  if (!video) return null;

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-border/80 bg-card text-foreground shadow-sm">
      {playing ? (
        <HelpVideoPlayer
          video={video}
          variant="compact"
          startSec={startSec}
          autoPlay
          className="rounded-none border-0"
        />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          className="group relative block aspect-video w-full overflow-hidden bg-zinc-950 text-left"
        >
          {!posterError ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={video.posterUrl}
              alt={video.title}
              onError={() => setPosterError(true)}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-zinc-900 via-zinc-800 to-zinc-950 p-4 text-center">
              <HelpScreenIcon icon={video.screen.icon} className="h-6 w-6 text-amber-400" />
              <span className="text-xs font-medium text-zinc-200">{video.title}</span>
            </div>
          )}
          <div className="absolute inset-0 flex items-center justify-center bg-black/30 transition-colors group-hover:bg-black/40">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/95 text-zinc-950 shadow-lg transition-transform group-hover:scale-110">
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            </span>
          </div>
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-amber-300 backdrop-blur-sm">
            <Lightbulb className="h-3 w-3" />
            Help Video
          </span>
          <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-white">
            <Clock className="h-2.5 w-2.5" />
            {formatDuration(video.durationSec)}
          </span>
        </button>
      )}

      <div className="space-y-2 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <Badge variant="secondary" className="gap-1 px-1.5 py-0 text-[10px]">
              <HelpScreenIcon icon={video.screen.icon} className="h-2.5 w-2.5" />
              {video.screen.title}
            </Badge>
            <p className="text-xs font-semibold leading-snug text-foreground">{video.title}</p>
            <p className="line-clamp-2 text-[11px] text-muted-foreground">{video.subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {!playing ? (
            <Button
              type="button"
              size="sm"
              className="h-7 gap-1 px-2.5 text-[11px]"
              onClick={() => setPlaying(true)}
            >
              <Play className="h-3 w-3 fill-current" />
              Play here
            </Button>
          ) : null}
          {helpDrawer ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2.5 text-[11px]"
              onClick={() => helpDrawer.openDrawer({ slug: video.slug, startSec })}
            >
              <PanelRightOpen className="h-3 w-3" />
              Open in Help Drawer
            </Button>
          ) : null}
          {onNavigate ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-[11px]"
              onClick={() => onNavigate(`/help?video=${encodeURIComponent(video.slug)}`)}
            >
              Full /help
              <ExternalLink className="h-3 w-3" />
            </Button>
          ) : (
            <Button asChild variant="ghost" size="sm" className="h-7 gap-1 px-2 text-[11px]">
              <Link href={`/help?video=${encodeURIComponent(video.slug)}`} target="_blank">
                Full /help
                <ExternalLink className="h-3 w-3" />
              </Link>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
