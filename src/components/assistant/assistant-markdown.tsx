"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { BlurFadeText } from "@/components/ui/blur-fade-text";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { parseMarkdownBlocks, type MdBlock } from "@/lib/assistant/markdown-blocks";
import { HelpVideoEmbedCard } from "@/components/help/help-video-embed-card";
import { cn } from "@/lib/utils";

type Role = "user" | "assistant";

export function FormattedText({
  text,
  role,
  onNavigate,
  animate = false,
}: {
  text: string;
  role: Role;
  onNavigate: (href: string) => void;
  /** Blur-fade each new word in (used while a reply streams). */
  animate?: boolean;
}) {
  // Parse markdown links `[label](url)`, bold `**text**`, `@mentions`, and inline code `` `code` `` safely without HTML injection.
  const parts = text.split(/(\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`|@[\w-]+)/g);
  return (
    <span className="whitespace-pre-wrap break-words">
      {parts.map((part, idx) => {
        const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
        if (linkMatch) {
          const [, label, href] = linkMatch;
          const isInternal = href.startsWith("/");
          return isInternal ? (
            <button
              key={idx}
              type="button"
              onClick={() => onNavigate(href)}
              className={cn(
                "inline-flex items-center gap-0.5 font-medium underline underline-offset-2",
                role === "user" ? "text-sky-200 hover:text-white" : "text-primary hover:opacity-80",
              )}
            >
              {label}
              <ExternalLink className="h-3 w-3 shrink-0" />
            </button>
          ) : (
            <a
              key={idx}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-primary underline underline-offset-2"
            >
              {label}
            </a>
          );
        }
        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
          return <strong key={idx} className="font-semibold">{part.slice(2, -2)}</strong>;
        }
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          return (
            <code
              key={idx}
              className="rounded bg-black/10 px-1 py-0.5 font-mono text-[11px] dark:bg-white/10"
            >
              {part.slice(1, -1)}
            </code>
          );
        }
        if (/^@[\w-]+$/.test(part)) {
          return (
            <span
              key={idx}
              className={cn(
                "font-medium",
                role === "user" ? "text-sky-300 dark:text-sky-600" : "text-sky-600 dark:text-sky-400",
              )}
            >
              {part}
            </span>
          );
        }
        return animate && part ? <BlurFadeText key={idx} text={part} /> : part;
      })}
    </span>
  );
}

// ── Cell rendering ─────────────────────────────────────────────────────────

const STATUS_TONES: Array<{ match: RegExp; tone: string; bar: string }> = [
  {
    match: /^(completed|complete|passed|pass|done|hire|hired|active|approved|shortlisted|success|ok)$/i,
    tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    bar: "bg-emerald-500",
  },
  {
    match: /^(disqualified|failed|fail|rejected|reject|error|blocked|revoked)$/i,
    tone: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    bar: "bg-rose-500",
  },
  {
    match: /^(abandoned|expired|cancelled|canceled|stopped|skipped|inactive)$/i,
    tone: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    bar: "bg-amber-500",
  },
  {
    match: /^(in[ _-]?progress|pending|running|invited|scheduled|started|waiting|queued|draft)$/i,
    tone: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    bar: "bg-sky-500",
  },
];

function statusTone(value: string) {
  return STATUS_TONES.find((s) => s.match.test(value.trim()));
}

const UUID_LIKE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?(?:-?(?:\.{3}|…))?$/i;
const FULL_LINK = /^\[([^\]]+)\]\(([^)]+)\)$/;
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}.*)?$/;
const SCORE_VALUE = /^(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?)|%)?$/;

function CopyChip({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={copied ? "Copied" : `Copy ${value}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        });
      }}
      className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-muted/60 px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/80 transition-colors hover:bg-muted"
    >
      {value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value}
      {copied ? <Check className="h-2.5 w-2.5 text-emerald-500" /> : <Copy className="h-2.5 w-2.5 opacity-60" />}
    </button>
  );
}

function scorePercent(value: string): { pct: number; label: string } | null {
  const m = SCORE_VALUE.exec(value.trim());
  if (!m) return null;
  const n = Number(m[1]);
  const denom = m[2] ? Number(m[2]) : value.includes("%") ? 100 : n <= 10 ? 10 : 100;
  if (!denom || n > denom) return null;
  return { pct: Math.round((n / denom) * 100), label: value.trim() };
}

function Cell({ value, column, onNavigate }: { value: string; column: string; onNavigate: (href: string) => void }) {
  const v = value.trim();
  if (!v || /^(-|—|n\/a|na|none|null|undefined)$/i.test(v)) return <span className="text-muted-foreground">—</span>;

  if (v.includes("\n")) {
    const lines = v.split("\n").map((l) => l.trim()).filter(Boolean);
    return (
      <div className="flex flex-col items-start gap-1">
        {lines.map((l, i) => (
          <Cell key={i} value={l} column={column} onNavigate={onNavigate} />
        ))}
      </div>
    );
  }

  const link = FULL_LINK.exec(v);
  if (link) {
    const [, label, href] = link;
    const internal = href.startsWith("/");
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-6 gap-1 whitespace-nowrap px-2 text-[11px]"
        onClick={() => (internal ? onNavigate(href) : window.open(href, "_blank", "noopener,noreferrer"))}
      >
        {label}
        <ExternalLink className="h-3 w-3" />
      </Button>
    );
  }

  const status = /status|state|outcome|result|decision|verdict/i.test(column) || (v === v.toUpperCase() && /[A-Z]/.test(v))
    ? statusTone(v)
    : undefined;
  if (status) {
    return (
      <Badge variant="outline" className={cn("whitespace-nowrap px-2 py-0 text-[10px] font-semibold uppercase tracking-wide", status.tone)}>
        {v.replace(/[_-]/g, " ")}
      </Badge>
    );
  }

  if (UUID_LIKE.test(v)) return <CopyChip value={v} />;

  if (/score|rating|match|fit|percent|%/i.test(column)) {
    const score = scorePercent(v);
    if (score) {
      return (
        <div className="flex min-w-[88px] items-center gap-2">
          <Progress value={score.pct} className="h-1.5 flex-1" />
          <span className="text-[11px] font-semibold tabular-nums">{score.label}</span>
        </div>
      );
    }
  }

  if (DATE_LIKE.test(v)) return <span className="whitespace-nowrap tabular-nums text-muted-foreground">{v}</span>;

  return <FormattedText text={v} role="assistant" onNavigate={onNavigate} />;
}

