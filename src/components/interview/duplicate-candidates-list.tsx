"use client";

import { AlertTriangle } from "lucide-react";

/** Rows the server refused because the candidate already exists (same email/phone in the org). */
export function DuplicateCandidatesList({ duplicates }: { duplicates?: { index: number; message: string }[] | null }) {
  if (!duplicates?.length) return null;
  return (
    <div role="alert" className="mt-4 w-full max-w-lg rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-left text-xs">
      <p className="mb-2 flex items-center gap-1.5 text-sm font-medium text-destructive">
        <AlertTriangle className="h-4 w-4" />
        {duplicates.length} duplicate{duplicates.length === 1 ? "" : "s"} not added
      </p>
      <ul className="max-h-48 space-y-1 overflow-y-auto text-muted-foreground">
        {duplicates.map((d) => (
          <li key={d.index}>
            <span className="font-medium text-foreground">Row {d.index + 1}:</span> {d.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function duplicateToast(duplicates?: { message: string }[] | null) {
  if (!duplicates?.length) return null;
  return {
    title: duplicates.length === 1 ? "Duplicate candidate not added" : `${duplicates.length} duplicate candidates not added`,
    description: duplicates.length === 1 ? duplicates[0].message : `${duplicates[0].message} (+${duplicates.length - 1} more)`,
    variant: "destructive" as const,
  };
}
