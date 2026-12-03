"use client";

import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { useAppLocale } from "@/components/app-locale-provider";
import { trpc } from "@/lib/trpc/client";
import {
  Hugeicon,
  ArrowDown01Icon,
  Compass01Icon,
  PlusSignIcon,
  Settings01Icon,
  Tick02Icon,
} from "@/components/ui/hugeicon";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useOrg } from "@/components/org-provider";
import { useProject } from "@/components/project-provider";
import { useTourSafe } from "@/components/tour/tour-provider";
import { TourChecklist } from "@/components/tour/tour-checklist";
import { useAssistantSafe } from "@/components/assistant/assistant-provider";
import { useHelpVideosSafe } from "@/components/help/help-videos-provider";
import { getScreenForPathname } from "@/content/help-videos";
import { ThemeSwitcherButton } from "@/components/ui/theme-transition";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Lightbulb, Search, Sparkles } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

function isDynamicSegment(segment: string): boolean {
  return /^c[a-z0-9]{20,}$/i.test(segment) || /^[a-f0-9-]{20,}$/i.test(segment);
}

function InterviewBreadcrumbLabel({ id }: { id: string }) {
  const interview = trpc.interview.getById.useQuery({ id }, { retry: false });
  if (interview.data?.title) {
    return <>{interview.data.title}</>;
  }
  return <>{id.slice(0, 8)}...</>;
}

const SWITCHER_TRIGGER =
  "flex min-w-0 max-w-[110px] items-center gap-1 rounded-md px-1.5 py-1 text-sm transition-colors hover:bg-muted outline-none sm:max-w-[160px] lg:max-w-[220px]";

