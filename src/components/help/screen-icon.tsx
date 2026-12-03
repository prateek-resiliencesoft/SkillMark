"use client";

import { Bot, Gauge, Layers, MessageSquare, Users } from "lucide-react";
import type { HelpScreenIconKey } from "@/content/help-videos";

export function HelpScreenIcon({
  icon,
  className = "h-4 w-4",
}: {
  icon: HelpScreenIconKey;
  className?: string;
}) {
  switch (icon) {
    case "dashboard":
      return <Gauge className={className} />;
    case "interviews":
      return <MessageSquare className={className} />;
    case "batches":
      return <Layers className={className} />;
    case "sessions":
      return <Users className={className} />;
    case "settings-ai":
      return <Bot className={className} />;
  }
}
