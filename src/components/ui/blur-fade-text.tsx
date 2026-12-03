"use client";

import * as React from "react";
import { motion, useReducedMotion, type Variants } from "motion/react";
import { cn } from "@/lib/utils";

/**
 * Blur-fade-in text (21st.dev style): each word fades in from a soft blur, rising a few px.
 * Words are keyed by position, so when `text` grows (streaming) only the NEW words animate;
 * words already on screen stay put.
 */
const variants: Variants = {
  hidden: { opacity: 0, filter: "blur(6px)", y: 3 },
  visible: { opacity: 1, filter: "blur(0px)", y: 0 },
};

export function BlurFadeText({
  text,
  animate = true,
  delay = 0,
  stagger = 0,
  duration = 0.35,
  className,
}: {
  text: string;
  /** Turn the effect off to render plain text (history, reduced-motion, etc.). */
  animate?: boolean;
  /** Seconds before the first word. */
  delay?: number;
  /** Seconds between the first few words, for a cascade on text that arrives all at once. */
  stagger?: number;
  duration?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  if (!animate || reduce) return <>{text}</>;
  // Keep whitespace as plain text between the animated words.
  const parts = text.split(/(\s+)/);
  let wordIndex = 0;
  return (
    <>
      {parts.map((part, i) => {
        if (!part || /^\s+$/.test(part)) return part;
        const n = wordIndex++;
        return (
          <motion.span
            key={i}
            className={cn("inline-block", className)}
            variants={variants}
            initial="hidden"
            animate="visible"
            transition={{ duration, delay: delay + Math.min(n, 12) * stagger, ease: [0.23, 1, 0.32, 1] }}
          >
            {part}
          </motion.span>
        );
      })}
    </>
  );
}
