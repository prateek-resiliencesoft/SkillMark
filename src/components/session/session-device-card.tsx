"use client";

import { Badge } from "@/components/ui/badge";
import { parseDeviceSummary, type DeviceInfo } from "@/lib/device-info";
import { cn } from "@/lib/utils";
import { AlertTriangle, Monitor, Smartphone, Tablet } from "lucide-react";

const DEVICE_LABELS = {
  mobile: "Mobile",
  tablet: "Tablet",
  desktop: "Desktop",
} as const;

export function SessionDeviceCard({
  device,
  compact = false,
  className,
}: {
  device: DeviceInfo | null | undefined;
  compact?: boolean;
  className?: string;
}) {
  const summary = parseDeviceSummary(device);
  if (!summary) return null;

  const Icon =
    summary.deviceType === "mobile"
      ? Smartphone
      : summary.deviceType === "tablet"
        ? Tablet
        : Monitor;

  const detailItems: { label: string; value: string }[] = [];
  if (summary.osLabel) detailItems.push({ label: "OS", value: summary.osLabel });
  if (summary.browserLabel) detailItems.push({ label: "Browser", value: summary.browserLabel });
  if (summary.viewportLabel) detailItems.push({ label: "Viewport", value: summary.viewportLabel });
  else if (summary.screenLabel) detailItems.push({ label: "Screen", value: summary.screenLabel });
  if (summary.screenLabel && summary.viewportLabel && summary.screenLabel !== summary.viewportLabel) {
    detailItems.push({ label: "Screen", value: summary.screenLabel });
  }
  if (summary.timezone) detailItems.push({ label: "Timezone", value: summary.timezone });

  return (
    <div
      className={cn(
        "rounded-lg border bg-muted/30 text-xs",
        compact ? "p-2.5" : "px-4 py-3",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span>Candidate device</span>
        </span>
        <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-medium">
          {DEVICE_LABELS[summary.deviceType]}
        </Badge>
        {summary.isInAppBrowser && (
          <Badge
            variant="outline"
            className="h-5 gap-1 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
          >
            <AlertTriangle className="h-3 w-3" />
            In-app browser
          </Badge>
        )}
        {summary.proctoringMode === "MOBILE_BROWSER_PROCTOR" ? (
          <Badge
            variant="outline"
            className="h-5 gap-1 border-blue-500/40 bg-blue-500/10 px-1.5 text-[10px] font-medium text-blue-700 dark:text-blue-300"
          >
            Mobile Browser Mode (Tab/Focus Proctoring Active)
          </Badge>
        ) : summary.screenShareUnsupported ? (
          <Badge
            variant="outline"
            className="h-5 gap-1 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
          >
            <AlertTriangle className="h-3 w-3" />
            Screen share unsupported
          </Badge>
        ) : null}
      </div>

      {detailItems.length > 0 && (
        <div
          className={cn(
            "mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground",
            compact ? "text-[11px]" : "text-xs",
          )}
        >
          {detailItems.map((item) => (
            <span key={item.label}>
              <span className="text-muted-foreground/80">{item.label}:</span>{" "}
              <span className="font-medium text-foreground/90">{item.value}</span>
            </span>
          ))}
        </div>
      )}

      {summary.rawUserAgent && (
        <details className="mt-1.5">
          <summary className="cursor-pointer select-none text-[11px] text-muted-foreground hover:text-foreground">
            User-Agent details
          </summary>
          <p className="mt-1 break-all rounded bg-muted/60 px-2 py-1 font-mono text-[10px] text-muted-foreground">
            {summary.rawUserAgent}
          </p>
        </details>
      )}
    </div>
  );
}