function StatusBreakdown({ values }: { values: string[] }) {
  const counts = new Map<string, { n: number; bar: string }>();
  for (const raw of values) {
    const key = raw.trim().toLowerCase().replace(/[_-]/g, " ");
    const tone = statusTone(raw);
    if (!key || !tone) continue;
    counts.set(key, { n: (counts.get(key)?.n ?? 0) + 1, bar: tone.bar });
  }
  const total = Array.from(counts.values()).reduce((a, c) => a + c.n, 0);
  if (counts.size < 1 || total < 2) return null;
  return (
    <div className="space-y-1.5 border-b border-border/60 px-3 py-2.5">
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label="Status breakdown">
        {Array.from(counts.entries()).map(([k, { n, bar }]) => (
          <div key={k} className={cn("h-full transition-all", bar)} style={{ width: `${(n / total) * 100}%` }} title={`${k}: ${n}`} />
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {Array.from(counts.entries()).map(([k, { n, bar }]) => (
          <Badge key={k} variant="secondary" className="gap-1 px-1.5 py-0 text-[10px] font-medium capitalize">
            <span className={cn("h-1.5 w-1.5 rounded-full", bar)} />
            {k} · {n}
          </Badge>
        ))}
      </div>
    </div>
  );
}

function MdTable({
  block,
  onNavigate,
}: {
  block: Extract<MdBlock, { type: "table" }>;
  onNavigate: (href: string) => void;
}) {
  const statusCol = block.header.findIndex((h) => /status|state|outcome|result|decision/i.test(h));
  return (
    <div className="my-2 overflow-hidden rounded-xl border border-border/70 bg-card text-foreground shadow-sm">
      {statusCol >= 0 ? <StatusBreakdown values={block.rows.map((r) => r[statusCol] ?? "")} /> : null}
      <Table className="text-xs">
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            {block.header.map((h, i) => (
              <TableHead key={i} className="h-8 whitespace-nowrap px-3 text-[10px] font-semibold uppercase tracking-wide">
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {block.rows.map((row, r) => (
            <TableRow key={r}>
              {row.map((cell, c) => (
                <TableCell key={c} className="px-3 py-2 align-middle">
                  <Cell value={cell} column={block.header[c] ?? ""} onNavigate={onNavigate} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

// ── Block rendering ────────────────────────────────────────────────────────

export function hasRichBlocks(text: string): boolean {
  return parseMarkdownBlocks(text).some((b) => b.type === "table" || b.type === "help_video");
}

export function AssistantMarkdown({
  text,
  onNavigate,
  animate = false,
}: {
  text: string;
  onNavigate: (href: string) => void;
  /** Blur-fade each new word in (used while a reply streams). */
  animate?: boolean;
}) {
  const blocks = parseMarkdownBlocks(text);
  return (
    <div className="space-y-2">
      {blocks.map((b, i) => {
        switch (b.type) {
          case "heading":
            return (
              <p
                key={i}
                className={cn(
                  "font-semibold tracking-tight text-foreground",
                  b.level <= 2 ? "pt-1 text-sm" : "text-[13px]",
                )}
              >
                <FormattedText text={b.text} role="assistant" onNavigate={onNavigate} animate={animate} />
              </p>
            );
          case "table":
            return <MdTable key={i} block={b} onNavigate={onNavigate} />;
          case "help_video":
            return (
              <HelpVideoEmbedCard
                key={i}
                slug={b.slug}
                startSec={b.startSec}
                onNavigate={onNavigate}
              />
            );
          case "list":
            return (
              <ul key={i} className="space-y-1">
                {b.items.map((item, j) => (
                  <li key={j} className="flex gap-2">
                    <span className="mt-[1px] w-4 shrink-0 text-right text-muted-foreground">{b.ordered ? `${j + 1}.` : "•"}</span>
                    <span className="min-w-0 flex-1">
                      <FormattedText text={item} role="assistant" onNavigate={onNavigate} animate={animate} />
                    </span>
                  </li>
                ))}
              </ul>
            );
          case "code":
            return (
              <pre
                key={i}
                className="code-scrollbar overflow-x-auto rounded-lg border border-border/60 bg-background/70 p-2.5 font-mono text-[11px] leading-relaxed"
              >
                {b.text}
              </pre>
            );
          case "hr":
            return <Separator key={i} className="my-1" />;
          default:
            return (
              <p key={i}>
                <FormattedText text={b.text} role="assistant" onNavigate={onNavigate} animate={animate} />
              </p>
            );
        }
      })}
    </div>
  );
}
