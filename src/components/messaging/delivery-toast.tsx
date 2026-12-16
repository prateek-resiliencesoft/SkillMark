import type { ChannelDelivery } from "@/lib/messaging/delivery-toast";
import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";

/**
 * Toast content for a send that goes out on more than one channel: one clear row per channel.
 * Red only when nothing was sent; amber border when one channel got through and another did not.
 */
export function deliveryToast(
  d: { email?: ChannelDelivery; whatsapp?: ChannelDelivery },
  opts?: { title?: string },
) {
  const rows = (
    [
      ["WhatsApp", d.whatsapp],
      ["Email", d.email],
    ] as const
  ).flatMap(([label, r]) => (r ? [{ label, ...r }] : []));
  const sent = rows.filter((r) => r.status === "sent");
  const missed = rows.filter((r) => r.status !== "sent");
  const nothingSent = rows.length > 0 && sent.length === 0;
  const partial = sent.length > 0 && missed.length > 0;

  const title =
    opts?.title ??
    (nothingSent
      ? "Link not sent"
      : partial
        ? `Sent on ${sent.map((r) => r.label).join(" and ")} only`
        : "Link sent");

  return {
    title,
    variant: nothingSent ? ("destructive" as const) : ("default" as const),
    className: partial ? "border-amber-500/70" : undefined,
    duration: missed.length ? 10_000 : undefined,
    description: rows.length ? (
      <ul className="mt-1 space-y-1.5">
        {rows.map((r) => {
          const ok = r.status === "sent";
          const Icon = ok ? CheckCircle2 : nothingSent ? XCircle : AlertTriangle;
          return (
            <li key={r.label} className="flex items-start gap-2">
              <Icon
                aria-hidden
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  nothingSent ? "" : ok ? "text-green-600" : "text-amber-500"
                }`}
              />
              <span>
                <span className="font-medium">
                  {r.label} {ok ? "sent" : "not sent"}
                </span>
                {!ok && r.error && <span className="block text-xs opacity-80">{r.error}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    ) : undefined,
  };
}
