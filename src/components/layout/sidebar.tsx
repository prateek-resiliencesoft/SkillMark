"use client";

import { useAppLocale } from "@/components/app-locale-provider";
import { useAuth } from "@/components/auth-provider";
import { OrgRequireGate } from "@/components/org-require-gate";
import { RoutePermissionGate } from "@/components/permission-gate";
import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { visibleNav } from "@/lib/permission-gates";
import { useOrg } from "@/components/org-provider";
import { TourCelebration } from "@/components/tour/tour-celebration";
import { TourOverlay } from "@/components/tour/tour-overlay";
import { TourProvider } from "@/components/tour/tour-provider";
import { TourWelcome } from "@/components/tour/tour-welcome";
import { HelpVideosProvider } from "@/components/help/help-videos-provider";
import { HelpVideosDrawer } from "@/components/help/help-videos-drawer";
import { ProductLogo } from "@/components/ui/product-logo";
import { BrandWordmark } from "@/components/ui/brand-wordmark";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Menu } from "lucide-react";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import {
  Hugeicon,
  createHugeicon,
  LayoutDashboardIcon,
  MessageSquareIcon,
  PlayCircleIcon,
  Files01Icon,
  HelpCircleIcon,
  Folder01Icon,
  CustomerService01Icon,
  GaugeIcon,
  PlusSignIcon,
  Settings01Icon,
  Logout01Icon,
  Sun01Icon,
  Moon02Icon,
  ComputerIcon,
  PaintBoardIcon,
  SidebarLeftIcon,
  ArrowUp01Icon,
  ArrowUpRight01Icon,
  Loading03Icon,
} from "@/components/ui/hugeicon";
import { useTheme } from "next-themes";
import {
  FileText as LucideFileText,
  HeartPulse as LucideHeartPulse,
  Plug as LucidePlug,
  Code2 as LucideCode,
  Video as LucideVideo,
} from "lucide-react";
import { useThemeTransition } from "@/components/ui/theme-transition";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AccountSwitcher } from "./account-switcher";
import { Header } from "./header";
import { SupportDrawer } from "./support-drawer";
import { AssistantProvider, useAssistant } from "@/components/assistant/assistant-provider";
import { AssistantDrawer } from "@/components/assistant/assistant-drawer";
import { AssistantCommandPalette } from "@/components/assistant/command-palette";

