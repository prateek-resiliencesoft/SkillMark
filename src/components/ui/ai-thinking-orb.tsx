"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type OrbVisualState = "idle" | "thinking" | "done" | "error";

const TAU = Math.PI * 2;
const RINGS = 14;

function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DOTS = (() => {
  const rand = mulberry32(7);
  const out: { x: number; y: number; z: number; seed: number }[] = [];
  for (let k = 0; k < RINGS; k++) {
    const y = 1 - ((k + 0.5) / RINGS) * 2;
    const r = Math.sqrt(1 - y * y);
    const m = Math.max(4, Math.round(24 * r));
    for (let j = 0; j < m; j++) {
      const a = (j / m) * TAU + k * 0.35;
      out.push({ x: Math.cos(a) * r, y, z: Math.sin(a) * r, seed: rand() * TAU });
    }
  }
  return out;
})();

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * 3D dotted particle sphere adapted from MorphOrb.
 * Reacts smoothly to `state`: subtle idle orbit, multi-program thinking pulse,
 * and emerald sweep completion flash.
 */
export function DottedThinkingOrb({
  state = "idle",
  size = 40,
  stageIndex = 0,
  className,
}: {
  state?: OrbVisualState;
  size?: number;
  stageIndex?: number;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const stageRef = useRef(stageIndex);
  stateRef.current = state;
  stageRef.current = stageIndex;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const tiltCos = Math.cos(0.35);
    const tiltSin = Math.sin(0.35);
    const center = size / 2;
    const radius = size * 0.34;
    const N = DOTS.length;
    const lit = new Float32Array(N);

    let rot = 0;
    let time = 0;
    let sweep = 0;
    let last = performance.now();
    let raf = 0;

    const frame = (now: number) => {
      const dt = mq.matches ? 0 : Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const curState = stateRef.current;
      const thinking = curState === "thinking";
      const done = curState === "done";
      const isDark = document.documentElement.classList.contains("dark");

      time += dt;
      rot += dt * (thinking ? 1.15 : 0.32);
      const targetSweep = done ? 1 : 0;
      sweep += (targetSweep - sweep) * Math.min(1, dt * 5);

      ctx.clearRect(0, 0, size, size);

      const cyw = Math.cos(rot);
      const syw = Math.sin(rot);
      const prog = stageRef.current % 4;
      const head = (time * 240) % N;
      const lat = Math.sin(time * 2.4);
      const decay = Math.exp(-dt / 0.42);

      const baseRgb: [number, number, number] = isDark ? [232, 234, 246] : [65, 62, 130];
      const doneRgb: [number, number, number] = curState === "error" ? [239, 68, 68] : [52, 211, 153];

      const points: Array<{ x: number; y: number; r: number; d: number; alpha: number; g: number }> = [];

      for (let i = 0; i < N; i++) {
        const d = DOTS[i];
        let pulse = 0;
        if (thinking) {
          if (prog === 0 || prog === 3) {
            let dd = Math.abs(i - head);
            if (dd > N - dd) dd = N - dd;
            const v = Math.max(0, 1 - dd / 18);
            pulse = v * v;
          } else if (prog === 1) {
            const v = Math.max(0, 1 - Math.abs(d.y - lat) * 3.5);
            pulse = v * v;
          } else {
            const v = Math.max(0, Math.sin(d.seed + time * 4));
            pulse = v * v;
          }
        }
        lit[i] = Math.max(lit[i] * decay, pulse);

        const x1 = d.x * cyw + d.z * syw;
        const z1 = -d.x * syw + d.z * cyw;
        const y2 = d.y * tiltCos - z1 * tiltSin;
        const z2 = d.y * tiltSin + z1 * tiltCos;
        const proj = 2.8 / (2.8 - z2);
        const depth = (z2 + 1) / 2;

        const g = clamp01(sweep * 1.15 - (1 - d.y) * 0.25);
        const shimmer = 0.08 * Math.sin(d.seed + time * 1.8);
        const alpha = clamp01(
          (thinking ? 0.25 : 0.18) + 0.45 * depth * depth + 0.65 * lit[i] + shimmer + g * 0.35,
        );
        const minDot = size < 26 ? 0.42 : 0.65;
        const dotR = Math.max(minDot, (size / 42) * (0.65 + 0.55 * depth) * proj + lit[i] * (size < 26 ? 0.25 : 0.45));

        points.push({
          x: center + x1 * radius * proj,
          y: center - y2 * radius * proj,
          r: dotR,
          d: depth,
          alpha,
          g: Math.max(g, curState === "error" ? 0.9 : 0),
        });
      }

      points.sort((a, b) => a.d - b.d);
      for (const p of points) {
        const cr = Math.round(lerp(baseRgb[0], doneRgb[0], p.g));
        const cg = Math.round(lerp(baseRgb[1], doneRgb[1], p.g));
        const cb = Math.round(lerp(baseRgb[2], doneRgb[2], p.g));
        ctx.fillStyle = `rgba(${cr},${cg},${cb},${p.alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, TAU);
        ctx.fill();
      }

      raf = requestAnimationFrame(frame);
    };

    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  return (
    <div
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center rounded-full",
        state === "thinking" && (size < 26 ? "ring-1 ring-primary/25" : "ring-2 ring-primary/25"),
        state === "done" && (size < 26 ? "ring-1 ring-emerald-500/35" : "ring-2 ring-emerald-500/35"),
        className,
      )}
      style={{ width: size, height: size }}
    >
      <canvas ref={canvasRef} style={{ width: size, height: size }} aria-hidden="true" />
    </div>
  );
}

/** Sliding text stage label styled after MorphOrb `.mo-lab` status transitions. */
export function OrbStatusLabel({ label, state }: { label: string; state: OrbVisualState }) {
  const [shown, setShown] = useState<{ cur: string; prev: string | null; tick: number }>({
    cur: label,
    prev: null,
    tick: 0,
  });

  useEffect(() => {
    setShown((prev) => (prev.cur === label ? prev : { cur: label, prev: prev.cur, tick: prev.tick + 1 }));
  }, [label]);

  return (
    <div className="relative h-5 min-w-[120px] overflow-hidden text-xs font-medium">
      {shown.prev && shown.tick > 0 ? (
        <span
          key={`prev-${shown.tick}`}
          className="ai-lab-out pointer-events-none absolute inset-0 flex items-center truncate text-muted-foreground"
        >
          {shown.prev}
        </span>
      ) : null}
      <span
        key={`cur-${shown.tick}`}
        className={cn(
          "ai-lab-in absolute inset-0 flex items-center gap-1 truncate",
          state === "done"
            ? "text-emerald-600 dark:text-emerald-400"
            : state === "error"
              ? "text-destructive"
              : "text-foreground",
        )}
      >
        <span className="truncate">{shown.cur}</span>
        {state === "thinking" ? (
          <span className="ai-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        ) : null}
      </span>
    </div>
  );
}
