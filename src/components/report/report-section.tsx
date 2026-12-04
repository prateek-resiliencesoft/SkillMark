import { cn } from "@/lib/utils";
import type { HTMLAttributes, ReactNode } from "react";

/**
 * A ruled section of the session report. The report reads as one document: sections are separated by a
 * rule, not boxed in cards. `id` is the jump target for the "On this page" list.
 */
export function ReportSection({
  id,
  title,
  meta,
  actions,
  children,
  className,
}: {
  id: string;
  title: string;
  /** Count or short qualifier next to the title. */
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={`report-${id}`} aria-labelledby={`report-${id}-title`} className={cn("scroll-mt-4 border-t pt-5", className)}>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={`report-${id}-title`} className="text-base font-semibold">
          {title}
        </h2>
        {meta != null && <span className="text-sm text-muted-foreground">{meta}</span>}
        {actions && <div className="ml-auto">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/*
 * Drop-in stand-ins for Card, CardHeader, CardTitle and CardContent so the long session report keeps its
 * markup but renders as ruled sections. Pass `id` on the card to make it a jump target.
 */
export function RCard({ id, className, ...props }: HTMLAttributes<HTMLElement>) {
  return <section id={id ? `report-${id}` : undefined} className={cn("scroll-mt-4 border-t pt-5", className)} {...props} />;
}

export function RCardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("mb-3 space-y-1", className)} {...props} />;
}

export function RCardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-semibold", className)} {...props} />;
}

export function RCardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={className} {...props} />;
}
