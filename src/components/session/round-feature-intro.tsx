"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Code2, MessageCircle, PenLine, Users, Video } from "lucide-react";

export type RoundIntroFeature = "video" | "panel" | "coding" | "whiteboard";

const FEATURE_COPY: Record<RoundIntroFeature, { label: string; description: string; icon: typeof Video }> = {
  video: {
    label: "Live video interview",
    description: "Talk with the hiring team in real time. Your camera and microphone will be checked before you join.",
    icon: Video,
  },
  panel: {
    label: "Panel conversation",
    description: "The interviewers can ask questions, take notes, and discuss your answers with you.",
    icon: Users,
  },
  coding: {
    label: "Coding workspace",
    description: "If your interviewer opens a coding task, write and submit your solution in the shared code editor.",
    icon: Code2,
  },
  whiteboard: {
    label: "Whiteboard",
    description: "If your interviewer opens a drawing task, explain your ideas with diagrams on the shared whiteboard.",
    icon: PenLine,
  },
};

export function RoundFeatureIntro({
  roundNumber,
  features,
  onContinue,
}: {
  roundNumber: number;
  features: RoundIntroFeature[];
  onContinue: () => void;
}) {
  const visible = Array.from(new Set(features)).filter((feature) => feature in FEATURE_COPY);
  const title = `Round ${roundNumber} interview overview`;

  return (
    <Card className="w-full max-w-lg overflow-hidden border-primary/20 shadow-sm">
      <div className="h-1.5 bg-gradient-to-r from-[#F23064] via-[#D9328E] to-[#6732D9]" />
      <CardContent className="space-y-5 p-5 sm:p-6">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            This is a live conversation with the hiring team. Here&apos;s what you may use in this round.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {visible.map((feature) => {
            const copy = FEATURE_COPY[feature];
            const Icon = copy.icon;
            return (
              <div key={feature} className="rounded-lg border bg-card p-3">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Icon className="h-4 w-4 text-primary" />
                  {copy.label}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{copy.description}</p>
              </div>
            );
          })}
        </div>
        <div className="flex items-start gap-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
          <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <span>Your interviewer will explain any task before it opens. You do not need to prepare the tools in advance.</span>
        </div>
        <Button className="w-full" onClick={onContinue}>Continue to device check</Button>
      </CardContent>
    </Card>
  );
}
