"use client";

import { AiRoundEditor } from "@/components/rounds/ai-round-editor";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

/** AI next round in a side sheet (candidate sheet, session details, add-round dialog). */
export function AiRoundSheet({
  open,
  onOpenChange,
  candidateId,
  candidateName,
  roundId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidateId: string;
  candidateName?: string | null;
  roundId?: string | null;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-3xl">
        <AiRoundEditor
          className="min-h-0 flex-1"
          candidateId={candidateId}
          candidateName={candidateName}
          roundId={roundId}
          onClose={() => onOpenChange(false)}
          header={({ roundNumber }) => (
            <SheetHeader className="border-b px-6 py-4 pr-12">
              <SheetTitle>
                AI round{roundNumber ? ` ${roundNumber}` : ""}
                {candidateName ? ` · ${candidateName}` : ""}
              </SheetTitle>
              <SheetDescription>
                The candidate takes this with the AI interviewer, using a link that expires. The AI sees every earlier round.
              </SheetDescription>
            </SheetHeader>
          )}
        />
      </SheetContent>
    </Sheet>
  );
}
