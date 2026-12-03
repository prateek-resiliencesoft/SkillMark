"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Lightbulb,
  Link2,
  ListVideo,
  Play,
  Search,
  Sparkles,
} from "lucide-react";
import {
  findHelpVideo,
  formatDuration,
  getVideosByScreen,
  HELP_SCREEN_TAGS,
  HELP_VIDEOS,
  parseWebVtt,
  searchHelpVideos,
  type ResolvedHelpVideo,
  type WebVttCue,
} from "@/content/help-videos";
import { useHelpWatchProgress } from "@/hooks/use-help-watch-progress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ProductLogo } from "@/components/ui/product-logo";
import { cn } from "@/lib/utils";
import { HelpScreenIcon } from "./screen-icon";
import { HelpVideoPlayer, type HelpVideoPlayerHandle } from "./help-video-player";

function VideoCard({
  video,
  selected,
  onSelect,
}: {
  video: ResolvedHelpVideo;
  selected: boolean;
  onSelect: () => void;
}) {
  const { getEntry } = useHelpWatchProgress();
  const [posterError, setPosterError] = useState(false);
  const entry = getEntry(video.slug);
  const watched = Boolean(entry?.completed);
  const pct =
    entry && entry.durationSec > 0
      ? Math.min(100, Math.round((entry.lastTimeSec / entry.durationSec) * 100))
      : 0;

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "group flex flex-col overflow-hidden rounded-xl border text-left transition-all",
        selected
          ? "border-primary ring-2 ring-primary/20 bg-primary/[0.03]"
          : "border-border bg-card hover:border-primary/40 hover:shadow-md",
      )}
    >
      <div className="relative aspect-video w-full overflow-hidden bg-zinc-900">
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
            <HelpScreenIcon icon={video.screen.icon} className="h-7 w-7 text-amber-400/80" />
            <span className="line-clamp-1 text-xs font-medium text-zinc-300">
              {video.screen.title}
            </span>
          </div>
        )}

        <div className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-90 transition-opacity group-hover:bg-black/35">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/95 text-zinc-950 shadow-lg transition-transform group-hover:scale-110">
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          </div>
        </div>

        <div className="absolute top-2 left-2 flex items-center gap-1.5">
          {video.isNew ? (
            <span className="rounded-md bg-amber-500 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-950">
              New
            </span>
          ) : null}
          {watched ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
              <CheckCircle2 className="h-3 w-3" />
              Watched
            </span>
          ) : null}
        </div>

        <span className="absolute right-2 bottom-2 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white">
          {formatDuration(video.durationSec)}
        </span>

        {pct > 0 && !watched ? (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
            <div className="h-full bg-amber-500" style={{ width: `${pct}%` }} />
          </div>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            {video.screen.heading}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {video.chapters.length} steps
          </span>
        </div>
        <h4 className="line-clamp-2 text-sm font-semibold leading-snug text-foreground group-hover:text-primary">
          {video.title}
        </h4>
        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
          {video.subtitle}
        </p>
        {entry && !watched && entry.lastTimeSec > 3 ? (
          <p className="mt-auto pt-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
            Resume at {formatDuration(entry.lastTimeSec)}
          </p>
        ) : null}
      </div>
    </button>
  );
}

