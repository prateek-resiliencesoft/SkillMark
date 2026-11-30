"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Lock, RotateCcw, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { trpc } from "@/lib/trpc/client";
import { useOrg } from "@/components/org-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { PERMISSION_GROUPS, PRESET_INFO, type Permission, type PresetKey } from "@/lib/org-permissions";

type AssignablePreset = "ADMIN" | "MEMBER" | "VIEWER" | "BATCH_OPERATOR";
const PRESET_ORDER: AssignablePreset[] = ["ADMIN", "MEMBER", "BATCH_OPERATOR", "VIEWER"];

function PermissionToggles({
  value,
  onChange,
  disabled,
  highlight,
}: {
  value: Set<Permission>;
  onChange: (next: Set<Permission>) => void;
  disabled?: boolean;
  /** Permissions that differ from the base preset (shown with a "custom" badge). */
  highlight?: Set<Permission>;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {PERMISSION_GROUPS.map((group) => (
        <div key={group.id} className="rounded-lg border p-4">
          <div className="mb-3 text-sm font-semibold">{group.label}</div>
          <div className="space-y-3">
            {group.permissions.map((p) => {
              const checked = value.has(p.key);
              const id = `perm-${group.id}-${p.key}`;
              return (
                <div key={p.key} className="flex items-start justify-between gap-3">
                  <label htmlFor={id} className="min-w-0 cursor-pointer">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      {p.label}
                      {highlight?.has(p.key) ? (
                        <Badge variant="outline" className="h-5 px-1.5 text-[10px]">custom</Badge>
                      ) : null}
                    </div>
                    <div className="text-xs text-muted-foreground">{p.description}</div>
                  </label>
                  <Switch
                    id={id}
                    checked={checked}
                    disabled={disabled}
                    onCheckedChange={(on) => {
                      const next = new Set(value);
                      if (on) next.add(p.key);
                      else next.delete(p.key);
                      onChange(next);
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function AccessSettingsPage() {
  const { currentOrg } = useOrg();
  const orgId = currentOrg?.id ?? "";
  const { toast } = useToast();
  const utils = trpc.useUtils();

  const mine = trpc.access.myPermissions.useQuery({ organizationId: orgId }, { enabled: !!orgId });
  const isOwner = mine.data?.isOwner ?? false;
  const config = trpc.access.getConfig.useQuery({ organizationId: orgId }, { enabled: !!orgId && isOwner });

  const presetMap = useMemo(() => {
    const m = new Map<AssignablePreset, Set<Permission>>();
    for (const p of config.data?.presets ?? []) m.set(p.key as AssignablePreset, new Set(p.permissions as Permission[]));
    return m;
  }, [config.data]);

  const refresh = async () => {
    await Promise.all([
      utils.access.getConfig.invalidate({ organizationId: orgId }),
      utils.access.myPermissions.invalidate({ organizationId: orgId }),
      utils.orgMember.list.invalidate({ organizationId: orgId }),
    ]);
  };
  const onError = (e: { message: string }) => toast({ title: "Couldn't save access", description: e.message, variant: "destructive" });

  const updatePreset = trpc.access.updatePreset.useMutation({
    onSuccess: async () => {
      await refresh();
      toast({ title: "Access level saved" });
    },
    onError,
  });
  const updateMember = trpc.access.updateMember.useMutation({
    onSuccess: async () => {
      await refresh();
      toast({ title: "Member access saved" });
    },
    onError,
  });

  // Access level editor
  const [presetTab, setPresetTab] = useState<AssignablePreset>("BATCH_OPERATOR");
  const [presetDraft, setPresetDraft] = useState<Set<Permission>>(new Set());
  useEffect(() => {
    setPresetDraft(new Set(presetMap.get(presetTab) ?? []));
  }, [presetMap, presetTab]);
  const presetDirty = useMemo(() => {
    const cur = presetMap.get(presetTab) ?? new Set<Permission>();
    return cur.size !== presetDraft.size || [...presetDraft].some((p) => !cur.has(p));
  }, [presetMap, presetTab, presetDraft]);

  // Per-member customise dialog
  type MemberRow = NonNullable<typeof config.data>["members"][number];
  const [editing, setEditing] = useState<MemberRow | null>(null);
  const [memberPreset, setMemberPreset] = useState<AssignablePreset>("MEMBER");
  const [memberDraft, setMemberDraft] = useState<Set<Permission>>(new Set());
  const openMember = (m: MemberRow) => {
    const preset = (m.preset ?? m.role) as AssignablePreset;
    setEditing(m);
    setMemberPreset(preset);
    setMemberDraft(new Set(m.effective as Permission[]));
  };
  const memberBase = presetMap.get(memberPreset) ?? new Set<Permission>();
  const memberDiff = new Set<Permission>(
    [...memberDraft].filter((p) => !memberBase.has(p)).concat([...memberBase].filter((p) => !memberDraft.has(p))),
  );
  const saveMember = (userId: string, preset: AssignablePreset, desired: Set<Permission> | null) => {
    const base = presetMap.get(preset) ?? new Set<Permission>();
    const grant = desired ? [...desired].filter((p) => !base.has(p)) : [];
    const revoke = desired ? [...base].filter((p) => !desired.has(p)) : [];
    updateMember.mutate({ organizationId: orgId, userId, preset, overrides: { grant, revoke } });
  };

  if (!orgId || mine.isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading access…
      </div>
    );
  }

  const header = (
    <div className="mb-6">
      <h2 className="flex items-center gap-2 text-xl font-semibold">
        <ShieldCheck className="h-5 w-5 text-primary" /> Access control
      </h2>
      <p className="text-sm text-muted-foreground">
        Decide what each person in {currentOrg?.name ?? "this organization"} can see and manage. Only the owner can change access.
      </p>
    </div>
  );

  if (!isOwner) {
    const have = new Set((mine.data?.permissions ?? []) as Permission[]);
    return (
      <div>
        {header}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Lock className="h-4 w-4" /> Your access
            </CardTitle>
            <CardDescription>
              {mine.data?.preset && mine.data.preset !== mine.data.role
                ? PRESET_INFO[mine.data.preset as PresetKey].label
                : mine.data?.role ?? "—"}
              . Ask the organization owner if you need more.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PermissionToggles value={have} onChange={() => {}} disabled />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (config.isLoading || !config.data) {
    return (
      <div>
        {header}
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading members…
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}
      {!config.data.migrationApplied ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          Database migration 56 (org permissions) is not applied yet. Everyone keeps their current role-based access until it is.
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Members</CardTitle>
          <CardDescription>
            Pick an access level for each person. Use “Customize” to switch individual permissions on or off for one person.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Member</TableHead>
                <TableHead className="w-[260px]">Access level</TableHead>
                <TableHead>Can do</TableHead>
                <TableHead className="w-[120px] text-right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {config.data.members.map((m) => {
                const preset = (m.preset ?? m.role) as AssignablePreset;
                const custom = (m.overrides.grant?.length ?? 0) + (m.overrides.revoke?.length ?? 0);
                return (
                  <TableRow key={m.userId}>
                    <TableCell>
                      <div className="font-medium">
                        {m.name || m.email || m.userId}
                        {m.isYou ? <span className="ml-1 text-xs text-muted-foreground">(you)</span> : null}
                      </div>
                      {m.name && m.email ? <div className="text-xs text-muted-foreground">{m.email}</div> : null}
                    </TableCell>
                    <TableCell>
                      {m.isOwner ? (
                        <Badge>Owner · full access</Badge>
                      ) : (
                        <Select
                          value={preset}
                          disabled={updateMember.isPending}
                          onValueChange={(v) => saveMember(m.userId, v as AssignablePreset, null)}
                        >
                          <SelectTrigger className="h-9">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {PRESET_ORDER.map((k) => (
                              <SelectItem key={k} value={k}>
                                {PRESET_INFO[k].label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {m.isOwner ? "Everything" : `${m.effective.length} of ${PERMISSION_GROUPS.reduce((n, g) => n + g.permissions.length, 0)} permissions`}
                      {custom ? (
                        <Badge variant="outline" className="ml-2">
                          {custom} custom
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right">
                      {m.isOwner ? null : (
                        <Button variant="outline" size="sm" onClick={() => openMember(m)}>
                          <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" /> Customize
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Access levels</CardTitle>
          <CardDescription>
            What each level allows in this organization. Changes apply to everyone on that level (people with custom permissions keep their changes on top).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs value={presetTab} onValueChange={(v) => setPresetTab(v as AssignablePreset)}>
            <TabsList>
              {PRESET_ORDER.map((k) => (
                <TabsTrigger key={k} value={k}>
                  {PRESET_INFO[k].label}
                </TabsTrigger>
              ))}
            </TabsList>
            {PRESET_ORDER.map((k) => {
              const info = config.data!.presets.find((p) => p.key === k);
              return (
                <TabsContent key={k} value={k} className="mt-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-muted-foreground">
                      {PRESET_INFO[k].description}
                      {info?.customised ? <Badge variant="outline" className="ml-2">customised</Badge> : null}
                    </p>
                    <div className="flex gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!info?.customised || updatePreset.isPending}
                        onClick={() => updatePreset.mutate({ organizationId: orgId, preset: k, permissions: null })}
                      >
                        <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Reset to default
                      </Button>
                      <Button
                        size="sm"
                        disabled={!presetDirty || updatePreset.isPending}
                        onClick={() => updatePreset.mutate({ organizationId: orgId, preset: k, permissions: [...presetDraft] })}
                      >
                        {updatePreset.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                        Save {PRESET_INFO[k].label}
                      </Button>
                    </div>
                  </div>
                  <PermissionToggles value={presetDraft} onChange={setPresetDraft} />
                </TabsContent>
              );
            })}
          </Tabs>
        </CardContent>
      </Card>

      <Dialog open={!!editing} onOpenChange={(o) => (!o ? setEditing(null) : null)}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Customize access · {editing?.name || editing?.email}</DialogTitle>
            <DialogDescription>
              Start from an access level, then switch individual permissions on or off for this person only.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium">Access level</span>
            <Select
              value={memberPreset}
              onValueChange={(v) => {
                const k = v as AssignablePreset;
                setMemberPreset(k);
                setMemberDraft(new Set(presetMap.get(k) ?? []));
              }}
            >
              <SelectTrigger className="h-9 w-[260px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRESET_ORDER.map((k) => (
                  <SelectItem key={k} value={k}>
                    {PRESET_INFO[k].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <PermissionToggles value={memberDraft} onChange={setMemberDraft} highlight={memberDiff} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button
              disabled={updateMember.isPending || !editing}
              onClick={() => {
                if (!editing) return;
                saveMember(editing.userId, memberPreset, memberDraft);
                setEditing(null);
              }}
            >
              {updateMember.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              Save access
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