function ThemeToggle() {
  const { theme } = useTheme();
  const { setThemeWithTransition } = useThemeTransition();
  const { t } = useAppLocale();

  const options = [
    { value: "light", icon: createHugeicon(Sun01Icon), label: t("common.light") },
    { value: "dark", icon: createHugeicon(Moon02Icon), label: t("common.dark") },
    { value: "system", icon: createHugeicon(ComputerIcon), label: t("common.system") },
  ] as const;

  return (
    <div className="flex items-center justify-between px-2 py-1.5 text-sm">
      <span className="flex items-center gap-2">
        <Hugeicon icon={PaintBoardIcon} className="h-4 w-4" />
        {t("sidebar.theme")}
      </span>
      <div className="flex items-center gap-1 rounded-md bg-muted/50 p-0.5">
        {options.map((opt) => {
          const isSelected = theme === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-label={opt.label}
              aria-pressed={isSelected}
              title={opt.label}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setThemeWithTransition(opt.value, { x: e.clientX, y: e.clientY });
              }}
              className={cn(
                "relative rounded-md p-1.5 transition-colors text-muted-foreground hover:text-foreground",
                isSelected && "text-foreground font-semibold",
              )}
            >
              {isSelected && (
                <motion.div
                  layoutId="sidebar-theme-active-indicator"
                  className="pointer-events-none absolute inset-0 rounded-md bg-background shadow-xs dark:bg-card"
                  transition={{ type: "spring", stiffness: 450, damping: 35 }}
                />
              )}
              <opt.icon className="relative z-10 h-4 w-4" aria-hidden />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SidebarLink({
  href,
  icon: Icon,
  label,
  active,
  collapsed,
  suffix,
  onClick,
}: {
  href: string;
  icon: React.ElementType;
  label: string;
  active: boolean;
  collapsed: boolean;
  suffix?: React.ReactNode;
  onClick?: () => void;
}) {
  const router = useRouter();

  return (
    <Link
      href={href}
      prefetch={true}
      onClick={onClick}
      aria-label={label}
      title={collapsed ? label : undefined}
      onMouseEnter={() => {
        try {
          router.prefetch(href);
        } catch {}
      }}
      onTouchStart={() => {
        try {
          router.prefetch(href);
        } catch {}
      }}
      className={cn(
        "group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors outline-none",
        active
          ? "text-primary dark:text-white font-semibold"
          : "text-muted-foreground hover:text-foreground hover:bg-muted/40",
        collapsed && "justify-center px-0",
      )}
    >
      {active && (
        <motion.div
          layoutId="sidebar-active-indicator"
          className="pointer-events-none absolute inset-0 rounded-lg border-l-2 border-primary bg-primary/10 dark:bg-primary/20 dark:border-primary"
          transition={{
            type: "spring",
            stiffness: 450,
            damping: 35,
          }}
        />
      )}
      <Icon
        className={cn(
          "relative z-10 h-4 w-4 shrink-0 transition-colors",
          active ? "text-primary dark:text-white" : "text-muted-foreground group-hover:text-foreground",
        )}
      />
      {!collapsed &&
        (suffix ? (
          <>
            <span className="relative z-10 flex-1 truncate">{label}</span>
            <span className="relative z-10">{suffix}</span>
          </>
        ) : (
          <span className="relative z-10 truncate">{label}</span>
        ))}
    </Link>
  );
}

export function Sidebar({
  collapsed,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, profile } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [creatingInterview, setCreatingInterview] = useState(false);
  const [navigatingTo, setNavigatingTo] = useState<string | null>(null);
  const { t } = useAppLocale();
  const { can: canPerm } = useOrgPermissions();
  // Hide pages the owner switched off for this user (fallback while loading: show).
  const navCan = (p: Parameters<typeof canPerm>[0]) => canPerm(p, true);

  const projectNavigation = visibleNav([
    { name: t("sidebar.dashboard"), href: "/dashboard", icon: createHugeicon(LayoutDashboardIcon) },
    { name: t("sidebar.interviews"), href: "/interviews", icon: createHugeicon(MessageSquareIcon) },
    { name: t("sidebar.batches"), href: "/batches", icon: createHugeicon(Files01Icon) },
    { name: t("sidebar.sessions"), href: "/sessions", icon: createHugeicon(PlayCircleIcon) },
    { name: t("sidebar.nextRounds"), href: "/round-two", icon: LucideVideo },
    { name: t("sidebar.questions"), href: "/questions", icon: createHugeicon(HelpCircleIcon) },
  ], navCan);
  const integrationNavigation = visibleNav([
    { name: "Interview Form Integration", href: "/integrations/forms", icon: LucideFileText },
    { name: "Integrations", href: "/integrations", icon: LucidePlug },
    { name: "API", href: "/developers", icon: LucideCode },
  ], navCan);

  useEffect(() => {
    setCreatingInterview(false);
    setNavigatingTo(null);
  }, [pathname]);

  // Prime Next.js client-side route cache on mount for instant navigation
  useEffect(() => {
    const mainRoutes = [
      "/dashboard",
      "/interviews",
      "/batches",
      "/sessions",
      "/round-two",
      "/questions",
      "/settings",
      "/organizations",
      "/usage",
      "/status",
    ];
    mainRoutes.forEach((route) => {
      try {
        router.prefetch(route);
      } catch {}
    });
  }, [router]);

  const currentPath = navigatingTo ?? pathname;

  const isNavActive = (href: string) => {
    if (href === "/dashboard") return currentPath === "/dashboard";
    return currentPath.startsWith(href);
  };

  const displayName = profile?.name || user?.email?.split("@")[0] || "User";
  const initials =
    displayName
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase() || "U";

  const isOrgLevelPage =
    currentPath.startsWith("/organizations") ||
    currentPath.startsWith("/org/") ||
    currentPath.startsWith("/usage");

  const isSettingsActive = currentPath.startsWith("/settings");

  return (
    <aside
      className={cn(
        "flex flex-col border-r bg-background dark:bg-surface-sidebar transition-[width] duration-200",
        collapsed ? "w-16" : "w-52",
      )}
    >
      {/* Logo */}
      <div className="flex h-14 items-center border-b px-4">
        <Link href="/organizations" className="flex items-center gap-2">
          {collapsed ? (
            <ProductLogo size={28} className="shrink-0" priority />
          ) : (
            <BrandWordmark height={36} priority />
          )}
        </Link>
      </div>

      {isOrgLevelPage ? (
        <>
          {/* Org-level nav */}
          <nav className="flex-1 space-y-1 px-3 pt-3">
            <SidebarLink
              href="/organizations"
              icon={createHugeicon(Folder01Icon)}
              label={t("sidebar.organizations")}
              active={currentPath.startsWith("/organizations")}
              collapsed={collapsed}
              onClick={() => setNavigatingTo("/organizations")}
            />
          </nav>

          {/* Bottom section: Support */}
          <div className="space-y-1 px-3 pb-2">
            {profile?.role === "ADMIN" ? (
              <Button
                asChild
                variant="outline"
                size={collapsed ? "icon" : "sm"}
                className={cn(
                  "mb-1 w-full",
                  collapsed ? "justify-center" : "justify-start gap-2",
                )}
              >
                <Link
                  href="/admin"
                  onClick={() => setNavigatingTo("/admin")}
                  aria-label={t("sidebar.enterControlCenter")}
                  title={collapsed ? t("sidebar.enterControlCenter") : undefined}
                >
                  <Hugeicon icon={GaugeIcon} className="h-4 w-4 shrink-0" aria-hidden />
                  {!collapsed ? t("sidebar.enterControlCenter") : null}
                </Link>
              </Button>
            ) : null}
            <button
              type="button"
              onClick={() => setSupportOpen(true)}
              aria-label={t("sidebar.support")}
              title={collapsed ? t("sidebar.support") : undefined}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                "text-muted-foreground hover:bg-muted hover:text-foreground",
                collapsed && "justify-center px-0",
              )}
            >
              <Hugeicon icon={CustomerService01Icon} className="h-4 w-4 shrink-0" aria-hidden />
              {!collapsed && t("sidebar.support")}
            </button>
            <SidebarLink
              href="/status"
              icon={LucideHeartPulse}
              label={t("sidebar.status")}
              active={currentPath.startsWith("/status")}
              collapsed={collapsed}
              onClick={() => setNavigatingTo("/status")}
            />
            <SidebarLink
              href="/usage"
              icon={createHugeicon(GaugeIcon)}
              label={t("sidebar.usage")}
              active={currentPath.startsWith("/usage")}
              collapsed={collapsed}
              onClick={() => setNavigatingTo("/usage")}
            />
          </div>
        </>
      ) : (
        <>
          {/* New Interview */}
          {navCan("interviews.create") ? <div className="p-3">
            <Button
              className={cn(
                "w-full gap-2",
                collapsed ? "justify-center" : "justify-start",
              )}
              size={collapsed ? "icon" : "default"}
              disabled={creatingInterview}
              aria-label={t("sidebar.newInterview")}
              title={collapsed ? t("sidebar.newInterview") : undefined}
              onClick={() => {
                if (pathname === "/interviews/new") return;
                setCreatingInterview(true);
                router.push("/interviews/new");
              }}
            >
              {creatingInterview ? (
                <Hugeicon icon={Loading03Icon} className="h-4 w-4 animate-spin" />
              ) : (
                <Hugeicon icon={PlusSignIcon} className="h-4 w-4" />
              )}
              {!collapsed && t("sidebar.newInterview")}
            </Button>
          </div> : null}

          {/* Navigation */}
          <nav className="flex-1 space-y-1 px-3">
            {projectNavigation.map((item) => (
              <SidebarLink
                key={item.name}
                href={item.href}
                icon={item.icon}
                label={item.name}
                active={isNavActive(item.href)}
                collapsed={collapsed}
                onClick={() => setNavigatingTo(item.href)}
              />
            ))}
            {integrationNavigation.length > 0 && <div className="pt-4">
              {!collapsed && (
                <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                  Integrations
                </p>
              )}
              {integrationNavigation.map((item) => (
                <SidebarLink
                  key={item.href}
                  href={item.href}
                  icon={item.icon}
                  label={item.name}
                  active={
                    item.href === "/integrations"
                      ? currentPath === "/integrations"
                      : currentPath.startsWith(item.href)
                  }
                  collapsed={collapsed}
                  onClick={() => setNavigatingTo(item.href)}
                />
              ))}
            </div>}
          </nav>

          {/* Bottom section: Settings + Support */}
          <div className="space-y-1 px-3 pb-2">
            {profile?.role === "ADMIN" ? (
              <Button
                asChild
                variant="outline"
                size={collapsed ? "icon" : "sm"}
                className={cn(
                  "mb-1 w-full",
                  collapsed ? "justify-center" : "justify-start gap-2",
                )}
              >
                <Link
                  href="/admin"
                  onClick={() => setNavigatingTo("/admin")}
                  aria-label={t("sidebar.enterControlCenter")}
                  title={collapsed ? t("sidebar.enterControlCenter") : undefined}
                >
                  <Hugeicon icon={GaugeIcon} className="h-4 w-4 shrink-0" aria-hidden />
                  {!collapsed ? t("sidebar.enterControlCenter") : null}
                </Link>
              </Button>
            ) : null}
            <SidebarLink
              href={navCan("settings.manage") ? "/settings" : "/settings/access"}
              icon={createHugeicon(Settings01Icon)}
              label={t("sidebar.projectSettings")}
              active={isSettingsActive}
              collapsed={collapsed}
              onClick={() => setNavigatingTo(navCan("settings.manage") ? "/settings" : "/settings/access")}
            />
            <button
              type="button"
              onClick={() => setSupportOpen(true)}
              aria-label={t("sidebar.support")}
              title={collapsed ? t("sidebar.support") : undefined}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                "text-muted-foreground hover:bg-muted hover:text-foreground",
                collapsed && "justify-center px-0",
              )}
            >
              <Hugeicon icon={CustomerService01Icon} className="h-4 w-4 shrink-0" aria-hidden />
              {!collapsed && t("sidebar.support")}
            </button>
            <SidebarLink
              href="/status"
              icon={LucideHeartPulse}
              label={t("sidebar.status")}
              active={currentPath.startsWith("/status")}
              collapsed={collapsed}
              onClick={() => setNavigatingTo("/status")}
            />
            <SidebarLink
              href="/usage"
              icon={createHugeicon(GaugeIcon)}
              label={t("sidebar.usage")}
              active={currentPath.startsWith("/usage")}
              collapsed={collapsed}
              onClick={() => setNavigatingTo("/usage")}
              suffix={
                <Hugeicon
                  icon={ArrowUpRight01Icon}
                  className={cn(
                    "h-3.5 w-3.5 shrink-0",
                    currentPath.startsWith("/usage")
                      ? "text-primary"
                      : "text-muted-foreground",
                  )}
                />
              }
            />
          </div>
        </>
      )}

      <SupportDrawer open={supportOpen} onOpenChange={setSupportOpen} />

      {/* User profile */}
      <div className="border-t">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={displayName}
              title={collapsed ? displayName : undefined}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted outline-none",
                collapsed && "justify-center px-0",
              )}
            >
              <Avatar className="h-8 w-8 shrink-0 rounded-md">
                <AvatarImage src={profile?.avatar ?? undefined} />
                <AvatarFallback className="text-xs rounded-md">
                  {initials}
                </AvatarFallback>
              </Avatar>
              {!collapsed && (
                <>
                  <div className="flex flex-col items-start overflow-hidden text-left">
                    <span className="truncate w-full font-medium text-foreground">
                      {displayName}
                    </span>
                    <span className="truncate w-full text-xs text-muted-foreground">
                      {user?.email ?? ""}
                    </span>
                  </div>
                  <Hugeicon icon={ArrowUp01Icon} className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
                </>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-56">
            <div className="flex items-center gap-2.5 px-2 py-1.5">
              <Avatar className="h-7 w-7 shrink-0 rounded-md">
                <AvatarImage src={profile?.avatar ?? undefined} />
                <AvatarFallback className="text-[10px] rounded-md">
                  {initials}
                </AvatarFallback>
              </Avatar>
              <div className="flex flex-col overflow-hidden">
                <span className="truncate text-sm font-medium text-foreground">
                  {displayName}
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  {user?.email ?? ""}
                </span>
              </div>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/account" className="flex items-center gap-2">
                <Hugeicon icon={Settings01Icon} className="h-4 w-4" />
                {t("sidebar.accountSettings")}
              </Link>
            </DropdownMenuItem>
            <AccountSwitcher />
            {profile?.role === "ADMIN" ? (
              <DropdownMenuItem asChild>
                <Link href="/admin" className="flex items-center gap-2">
                  <Hugeicon icon={GaugeIcon} className="h-4 w-4" />
                  {t("sidebar.controlCenter")}
                </Link>
              </DropdownMenuItem>
            ) : null}
            <ThemeToggle />
            <DropdownMenuItem
              className="flex items-center gap-2 text-destructive"
              disabled={signingOut}
              onSelect={async (e) => {
                e.preventDefault();
                setSigningOut(true);
                let switchedTo: string | null = null;
                try {
                  const res = await fetch("/api/auth/logout", { method: "POST" });
                  switchedTo = (await res.json()).switchedTo ?? null;
                } catch {
                  // Session may have expired; clear local state instead
                  await createClient().auth.signOut().catch(() => {});
                }
                try {
                  // API docs key persisted by older builds of the developers page.
                  sessionStorage.removeItem("rsi-docs-key");
                } catch {
                  /* storage unavailable */
                }
                window.location.href = switchedTo ? "/dashboard" : "/login";
              }}
            >
              {signingOut ? (
                <Hugeicon icon={Loading03Icon} className="h-4 w-4 animate-spin" />
              ) : (
                <Hugeicon icon={Logout01Icon} className="h-4 w-4" />
              )}
              {signingOut ? t("sidebar.signingOut") : t("sidebar.signOut")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  );
}

export function SidebarToggle({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { t } = useAppLocale();
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onToggle}
      className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground hover:bg-transparent"
      aria-label={collapsed ? t("sidebar.expand") : t("sidebar.collapse")}
    >
      <Hugeicon
        icon={SidebarLeftIcon}
        className={cn("h-4 w-4 transition-transform", collapsed && "rotate-180")}
      />
    </Button>
  );
}