function OrgSwitcher() {
  const { orgs, currentOrg, setCurrentOrg } = useOrg();
  const router = useRouter();
  const { t } = useAppLocale();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return orgs;
    return orgs.filter((org) => org.name.toLowerCase().includes(q));
  }, [orgs, query]);

  if (!currentOrg) return null;

  const handleSwitch = (orgId: string) => {
    if (orgId !== currentOrg.id) {
      setCurrentOrg(orgId);
      router.refresh();
    }
  };

  const switchLabel = t("header.switchOrganization", { name: currentOrg.name });
  const showSearch = orgs.length > 4;

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={switchLabel}
          title={currentOrg.name}
          className={SWITCHER_TRIGGER}
        >
          <span className="truncate">{currentOrg.name}</span>
          <Hugeicon icon={ArrowDown01Icon} className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
          {t("header.orgList")}
        </div>
        {showSearch ? (
          <div
            className="px-2 pb-1.5"
            onKeyDown={(e) => e.stopPropagation()}
          >
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("header.searchOrganizations")}
              className="h-8"
              autoFocus
            />
          </div>
        ) : null}
        <div className="max-h-64 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="px-2 py-2 text-sm text-muted-foreground">
              {t("header.noMatchingOrganizations")}
            </p>
          ) : (
            filtered.map((org) => (
              <DropdownMenuItem
                key={org.id}
                onClick={() => handleSwitch(org.id)}
                className="items-start gap-2"
              >
                <span className="min-w-0 flex-1 whitespace-normal break-words">
                  {org.name}
                </span>
                {org.id === currentOrg.id ? (
                  <Hugeicon icon={Tick02Icon} className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                ) : null}
              </DropdownMenuItem>
            ))
          )}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/org/settings" className="flex items-center gap-2">
            <Hugeicon icon={Settings01Icon} className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 whitespace-normal break-words">
              {t("header.openOrgSettings", { name: currentOrg.name })}
            </span>
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/org/new?create=1" className="flex items-center gap-2">
            <Hugeicon icon={PlusSignIcon} className="h-4 w-4" aria-hidden />
            {t("header.newOrganization")}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ProjectSwitcher() {
  const { projects, currentProject, setCurrentProject } = useProject();
  const { currentOrg } = useOrg();
  const router = useRouter();
  const { t } = useAppLocale();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { can: canPerm } = useOrgPermissions();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((project) => project.name.toLowerCase().includes(q));
  }, [projects, query]);

  if (!currentProject || !currentOrg) return null;

  const handleSwitch = (projectId: string) => {
    if (projectId !== currentProject.id) {
      setCurrentProject(projectId);
      router.refresh();
    }
  };

  const switchLabel = t("header.switchProject", { name: currentProject.name });
  const showSearch = projects.length > 4;

  return (
    <>
      <span className="mx-1 text-muted-foreground/50 text-sm" aria-hidden>
        /
      </span>
      <DropdownMenu
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={switchLabel}
            title={currentProject.name}
            className={SWITCHER_TRIGGER}
          >
            <span className="truncate">{currentProject.name}</span>
            <Hugeicon icon={ArrowDown01Icon} className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">
          <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
            {t("header.projectList")}
          </div>
          {showSearch ? (
            <div
              className="px-2 pb-1.5"
              onKeyDown={(e) => e.stopPropagation()}
            >
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("header.searchProjects")}
                className="h-8"
                autoFocus
              />
            </div>
          ) : null}
          <div className="max-h-64 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="px-2 py-2 text-sm text-muted-foreground">
                {t("header.noMatchingProjects")}
              </p>
            ) : (
              filtered.map((project) => (
                <DropdownMenuItem
                  key={project.id}
                  onClick={() => handleSwitch(project.id)}
                  className="items-start gap-2"
                >
                  <span className="min-w-0 flex-1 whitespace-normal break-words">
                    {project.name}
                  </span>
                  {project.id === currentProject.id ? (
                    <Hugeicon icon={Tick02Icon} className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  ) : null}
                </DropdownMenuItem>
              ))
            )}
          </div>
          <DropdownMenuSeparator />
          {canPerm("settings.manage", true) && <DropdownMenuItem asChild>
            <Link href="/settings" className="flex items-center gap-2">
              <Hugeicon icon={Settings01Icon} className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 whitespace-normal break-words">
                {t("header.openProjectSettings", { name: currentProject.name })}
              </span>
            </Link>
          </DropdownMenuItem>}
          {canPerm("projects.manage", true) && <DropdownMenuItem asChild>
            <Link href="/projects/new" className="flex items-center gap-2">
              <Hugeicon icon={PlusSignIcon} className="h-4 w-4" aria-hidden />
              {t("header.newProject")}
            </Link>
          </DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

export function Header({ sidebarToggle }: { sidebarToggle?: React.ReactNode }) {
  const pathname = usePathname();
  const { t } = useAppLocale();
  const assistant = useAssistantSafe();
  const SEGMENT_LABELS: Record<string, string> = {
    dashboard: t("header.dashboard"),
    interviews: t("header.interviews"),
    new: t("header.newInterview"),
    edit: t("header.content"),
    results: t("header.results"),
    settings: t("header.settings"),
    sessions: t("header.sessions"),
    workspaces: t("header.workspaces"),
    projects: t("header.projects"),
    members: t("header.members"),
    org: t("header.organizations"),
    organization: t("header.organization"),
    organizations: t("header.organizations"),
    candidates: t("header.sessions"),
    questions: t("header.questions"),
    account: t("header.accountSettings"),
    usage: t("header.usage"),
  };
  const ORG_SEGMENT_LABELS: Record<string, string> = {
    settings: t("header.organizationSettings"),
    members: t("header.members"),
    new: t("header.newOrganization"),
  };

  const segments = pathname.split("/").filter(Boolean);

  // Org-level pages: /organizations, /org/settings, /org/members, /org/new, /usage
  const isOrgLevelPage =
    segments[0] === "organizations" ||
    segments[0] === "org" ||
    segments[0] === "usage";

  const breadcrumbs: { label: React.ReactNode; href: string }[] = [];

  if (isOrgLevelPage) {
    // For org-level pages, always start with "Organizations"
    if (segments[0] === "org") {
      breadcrumbs.push({
        label: t("header.organizations"),
        href: "/organizations",
      });
      for (let i = 1; i < segments.length; i++) {
        const segment = segments[i];
        const href = "/" + segments.slice(0, i + 1).join("/");
        breadcrumbs.push({
          label:
            ORG_SEGMENT_LABELS[segment] ?? SEGMENT_LABELS[segment] ?? segment,
          href,
        });
      }
    } else if (segments[0] === "usage") {
      breadcrumbs.push({
        label: SEGMENT_LABELS[segments[0]] ?? segments[0],
        href: `/${segments[0]}`,
      });
    } else {
      // /organizations itself
      breadcrumbs.push({
        label: t("header.organizations"),
        href: "/organizations",
      });
    }
  } else {
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      const href = "/" + segments.slice(0, i + 1).join("/");

      // Skip "edit" from breadcrumbs when followed by a sub-tab (settings/sessions)
      if (segment === "edit" && i < segments.length - 1) {
        continue;
      }

      if (isDynamicSegment(segment)) {
        const prevSegment = segments[i - 1];
        if (prevSegment === "interviews") {
          breadcrumbs.push({
            label: <InterviewBreadcrumbLabel id={segment} />,
            href: href + "/edit",
          });
        } else {
          breadcrumbs.push({ label: segment.slice(0, 8) + "...", href });
        }
      } else {
        breadcrumbs.push({
          label: SEGMENT_LABELS[segment] ?? segment,
          href,
        });
      }
    }
  }

  // Skip top-level crumbs: page H1 / org switcher already name the scope.
  const visibleBreadcrumbs =
    isOrgLevelPage && segments[0] === "org"
      ? breadcrumbs.slice(1)
      : breadcrumbs.length > 1
        ? breadcrumbs
        : [];

  return (
    <header className="flex h-14 items-center gap-2 border-b bg-background px-2 sm:px-4 lg:gap-0">
      <div
        className={`flex min-w-0 flex-1 items-center gap-1 overflow-hidden ${
          assistant?.open ? "" : "lg:flex-none lg:overflow-visible"
        }`}
      >
        {sidebarToggle}

        {isOrgLevelPage ? (
          <OrgSwitcher />
        ) : (
          <>
            <OrgSwitcher />
            <ProjectSwitcher />
          </>
        )}

        {visibleBreadcrumbs.length > 0 ? (
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center text-sm">
            {visibleBreadcrumbs.map((crumb, i) => (
              <React.Fragment key={i}>
                <span
                  className={`mx-1 text-muted-foreground/50 text-sm ${i < visibleBreadcrumbs.length - 1 ? "hidden lg:inline" : ""}`}
                  aria-hidden
                >
                  /
                </span>
                {i < visibleBreadcrumbs.length - 1 ? (
                  <Link
                    href={crumb.href}
                    className="hidden lg:inline px-1.5 text-foreground hover:text-foreground/80 transition-colors truncate max-w-[160px]"
                    title={typeof crumb.label === "string" ? crumb.label : undefined}
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span
                    className="block px-1.5 text-foreground truncate max-w-[120px] sm:max-w-[200px]"
                    title={typeof crumb.label === "string" ? crumb.label : undefined}
                  >
                    {crumb.label}
                  </span>
                )}
              </React.Fragment>
            ))}
          </nav>
        ) : null}
      </div>
      <HeaderTrailingActions />
    </header>
  );
}

