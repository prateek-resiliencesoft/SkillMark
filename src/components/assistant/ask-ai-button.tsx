"use client";

import { useAssistantSafe } from "./assistant-provider";
import { Button } from "@/components/ui/button";
import type { AssistantPageContext } from "@/lib/assistant/types";
import { cn } from "@/lib/utils";
import { Sparkles } from "lucide-react";

export function AskAiButton({
  prompt,
  label = "Ask AI",
  extraContext,
  sendImmediately = true,
  size = "sm",
  variant = "outline",
  className,
}: {
  prompt: string;
  label?: string;
  extraContext?: Partial<AssistantPageContext>;
  sendImmediately?: boolean;
  size?: "sm" | "default" | "icon";
  variant?: "outline" | "ghost" | "secondary" | "default";
  className?: string;
}) {
  const assistant = useAssistantSafe();
  if (!assistant) return null;

  return (
    <Button
      type="button"
      size={size}
      variant={variant}
      onClick={() => assistant.openWithPrompt(prompt, { sendImmediately, extraContext })}
      className={cn("gap-1.5 text-xs", className)}
    >
      <Sparkles className="h-3.5 w-3.5 text-primary" />
      {size !== "icon" ? <span>{label}</span> : null}
    </Button>
  );
}
