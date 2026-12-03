"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Lightbulb,
  Play,
  Search,
} from "lucide-react";
import {
  findHelpVideo,
  formatDuration,
  getScreenForPathname,
  getVideosByScreen,
  HELP_VIDEOS,
  searchHelpVideos,
} from "@/content/help-videos";
import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { useHelpWatchProgress } from "@/hooks/use-help-watch-progress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { HelpScreenIcon } from "./screen-icon";
import { HelpVideoPlayer, type HelpVideoPlayerHandle } from "./help-video-player";
import { useHelpVideosSafe } from "./help-videos-provider";

export function HelpVideosDrawer() {
  const help = useHelpVideosSafe();
  const pathname = usePathname();
  const router = useRouter();
  const { can } = useOrgPermissions();
  const { isWatched, toggleCompleted } = useHelpWatchProgress();
  const playerRef = useRef<HelpVideoPlayerHandle | null>(null);

  const [query, setQuery] = useState("");
  const [currentTime, setCurrentTime] = useState(0);
  const [expandedScreens, setExpandedScreens] = useState<Record<string, boolean>>({});

  const currentScreen = useMemo(() => getScreenForPathname(pathname), [pathname]);

  const groups = useMemo(
    () =>
      getVideosByScreen({
        currentScreenId: currentScreen?.id,
        can: (p) => can(p, true),
      }),
    [currentScreen?.id, can],
  );

  // Pick initial video whenever drawer opens or route changes without an explicit slug
  const activeVideo = useMemo(() => {
    if (help?.activeSlug) {
      const explicit = findHelpVideo(help.activeSlug);
      if (explicit) return explicit;
    }
    if (currentScreen) {
      const match = groups.find((g) => g.screen.id === currentScreen.id)?.videos[0];
      if (match) return match;
    }
    return groups[0]?.videos[0] ?? HELP_VIDEOS[0];
  }, [help?.activeSlug, currentScreen, groups]);

  useEffect(() => {
    if (!help?.open) return;
    const screenToExpand = help.focusedScreenId || activeVideo?.screenId || currentScreen?.id;
    if (screenToExpand) {
      setExpandedScreens((prev) => ({ ...prev, [screenToExpand]: true }));
    }
    setCurrentTime(help.startSec ?? 0);
  }, [help?.open, help?.focusedScreenId, help?.startSec, activeVideo?.screenId, currentScreen?.id]);

  const filteredGroups = useMemo(() => {
    const q = query.trim();
    if (!q) return groups;
    const matchedSlugs = new Set(
      searchHelpVideos(q, { can: (p) => can(p, true) }).map((v) => v.slug),
    );
    return groups
      .map((g) => ({
        ...g,
        videos: g.videos.filter((v) => matchedSlugs.has(v.slug)),
      }))
      .filter((g) => g.videos.length > 0);
  }, [groups, query, can]);

  if (!help) return null;

  const toggleScreen = (screenId: string) => {
    setExpandedScreens((prev) => ({ ...prev, [screenId]: !prev[screenId] }));
  };

  const activeChapter = activeVideo?.chapters.find(
    (c) => currentTime >= c.startSec && currentTime < c.endSec,
  );

  return (
    <Sheet open={help.open} onOpenChange={help.setOpen}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <SheetHeader className="border-b border-border px-5 py-4 pr-12 text-left">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Lightbulb className="h-4 w-4" />
              </div>
              <div>
                <SheetTitle className="text-base">Screen Help Videos</SheetTitle>
                <SheetDescription className="text-xs">
                  {currentScreen
                    ? `Walkthroughs for ${currentScreen.title} and all workspace screens`
                    : "Interactive 1080p walkthroughs for every screen"}
                </SheetDescription>
              </div>
            </div>
            <Button asChild variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
              <Link
                href={activeVideo ? `/help?video=${encodeURIComponent(activeVideo.slug)}` : "/help"}
                target="_blank"
                rel="noopener noreferrer"
              >
                Full Help Hub
                <ExternalLink className="h-3 w-3" />
              </Link>
            </Button>
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 code-scrollbar">
          {/* Active Inline Video Player */}
          {activeVideo ? (
            <section className="space-y-3">
              <HelpVideoPlayer
                ref={playerRef}
                video={activeVideo}
                variant="drawer"
                startSec={help.startSec}
                onTimeChange={(sec) => setCurrentTime(sec)}
              />

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary" className="gap-1 text-[10px] font-semibold uppercase tracking-wide">
                    <HelpScreenIcon icon={activeVideo.screen.icon} className="h-3 w-3" />
                    {activeVideo.screen.title}
                  </Badge>
                  {currentScreen?.id === activeVideo.screenId ? (
                    <Badge
                      variant="outline"
                      className="border-amber-500/40 bg-amber-500/10 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                    >
                      This screen
                    </Badge>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => toggleCompleted(activeVideo.slug, activeVideo.durationSec)}
                    className={cn(
                      "ml-auto inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors",
                      isWatched(activeVideo.slug)
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    {isWatched(activeVideo.slug) ? "Watched" : "Mark watched"}
                  </button>
                </div>

                <h3 className="text-sm font-semibold leading-snug text-foreground">
                  {activeVideo.title}
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {activeVideo.subtitle}
                </p>
              </div>

              {/* Chapter Jump Pills */}
              {activeVideo.chapters.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Chapters
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {activeVideo.chapters.map((ch) => {
                      const isCurrent = activeChapter?.id === ch.id;
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => playerRef.current?.seekTo(ch.startSec, true)}
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors",
                            isCurrent
                              ? "border-primary bg-primary/10 font-medium text-primary"
                              : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
                          )}
                        >
                          <span className="font-mono text-[10px] opacity-75">
                            {formatDuration(ch.startSec)}
                          </span>
                          <span>{ch.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Deep Actions */}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {activeVideo.primaryRoute && !pathname.startsWith(activeVideo.primaryRoute) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 text-xs"
                    onClick={() => {
                      help.closeDrawer();
                      router.push(activeVideo.primaryRoute);
                    }}
                  >
                    Go to {activeVideo.screen.title}
                    <ExternalLink className="h-3 w-3" />
                  </Button>
                ) : null}
                {activeVideo.relatedDocUrl ? (
                  <Button asChild variant="ghost" size="sm" className="h-7 gap-1.5 text-xs">
                    <Link href={activeVideo.relatedDocUrl} target="_blank" rel="noopener noreferrer">
                      <BookOpen className="h-3 w-3" />
                      Read written docs
                    </Link>
                  </Button>
                ) : null}
              </div>
            </section>
          ) : null}

          <hr className="border-border" />

          {/* Screen-Tag Dropdown Browser */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Browse by Screen
              </p>
              <span className="text-[11px] text-muted-foreground">
                {HELP_VIDEOS.length} videos · {groups.length} screens
              </span>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter screen tags, topics, or steps..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            {filteredGroups.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                No walkthrough videos match &ldquo;{query}&rdquo;.
              </p>
            ) : (
              <div className="space-y-2">
                {filteredGroups.map(({ screen, videos }) => {
                  const isCurrentScreen = currentScreen?.id === screen.id;
                  const isOpen = query.trim().length > 0 || Boolean(expandedScreens[screen.id]);
                  const watchedInGroup = videos.filter((v) => isWatched(v.slug)).length;

                  return (
                    <div
                      key={screen.id}
                      className={cn(
                        "overflow-hidden rounded-xl border transition-colors",
                        isCurrentScreen
                          ? "border-amber-500/40 bg-amber-500/[0.03]"
                          : "border-border bg-card",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => toggleScreen(screen.id)}
                        aria-expanded={isOpen}
                        className="flex w-full items-start gap-2.5 px-3.5 py-3 text-left transition-colors hover:bg-muted/50"
                      >
                        <span className="mt-0.5 text-muted-foreground">
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                              {screen.heading}
                            </span>
                            {isCurrentScreen ? (
                              <Badge
                                variant="outline"
                                className="h-4 border-amber-500/40 bg-amber-500/10 px-1.5 text-[9px] font-semibold text-amber-700 dark:text-amber-300"
                              >
                                Current screen
                              </Badge>
                            ) : null}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <HelpScreenIcon icon={screen.icon} className="h-3.5 w-3.5 text-primary" />
                            <span className="text-sm font-semibold text-foreground">
                              {screen.title}
                            </span>
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                            {screen.subtitle}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <Badge variant="secondary" className="text-[10px]">
                            {videos.length} {videos.length === 1 ? "video" : "videos"}
                          </Badge>
                          {watchedInGroup > 0 ? (
                            <p className="mt-1 text-[10px] text-emerald-600 dark:text-emerald-400">
                              {watchedInGroup}/{videos.length} watched
                            </p>
                          ) : null}
                        </div>
                      </button>

                      {isOpen ? (
                        <div className="divide-y divide-border/70 border-t border-border/70 bg-background/60">
                          {videos.map((v) => {
                            const selected = activeVideo?.slug === v.slug;
                            const watched = isWatched(v.slug);
                            return (
                              <button
                                key={v.slug}
                                type="button"
                                onClick={() => help.selectVideo(v.slug, 0)}
                                className={cn(
                                  "flex w-full items-start gap-3 px-3.5 py-2.5 text-left transition-colors",
                                  selected
                                    ? "bg-primary/10 text-foreground"
                                    : "hover:bg-muted/60",
                                )}
                              >
                                <div
                                  className={cn(
                                    "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border",
                                    selected
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "border-border bg-muted text-muted-foreground",
                                  )}
                                >
                                  <Play className="h-3 w-3 fill-current" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-xs font-semibold text-foreground">
                                      {v.title}
                                    </span>
                                    {watched ? (
                                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                                    ) : null}
                                  </div>
                                  <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                                    {v.subtitle}
                                  </p>
                                  <div className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground">
                                    <span className="inline-flex items-center gap-1">
                                      <Clock className="h-2.5 w-2.5" />
                                      {formatDuration(v.durationSec)}
                                    </span>
                                    <span>·</span>
                                    <span>{v.chapters.length} steps</span>
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