/** Hide theme + tour controls while a Sheet/Dialog is open (they sit above z-50 sheets). */
function useOpenDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const check = () => {
      setOpen(!!document.querySelector('[role="dialog"][data-state="open"]'));
    };
    check();
    const mo = new MutationObserver(check);
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-state"],
    });
    return () => mo.disconnect();
  }, []);
  return open;
}

function HeaderTrailingActions() {
  const dialogOpen = useOpenDialog();
  const assistant = useAssistantSafe();
  return (
    <div
      className={`ml-auto flex shrink-0 items-center gap-1 sm:gap-2 relative ${
        dialogOpen ? "" : "z-[10002]"
      }`}
    >
      {!dialogOpen && assistant ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => assistant.setCommandOpen(true)}
          className="hidden h-9 items-center gap-2 px-2.5 text-xs text-muted-foreground sm:inline-flex"
          title="Command Palette (Ctrl+K)"
        >
          <Search className="h-3.5 w-3.5" />
          <span>Search</span>
          <kbd className="rounded border bg-muted px-1 text-[10px] font-sans">⌘K</kbd>
        </Button>
      ) : null}
      {!dialogOpen && <ThemeSwitcherButton />}
      <HelpHeaderButton dialogOpen={dialogOpen} />
      {!dialogOpen && assistant ? (
        <Button
          type="button"
          variant={assistant.open ? "default" : "outline"}
          size="sm"
          onClick={() => assistant.setOpen(!assistant.open)}
          aria-pressed={assistant.open}
          aria-label="Toggle ResilienceSoft Interview AI Assistant"
          className={`h-9 gap-1.5 px-2.5 text-xs font-medium transition-colors ${
            assistant.open
              ? "bg-primary text-primary-foreground shadow-sm"
              : "border-primary/30 bg-primary/5 text-primary hover:bg-primary/15"
          }`}
          title="Toggle ResilienceSoft Interview AI (Ctrl+/ · Ctrl+. · Alt+A)"
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">Ask AI</span>
        </Button>
      ) : null}
      <TourHeaderButton dialogOpen={dialogOpen} />
    </div>
  );
}

