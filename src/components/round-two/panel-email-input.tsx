"use client";

import { Input } from "@/components/ui/input";
import { normalizeWhatsappPhone } from "@/lib/messaging/templates";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import * as Popover from "@radix-ui/react-popover";
import { useId, useRef, useState } from "react";

/**
 * Panelist email field that suggests people already in the organization.
 * Picking a suggestion adds them at once; any other email can still be typed.
 */
export function PanelEmailInput({
  organizationId,
  value,
  onChange,
  onPick,
  onSubmit,
  exclude,
  placeholder,
  className,
}: {
  organizationId: string | undefined;
  value: string;
  onChange: (value: string) => void;
  /** A member was picked from the list. */
  onPick: (email: string) => void;
  /** Enter on a typed address. */
  onSubmit: () => void;
  /** Lower-case emails already on the panel. */
  exclude: string[];
  placeholder?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const members = trpc.orgMember.list.useQuery(
    { organizationId: organizationId ?? "" },
    { enabled: !!organizationId, staleTime: 30_000 },
  );

  const query = value.trim().toLowerCase();
  const matches = (members.data ?? []).flatMap((m) => {
    const email = m.profile?.email?.toLowerCase();
    if (!email || exclude.includes(email)) return [];
    const name = m.profile?.name?.trim() || "";
    if (query && !email.includes(query) && !name.toLowerCase().includes(query)) return [];
    return [{ email, name, role: m.role.toLowerCase(), phone: normalizeWhatsappPhone(m.profile?.phone) }];
  });
  const shown = open && matches.length > 0;

  const pick = (email: string) => {
    setActive(-1);
    onPick(email);
  };

  return (
    <Popover.Root open={shown} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <div className="min-w-0 flex-1">
          <Input
            ref={inputRef}
            value={value}
            placeholder={placeholder}
            className={className}
            role="combobox"
            aria-label="Panelist name or email"
            aria-expanded={shown}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
            autoComplete="off"
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onChange={(e) => {
              onChange(e.target.value);
              setActive(-1);
              setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (!shown) return setOpen(true);
                const step = e.key === "ArrowDown" ? 1 : -1;
                setActive((i) => (i < 0 && step < 0 ? matches.length - 1 : (i + step + matches.length) % matches.length));
              } else if (e.key === "Enter") {
                e.preventDefault();
                // A highlighted row wins; a half-typed name picks the first match.
                const choice = shown ? matches[active] ?? (query && !query.includes("@") ? matches[0] : undefined) : undefined;
                if (choice) pick(choice.email);
                else onSubmit();
              }
            }}
          />
        </div>
      </Popover.Anchor>
      {/* No portal: stays inside the sheet / dialog, so focus and scrolling keep working. */}
      <Popover.Content
        id={listId}
        role="listbox"
        align="start"
        sideOffset={4}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (e.target === inputRef.current) e.preventDefault();
        }}
        className="z-50 max-h-56 w-[var(--radix-popover-trigger-width)] min-w-64 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <div className="px-2 py-1 text-xs text-muted-foreground" role="presentation">
          In your organization
        </div>
        {matches.map((m, i) => (
          <div
            key={m.email}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setActive(i)}
            onClick={() => pick(m.email)}
            className={cn("cursor-pointer rounded-sm px-2 py-1.5", i === active && "bg-accent text-accent-foreground")}
          >
            <div className="truncate text-sm font-medium">{m.name || m.email}</div>
            <div className="truncate text-xs text-muted-foreground">
              {m.name ? `${m.email} · ` : ""}
              {m.role}
            </div>
            <div className="truncate text-xs text-muted-foreground">{m.phone ? `WhatsApp ${m.phone}` : "No mobile number yet"}</div>
          </div>
        ))}
      </Popover.Content>
    </Popover.Root>
  );
}