export function HelpCenterView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const playerRef = useRef<HelpVideoPlayerHandle | null>(null);
  const theaterRef = useRef<HTMLElement | null>(null);
  const { isWatched, toggleCompleted } = useHelpWatchProgress();

  const initialVideoSlug = searchParams.get("video");
  const initialScreen = searchParams.get("screen") || "all";
  const initialTimeParam = Number(searchParams.get("t") || "0");
  const initialStartSec = Number.isFinite(initialTimeParam) && initialTimeParam > 0 ? initialTimeParam : undefined;

  const [selectedSlug, setSelectedSlug] = useState<string>(
    () => findHelpVideo(initialVideoSlug)?.slug ?? HELP_VIDEOS[0].slug,
  );
  const [startSec, setStartSec] = useState<number | undefined>(initialStartSec);
  const [query, setQuery] = useState("");
  const [screenFilter, setScreenFilter] = useState<string>(initialScreen);
  const [unwatchedOnly, setUnwatchedOnly] = useState(false);
  const [rightTab, setRightTab] = useState<"chapters" | "transcript">("chapters");
  const [currentTime, setCurrentTime] = useState(initialStartSec ?? 0);
  const [cues, setCues] = useState<WebVttCue[]>([]);
  const [copiedLink, setCopiedLink] = useState(false);
  const [expandedScreens, setExpandedScreens] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(HELP_SCREEN_TAGS.map((s) => [s.id, true])),
  );

  // Sync URL query params if user navigates via deep link
  useEffect(() => {
    const v = findHelpVideo(searchParams.get("video"));
    if (v) setSelectedSlug(v.slug);
    const s = searchParams.get("screen");
    if (s) setScreenFilter(s);
    const t = Number(searchParams.get("t") || "0");
    if (Number.isFinite(t) && t > 0) setStartSec(t);
  }, [searchParams]);

  const activeVideo = useMemo(
    () => findHelpVideo(selectedSlug) ?? HELP_VIDEOS[0],
    [selectedSlug],
  );

  // Load WebVTT captions for the active video to render interactive transcript
  useEffect(() => {
    let cancelled = false;
    setCues([]);
    fetch(activeVideo.captionsUrl)
      .then((res) => (res.ok ? res.text() : ""))
      .then((text) => {
        if (!cancelled && text) setCues(parseWebVtt(text));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeVideo.captionsUrl]);

  const allGroups = useMemo(() => getVideosByScreen(), []);

  const filteredGroups = useMemo(() => {
    const matches = new Set(
      searchHelpVideos(query, { screenId: screenFilter }).map((v) => v.slug),
    );
    return allGroups
      .filter((g) => screenFilter === "all" || g.screen.id === screenFilter)
      .map((g) => ({
        ...g,
        videos: g.videos.filter(
          (v) => matches.has(v.slug) && (!unwatchedOnly || !isWatched(v.slug)),
        ),
      }))
      .filter((g) => g.videos.length > 0);
  }, [allGroups, query, screenFilter, unwatchedOnly, isWatched]);

  const watchedTotal = useMemo(
    () => HELP_VIDEOS.filter((v) => isWatched(v.slug)).length,
    [isWatched],
  );

  const selectVideo = (slug: string, seekSec = 0) => {
    setSelectedSlug(slug);
    setStartSec(seekSec);
    setCurrentTime(seekSec);
    const nextUrl = seekSec > 0 ? `/help?video=${encodeURIComponent(slug)}&t=${Math.floor(seekSec)}` : `/help?video=${encodeURIComponent(slug)}`;
    router.replace(nextUrl, { scroll: false });
    theaterRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const copyShareLink = () => {
    const sec = Math.floor(currentTime);
    const url = `${window.location.origin}/help?video=${encodeURIComponent(activeVideo.slug)}${sec > 2 ? `&t=${sec}` : ""}`;
    void navigator.clipboard?.writeText(url).then(() => {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    });
  };

  const activeChapter = activeVideo.chapters.find(
    (c) => currentTime >= c.startSec && currentTime < c.endSec,
  );
  const activeCue = cues.find((c) => currentTime >= c.startSec && currentTime <= c.endSec);

  const allExpanded = filteredGroups.every((g) => expandedScreens[g.screen.id] !== false);
  const toggleAllAccordions = () => {
    const nextState = !allExpanded;
    setExpandedScreens((prev) => {
      const next = { ...prev };
      for (const g of filteredGroups) next[g.screen.id] = nextState;
      return next;
    });
  };

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      {/* Sticky Header matching /docs navigation */}
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-3">
          <Link href="/help" className="flex items-center gap-2 shrink-0 group">
            <ProductLogo
              size={28}
              className="transition-transform duration-300 group-hover:scale-105"
            />
            <div className="flex items-center gap-2">
              <span className="font-heading text-sm font-bold tracking-[1.2px]">
                RESILIENCESOFT
              </span>
              <Badge
                variant="outline"
                className="gap-1 border-amber-500/40 bg-amber-500/10 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
              >
                <Lightbulb className="h-3 w-3" />
                Help Videos
              </Badge>
            </div>
          </Link>

          <nav className="flex items-center gap-3 text-xs font-medium">
            <Link
              href="/docs"
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Docs
            </Link>
            <Button asChild size="sm" variant="outline" className="h-8 text-xs">
              <Link href="/dashboard">Back to Workspace</Link>
            </Button>
          </nav>
        </div>
      </header>

      {/* Hero + Search + Screen-Tag Filter Chips */}
      <section className="border-b border-border bg-gradient-to-b from-zinc-950 via-zinc-900 to-zinc-950 px-5 py-12 text-white">
        <div className="mx-auto max-w-6xl space-y-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="space-y-2.5 max-w-2xl">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[1.8px] text-amber-300">
                <Lightbulb className="h-3.5 w-3.5" />
                Interactive Video Walkthroughs · 1080p
              </span>
              <h1 className="font-heading text-3xl font-bold tracking-tight sm:text-4xl">
                Master every screen in minutes
              </h1>
              <p className="text-sm leading-relaxed text-zinc-300 sm:text-base">
                Browse screen-by-screen walkthrough videos with zoomed cursor highlights, step chapters,
                voice narration, and searchable transcripts.
              </p>
            </div>

            <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-xs">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
              </div>
              <div>
                <p className="font-semibold text-white">
                  {watchedTotal} of {HELP_VIDEOS.length} watched
                </p>
                <p className="text-[11px] text-zinc-400">
                  Progress saved automatically
                </p>
              </div>
            </div>
          </div>

          {/* Search & Filters */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search screens, features, chapters, or keywords (e.g. CV batch, BYOK, scorecard)..."
                className="h-11 border-white/15 bg-white/10 pl-10 text-sm text-white placeholder:text-zinc-400 focus-visible:ring-amber-400"
              />
            </div>
            <button
              type="button"
              onClick={() => setUnwatchedOnly((v) => !v)}
              aria-pressed={unwatchedOnly}
              className={cn(
                "inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-md border px-4 text-xs font-medium transition-colors",
                unwatchedOnly
                  ? "border-amber-400 bg-amber-500/20 text-amber-200"
                  : "border-white/15 bg-white/5 text-zinc-200 hover:bg-white/10",
              )}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Unwatched only
            </button>
          </div>

          {/* Screen-Tag Filter Chips */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setScreenFilter("all")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                screenFilter === "all"
                  ? "border-amber-400 bg-amber-400 text-zinc-950"
                  : "border-white/15 bg-white/5 text-zinc-200 hover:bg-white/10",
              )}
            >
              All screens
              <span className="rounded-full bg-black/15 px-1.5 py-0.5 text-[10px]">
                {HELP_VIDEOS.length}
              </span>
            </button>

            {allGroups.map(({ screen, videos }) => {
              const active = screenFilter === screen.id;
              return (
                <button
                  key={screen.id}
                  type="button"
                  onClick={() => setScreenFilter(active ? "all" : screen.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "border-amber-400 bg-amber-400 text-zinc-950"
                      : "border-white/15 bg-white/5 text-zinc-200 hover:bg-white/10",
                  )}
                >
                  <HelpScreenIcon icon={screen.icon} className="h-3.5 w-3.5" />
                  <span>{screen.title}</span>
                  <span className="rounded-full bg-black/15 px-1.5 py-0.5 text-[10px]">
                    {videos.length}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-12 px-5 py-10">
        {/* Spotlight Theater Section */}
        <section ref={theaterRef} className="scroll-mt-20 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="gap-1.5 text-[11px] font-semibold uppercase tracking-wide">
                <HelpScreenIcon icon={activeVideo.screen.icon} className="h-3.5 w-3.5" />
                {activeVideo.screen.heading} · {activeVideo.screen.title}
              </Badge>
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Clock className="h-3.5 w-3.5" />
                {formatDuration(activeVideo.durationSec)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => toggleCompleted(activeVideo.slug, activeVideo.durationSec)}
              >
                <CheckCircle2
                  className={cn(
                    "h-3.5 w-3.5",
                    isWatched(activeVideo.slug) ? "text-emerald-500" : "text-muted-foreground",
                  )}
                />
                {isWatched(activeVideo.slug) ? "Watched" : "Mark as watched"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={copyShareLink}
              >
                {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Link2 className="h-3.5 w-3.5" />}
                {copiedLink ? "Link copied" : "Copy link"}
              </Button>
              <Button asChild size="sm" className="h-8 gap-1.5 text-xs">
                <Link href={activeVideo.primaryRoute}>
                  Go to {activeVideo.screen.title}
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left: Video + Metadata */}
            <div className="space-y-4 lg:col-span-8">
              <HelpVideoPlayer
                ref={playerRef}
                video={activeVideo}
                variant="theater"
                startSec={startSec}
                onTimeChange={(sec) => setCurrentTime(sec)}
              />

              <div className="rounded-xl border border-border bg-card p-5 space-y-2">
                <h2 className="text-xl font-bold tracking-tight text-foreground">
                  {activeVideo.title}
                </h2>
                <p className="text-sm font-medium text-muted-foreground">
                  {activeVideo.subtitle}
                </p>
                <p className="pt-1 text-sm leading-relaxed text-muted-foreground">
                  {activeVideo.description}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                    Route: {activeVideo.primaryRoute}
                  </span>
                  {activeVideo.relatedDocUrl ? (
                    <Link
                      href={activeVideo.relatedDocUrl}
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      Related written guide
                    </Link>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Right: Chapters & Transcript Panel */}
            <aside className="flex flex-col overflow-hidden rounded-xl border border-border bg-card lg:col-span-4">
              <div className="grid grid-cols-2 border-b border-border bg-muted/40 p-1">
                <button
                  type="button"
                  onClick={() => setRightTab("chapters")}
                  className={cn(
                    "inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors",
                    rightTab === "chapters"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <ListVideo className="h-3.5 w-3.5" />
                  Chapters ({activeVideo.chapters.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab("transcript")}
                  className={cn(
                    "inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors",
                    rightTab === "transcript"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Transcript
                </button>
              </div>

              <div className="max-h-[460px] flex-1 overflow-y-auto p-3 space-y-2 code-scrollbar">
                {rightTab === "chapters" ? (
                  activeVideo.chapters.map((ch, idx) => {
                    const isCurrent = activeChapter?.id === ch.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => playerRef.current?.seekTo(ch.startSec, true)}
                        className={cn(
                          "w-full rounded-lg border p-3 text-left transition-colors",
                          isCurrent
                            ? "border-primary bg-primary/10"
                            : "border-border/70 bg-background hover:bg-muted/60",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-primary">
                            Step {idx + 1}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            {formatDuration(ch.startSec)} – {formatDuration(ch.endSec)}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-semibold text-foreground">{ch.title}</p>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                          {ch.summary}
                        </p>
                      </button>
                    );
                  })
                ) : cues.length > 0 ? (
                  cues.map((cue) => {
                    const isCurrent = activeCue?.index === cue.index;
                    return (
                      <button
                        key={cue.index}
                        type="button"
                        onClick={() => playerRef.current?.seekTo(cue.startSec, true)}
                        className={cn(
                          "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                          isCurrent
                            ? "bg-primary/10 text-foreground font-medium"
                            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                        )}
                      >
                        <span className="mt-0.5 shrink-0 font-mono text-[10px] text-primary">
                          {formatDuration(cue.startSec)}
                        </span>
                        <span className="leading-relaxed">{cue.text}</span>
                      </button>
                    );
                  })
                ) : (
                  <div className="space-y-2 p-2">
                    <p className="text-xs text-muted-foreground">
                      Synced WebVTT transcript appears automatically once this video is recorded.
                      Key walkthrough steps:
                    </p>
                    {activeVideo.chapters.map((ch) => (
                      <div key={ch.id} className="rounded-md bg-muted/50 p-2.5 text-xs">
                        <p className="font-medium text-foreground">{ch.title}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">{ch.summary}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          </div>
        </section>

        {/* Collapsible Screen-Tag Dropdown Sections */}
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold tracking-tight">Walkthroughs by Screen</h2>
              <p className="text-xs text-muted-foreground">
                Expand any screen tag dropdown below to explore all videos for that workspace area.
              </p>
            </div>
            {filteredGroups.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 text-xs"
                onClick={toggleAllAccordions}
              >
                {allExpanded ? "Collapse all" : "Expand all"}
              </Button>
            ) : null}
          </div>

          {filteredGroups.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-10 text-center space-y-2">
              <p className="text-sm font-medium">No matching help videos found</p>
              <p className="text-xs text-muted-foreground">
                Try clearing your search filter or disabling &ldquo;Unwatched only&rdquo;.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setQuery("");
                  setScreenFilter("all");
                  setUnwatchedOnly(false);
                }}
              >
                Reset filters
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredGroups.map(({ screen, videos }) => {
                const isOpen = expandedScreens[screen.id] !== false;
                const watchedCount = videos.filter((v) => isWatched(v.slug)).length;

                return (
                  <div
                    key={screen.id}
                    className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm"
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() =>
                        setExpandedScreens((prev) => ({
                          ...prev,
                          [screen.id]: !isOpen,
                        }))
                      }
                      className="flex w-full items-start gap-3.5 px-5 py-4 text-left transition-colors hover:bg-muted/40"
                    >
                      <div className="mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <HelpScreenIcon icon={screen.icon} className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-[1.4px] text-amber-600 dark:text-amber-400">
                            {screen.heading}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            {screen.routes[0]}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-foreground">{screen.title}</h3>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {screen.subtitle}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-3 self-center">
                        <div className="hidden text-right sm:block">
                          <Badge variant="secondary" className="text-[11px]">
                            {videos.length} {videos.length === 1 ? "video" : "videos"}
                          </Badge>
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {watchedCount}/{videos.length} watched
                          </p>
                        </div>
                        <span className="text-muted-foreground">
                          {isOpen ? (
                            <ChevronDown className="h-5 w-5" />
                          ) : (
                            <ChevronRight className="h-5 w-5" />
                          )}
                        </span>
                      </div>
                    </button>

                    {isOpen ? (
                      <div className="border-t border-border bg-muted/20 p-5">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                          {videos.map((video) => (
                            <VideoCard
                              key={video.slug}
                              video={video}
                              selected={activeVideo.slug === video.slug}
                              onSelect={() => selectVideo(video.slug, 0)}
                            />
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-border px-6 py-5">
        <div className="mx-auto flex max-w-6xl items-center justify-between text-xs text-muted-foreground">
          <span>&copy; {new Date().getFullYear()} ResilienceSoft Interview AI</span>
          <div className="flex items-center gap-4">
            <Link href="/docs" className="hover:text-foreground">
              Documentation
            </Link>
            <Link href="/dashboard" className="hover:text-foreground">
              Workspace
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
