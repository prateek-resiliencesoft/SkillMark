import { Suspense } from "react";
import { HelpCenterView } from "@/components/help/help-center-view";

export const metadata = {
  title: "Help Videos | ResilienceSoft Interview AI",
  description:
    "Interactive 1080p screen walkthrough videos organized by workspace screen with chapters, captions, and transcripts.",
};

export default function HelpCenterPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
          Loading Help Videos...
        </div>
      }
    >
      <HelpCenterView />
    </Suspense>
  );
}