function HelpHeaderButton({ dialogOpen }: { dialogOpen: boolean }) {
  const help = useHelpVideosSafe();
  const pathname = usePathname();
  if (!help || dialogOpen) return null;
  const screen = getScreenForPathname(pathname);

  return (
    <Button
      type="button"
      variant={help.open ? "default" : "ghost"}
      size="icon"
      onClick={() => help.openDrawer({ screenId: screen?.id })}
      aria-pressed={help.open}
      aria-label={screen ? `Help videos for ${screen.title}` : "Help videos"}
      title={screen ? `Help videos · ${screen.title}` : "Screen Help Videos"}
      className={`relative h-8 w-8 transition-colors ${
        help.open
          ? "bg-amber-500 text-zinc-950 hover:bg-amber-500/90"
          : "text-muted-foreground hover:text-amber-600 dark:hover:text-amber-400"
      }`}
    >
      <Lightbulb className="h-4 w-4" aria-hidden />
      {screen && !help.open ? (
        <span
          className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-amber-500"
          aria-hidden
        />
      ) : null}
    </Button>
  );
}

function TourHeaderButton({ dialogOpen }: { dialogOpen: boolean }) {
  const tour = useTourSafe();
  const [checklistOpen, setChecklistOpen] = useState(false);
  const handleClose = useCallback(() => setChecklistOpen(false), []);
  const { t } = useAppLocale();

  useEffect(() => {
    if (dialogOpen) setChecklistOpen(false);
  }, [dialogOpen]);

  useEffect(() => {
    if (!tour?.showRecoveryHint) return;
    const timer = setTimeout(() => tour.clearRecoveryHint(), 5000);
    return () => clearTimeout(timer);
  }, [tour]);

  if (!tour || dialogOpen) return null;
  const showDot = !tour.completed;

  const handleIconClick = () => {
    if (tour.showRecoveryHint) tour.clearRecoveryHint();
    setChecklistOpen((v) => !v);
  };

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        data-tour-trigger
        onClick={handleIconClick}
        className="relative h-8 w-8 text-muted-foreground hover:text-foreground"
        aria-label={t("header.guidedTour")}
        title={t("header.guidedTour")}
      >
        <Hugeicon icon={Compass01Icon} className="h-4 w-4" aria-hidden />
        {showDot && (
          <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-destructive" aria-hidden />
        )}
      </Button>
      <TourChecklist open={checklistOpen} onClose={handleClose} />
      {tour.showRecoveryHint && (
        <div
          className="absolute right-0 top-full mt-1 w-56 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-xl z-[10003]"
        >
          <div className="absolute -top-[6px] right-3.5 h-[11px] w-[11px] rotate-45 rounded-tl-[3px] border-l border-t border-border bg-popover" />
          <p className="text-xs text-muted-foreground leading-relaxed">
            {t("header.resumeTour")}
          </p>
        </div>
      )}
    </>
  );
}
