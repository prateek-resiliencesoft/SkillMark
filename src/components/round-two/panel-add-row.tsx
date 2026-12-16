"use client";

import { COUNTRY_CODES, nationalDigitRange } from "@/components/interview/candidate-form";
import { PanelEmailInput } from "@/components/round-two/panel-email-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { normalizeWhatsappPhone } from "@/lib/messaging/templates";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import { Plus } from "lucide-react";
import { useId, useState } from "react";

export type PanelPerson = { email: string; role: "interviewer" | "observer"; phone?: string };

type SendResult = { status: string; error?: string };

/** "WhatsApp sent to +91… · not emailed" for the panel result lists. */
export function panelDeliveryLine(i: { phone: string | null; delivery: SendResult; whatsapp: SendResult }): string {
  if (i.whatsapp.error === "not selected") return "not messaged";
  const whatsapp =
    i.whatsapp.status === "sent" ? `WhatsApp sent to ${i.phone}` : `WhatsApp not sent (${i.whatsapp.error ?? i.whatsapp.status})`;
  return `${whatsapp} · ${i.delivery.status === "sent" ? "emailed" : "not emailed"}`;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A typed number with its country code as E.164. "" when empty, null when it can't be right. */
export function joinPhone(code: string, raw: string): string | null {
  const typed = raw.replace(/[\s()-]/g, "");
  if (!typed) return "";
  if (typed.startsWith("+")) return normalizeWhatsappPhone(typed);
  const local = typed.replace(/^0+/, "");
  const range = nationalDigitRange(code);
  if (!/^\d+$/.test(local) || (range && (local.length < range.min || local.length > range.max))) return null;
  return normalizeWhatsappPhone(`${code}${local}`);
}

/** Country code (+91 by default) and mobile number. */
export function PhoneField({
  code,
  number,
  onCodeChange,
  onNumberChange,
  onSubmit,
  id,
  className,
}: {
  id?: string;
  code: string;
  number: string;
  onCodeChange: (code: string) => void;
  onNumberChange: (number: string) => void;
  onSubmit: () => void;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-1 gap-2", className)}>
      <select
        value={code}
        onChange={(e) => onCodeChange(e.target.value)}
        aria-label="Country code"
        className="rounded-md border bg-background px-2 text-sm"
      >
        {COUNTRY_CODES.map((c) => (
          <option key={c.code} value={c.code}>
            {c.label}
          </option>
        ))}
      </select>
      <Input
        id={id}
        type="tel"
        inputMode="tel"
        value={number}
        onChange={(e) => onNumberChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onSubmit();
          }
        }}
        placeholder="Mobile number"
        aria-label="Mobile number"
        autoComplete="off"
        className="h-full min-h-8 min-w-0 flex-1 text-sm"
      />
    </div>
  );
}

/**
 * Add one panel member: pick from the organization or type an email. When we have no number
 * for them, a mobile field appears so the invite can also reach them on WhatsApp.
 */
export function PanelAddRow({
  organizationId,
  exclude,
  onAdd,
  withRole = true,
  compact,
  disabled,
}: {
  organizationId: string | undefined;
  /** Lower-case emails already on the panel. */
  exclude: string[];
  onAdd: (person: PanelPerson) => void;
  withRole?: boolean;
  compact?: boolean;
  disabled?: boolean;
}) {
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<PanelPerson["role"]>("interviewer");
  const [code, setCode] = useState("+91");
  const [number, setNumber] = useState("");
  const phoneId = useId();
  // Same query as the suggestion list (cached).
  const members = trpc.orgMember.list.useQuery(
    { organizationId: organizationId ?? "" },
    { enabled: !!organizationId, staleTime: 30_000 },
  );
  const phoneOnFile = (address: string) =>
    normalizeWhatsappPhone(members.data?.find((m) => m.profile?.email?.toLowerCase() === address)?.profile?.phone);

  const typed = email.trim().toLowerCase();
  const askPhone = EMAIL.test(typed) && !members.isLoading && !phoneOnFile(typed);

  const add = (address: string) => {
    if (disabled) return;
    if (!EMAIL.test(address)) {
      toast({ title: "Enter a valid email", variant: "destructive" });
      return;
    }
    const entered = address === typed && askPhone ? joinPhone(code, number) : "";
    if (entered === null) {
      toast({ title: "Check the mobile number", description: `It doesn't look right for ${code}.`, variant: "destructive" });
      return;
    }
    if (!exclude.includes(address)) onAdd({ email: address, role, phone: entered || phoneOnFile(address) || undefined });
    setEmail("");
    setNumber("");
    setCode("+91");
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <PanelEmailInput
          organizationId={organizationId}
          value={email}
          onChange={setEmail}
          // A member with a number is added at once; without one, ask for it first.
          onPick={(picked) => (phoneOnFile(picked) ? add(picked) : setEmail(picked))}
          onSubmit={() => add(typed)}
          exclude={exclude}
          placeholder="Name or email"
          className={compact ? "h-8 text-sm" : undefined}
        />
        {withRole && (
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as PanelPerson["role"])}
            aria-label="Panel role"
            className="h-10 rounded-md border bg-background px-2 text-sm"
          >
            <option value="interviewer">Interviewer</option>
            <option value="observer">Observer</option>
          </select>
        )}
        <Button
          type="button"
          variant="outline"
          size={compact ? "sm" : "default"}
          className={compact ? "h-8" : undefined}
          disabled={disabled}
          onClick={() => add(typed)}
          aria-label="Add person"
        >
          <Plus className="h-4 w-4" />
        </Button>
      </div>
      {askPhone && (
        <div className="space-y-1">
          <Label htmlFor={phoneId} className="text-xs">
            Mobile number for WhatsApp
          </Label>
          <div className={compact ? "flex h-8" : "flex h-10"}>
            <PhoneField id={phoneId} code={code} number={number} onCodeChange={setCode} onNumberChange={setNumber} onSubmit={() => add(typed)} />
          </div>
          <p className="text-xs text-muted-foreground">Leave empty to invite by email only, then press +.</p>
        </div>
      )}
    </div>
  );
}
