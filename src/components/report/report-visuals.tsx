"use client";

import type { Recommendation } from "@/lib/report-data";
import { scoreColor } from "@/lib/report-data";
import { cn } from "@/lib/utils";
import {
  animate,
  motion,
  useInView,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "framer-motion";
import { CheckCircle2, ChevronDown, CircleHelp, XCircle } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** Wrapper kept for call sites; the report shows at once (no entrance animation). */
export function Reveal({ children, className }: { children: ReactNode; delay?: number; className?: string }) {
  return <div className={className}>{children}</div>;
}

/** Number that counts up when visible. */
export function CountUp({ value, decimals = 0, className }: { value: number; decimals?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const reduce = useReducedMotion();
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => v.toFixed(decimals));
  useEffect(() => {
    if (!inView) return;
    if (reduce) {
      mv.set(value);
      return;
    }
    const c = animate(mv, value, { duration: 1.1, ease: "easeOut" });
    return () => c.stop();
  }, [inView, reduce, value, mv]);
  return <motion.span ref={ref} className={className}>{text}</motion.span>;
}

/** Overall score as a figure: the number, the scale and a thin bar. `size` is kept for old callers. */
export function ScoreGauge({ score }: { score: number; size?: number }) {
  const color = scoreColor(score);
  const pct = Math.max(0, Math.min(1, score / 10)) * 100;
  return (
    <div className="w-36" role="img" aria-label={`Overall score ${score.toFixed(1)} out of 10`}>
      <p className="flex items-baseline gap-1.5">
        <span className="text-5xl font-semibold leading-none tabular-nums" style={{ color }}>
          {score.toFixed(1)}
        </span>
        <span className="text-sm text-muted-foreground">/ 10</span>
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
      </div>
    </div>
  );
}

/** Horizontal bar, colour-coded by score. */
export function ScoreBar({ label, score, hint }: { label: string; score: number; hint?: string }) {
  const color = scoreColor(score);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="font-semibold tabular-nums" style={{ color }}>
          {score}/10
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full" style={{ width: `${score * 10}%`, backgroundColor: color }} />
      </div>
      {hint && <ExpandableText text={hint} className="text-xs text-muted-foreground" lines={2} />}
    </div>
  );
}

const REC: Record<Recommendation, { label: string; cls: string; Icon: typeof CheckCircle2 }> = {
  hire: { label: "Recommended: Hire", cls: "bg-green-100 text-green-800 border-green-300 dark:bg-green-950/40 dark:text-green-300 dark:border-green-800", Icon: CheckCircle2 },
  maybe: { label: "Maybe — review further", cls: "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800", Icon: CircleHelp },
  no: { label: "Not recommended", cls: "bg-red-100 text-red-800 border-red-300 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800", Icon: XCircle },
};

export function RecommendationBadge({ value }: { value: Recommendation }) {
  const { label, cls, Icon } = REC[value];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-semibold", cls)}>
      <Icon className="h-4 w-4" />
      {label}
    </span>
  );
}

export function StatTile({
  icon,
  label,
  value,
  tone = "default",
}: {
  icon?: ReactNode;
  label: string;
  value: ReactNode;
  tone?: "default" | "warn" | "danger";
}) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground [&_svg]:size-3.5">
        {icon}
        {label}
      </p>
      <p
        className={cn(
          "mt-0.5 text-lg font-semibold leading-tight tabular-nums",
          tone === "warn" && "text-amber-700 dark:text-amber-300",
          tone === "danger" && "text-red-700 dark:text-red-300",
        )}
      >
        {value}
      </p>
    </div>
  );
}

/** Clamp long text with a "Read more" toggle. */
export function ExpandableText({
  text,
  lines = 3,
  className,
}: {
  text: string;
  lines?: number;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const long = text.length > lines * 110;
  return (
    <div className={className}>
      <p
        className="whitespace-pre-line leading-relaxed"
        style={
          !open && long
            ? { display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden" }
            : undefined
        }
      >
        {text}
      </p>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="mt-1 inline-flex items-center gap-0.5 text-xs font-medium text-primary hover:underline"
        >
          {open ? "Show less" : "Read more"}
          <ChevronDown className={cn("h-3 w-3 transition-transform", open && "rotate-180")} />
        </button>
      )}
    </div>
  );
}

export function ScoreChip({ score }: { score: number }) {
  const color = scoreColor(score);
  return (
    <span
      className="inline-flex min-w-[3.25rem] justify-center rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums"
      style={{ color, backgroundColor: `${color}1a`, border: `1px solid ${color}55` }}
    >
      {score}/10
    </span>
  );
}