function PausedOrgBanner() {
  const { currentOrg } = useOrg();
  const { t } = useAppLocale();
  if (!currentOrg || currentOrg.status !== "SUSPENDED") return null;
  return (
    <div
      role="status"
      className="border-b border-amber-500/20 bg-amber-500/10 px-6 py-2 text-center text-xs text-amber-800 dark:text-amber-200"
    >
      {t("org.pausedBanner")}
    </div>
  );
}

function DashboardShellFrame({ children }: { children: React.ReactNode }) {
  const { open } = useAssistant();
  return (
    <div
      data-assistant-open={open ? "true" : undefined}
      className="dashboard-shell flex h-[100dvh] overflow-hidden bg-background"
    >
      {children}
    </div>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [handoffPrefill, setHandoffPrefill] = useState<string | null>(null);
  const shellPathname = usePathname();

  // Close the mobile drawer on every route change.
  useEffect(() => {
    setMobileNavOpen(false);
  }, [shellPathname]);

  return (
    <HelpVideosProvider>
      <AssistantProvider audience="org">
        <TourProvider>
          <DashboardShellFrame>
          {/* Desktop (lg+): permanent sidebar, unchanged */}
          <div className="hidden lg:flex">
            <Sidebar
              collapsed={collapsed}
              onToggle={() => setCollapsed(!collapsed)}
            />
          </div>
          {/* Below lg: off-canvas drawer (backdrop tap / Esc / nav click / route change close it) */}
          <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
            <SheetContent
              side="left"
              className="w-52 max-w-[85vw] p-0 lg:hidden [&>button]:hidden"
              onClickCapture={(e) => {
                if ((e.target as HTMLElement).closest("a")) setMobileNavOpen(false);
              }}
            >
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <div className="flex h-full [&>aside]:w-full [&>aside]:border-r-0">
                <Sidebar collapsed={false} onToggle={() => setMobileNavOpen(false)} />
              </div>
            </SheetContent>
          </Sheet>
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <Header
              sidebarToggle={
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-10 w-10 shrink-0 lg:hidden"
                    aria-label="Open navigation"
                    onClick={() => setMobileNavOpen(true)}
                  >
                    <Menu className="h-5 w-5" />
                  </Button>
                  <span className="hidden lg:contents">
                    <SidebarToggle
                      collapsed={collapsed}
                      onToggle={() => setCollapsed(!collapsed)}
                    />
                  </span>
                </>
              }
            />
            <PausedOrgBanner />
            <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-3 sm:p-4 lg:p-6 code-scrollbar bg-background">
              <OrgRequireGate><RoutePermissionGate>{children}</RoutePermissionGate></OrgRequireGate>
            </main>
          </div>
          <AssistantDrawer
            onSupportHandoff={(transcript) => {
              setHandoffPrefill(transcript);
              setHandoffOpen(true);
            }}
          />
        </DashboardShellFrame>
        <TourOverlay />
        <TourWelcome />
        <TourCelebration />
        <AssistantCommandPalette />
        <HelpVideosDrawer />
        <SupportDrawer open={handoffOpen} onOpenChange={setHandoffOpen} initialPrefill={handoffPrefill} />
      </TourProvider>
    </AssistantProvider>
    </HelpVideosProvider>
  );
}
