"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BarChart3,
  Bot,
  Flame,
  Footprints,
  HeartPulse,
  LayoutDashboard,
  Lock,
  LogOut,
  Map as MapIcon,
  Menu,
  Navigation,
  Repeat2,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  Upload,
  Users,
  X,
} from "lucide-react";
import { MissionControlPalette } from "@/components/ai/mission-control-palette";
import { PinLockGate } from "@/components/auth/pin-lock-gate";
import { LiveUpdateBanner } from "@/components/dashboard/live-update-banner";
import { Button } from "@/components/ui/button";
import { hasPinLock, lockPinSession } from "@/lib/security/pin-lock";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  highlight?: boolean;
}

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "Training",
    items: [
      { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
      { href: "/track", label: "Live Track", icon: Navigation, highlight: true },
      { href: "/activities", label: "Activities", icon: Activity },
      { href: "/analytics", label: "Analytics", icon: BarChart3 },
      { href: "/goals", label: "Goals", icon: Target },
      { href: "/readiness", label: "Readiness", icon: HeartPulse },
    ],
  },
  {
    title: "Maps & Telemetry",
    items: [
      { href: "/heatmap", label: "City Heatmap", icon: Flame },
      { href: "/routes", label: "Routes Studio", icon: MapIcon },
      { href: "/segments", label: "Segments", icon: Repeat2 },
    ],
  },
  {
    title: "Coaching & Social",
    items: [
      { href: "/coach", label: "AI Coach", icon: Bot },
      { href: "/social", label: "Community", icon: Users },
      { href: "/challenges", label: "Challenges", icon: Trophy },
      { href: "/gear", label: "Gear", icon: Footprints },
    ],
  },
  {
    title: "System",
    items: [
      { href: "/safety", label: "Safety & SOS", icon: ShieldCheck },
      { href: "/integrations", label: "Import & Sync", icon: Upload },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

const FLAT_NAV = NAV_GROUPS.flatMap((g) => g.items);

const MOBILE_TABS = [
  { href: "/dashboard", label: "Home", icon: LayoutDashboard },
  { href: "/activities", label: "History", icon: Activity },
  { href: "/track", label: "Record", icon: Navigation, primary: true },
  { href: "/heatmap", label: "Maps", icon: Flame },
  { href: "/coach", label: "AI", icon: Bot },
];

function triggerHapticTap() {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(6);
    } catch {
      // ignore on unsupported WebViews
    }
  }
}

export function AppShell({
  children,
  userId,
  displayName,
  username,
}: {
  children: React.ReactNode;
  userId?: string | null;
  displayName?: string | null;
  username?: string | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [pinEnabled, setPinEnabled] = React.useState(false);
  const [pendingHref, setPendingHref] = React.useState<string | null>(null);

  React.useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  React.useEffect(() => {
    if (!pendingHref) return;
    const timer = window.setTimeout(() => setPendingHref(null), 4000);
    return () => window.clearTimeout(timer);
  }, [pendingHref]);

  const isRouteActive = (href: string) => {
    if (pendingHref) {
      return pendingHref === href || (href !== "/dashboard" && pendingHref.startsWith(`${href}/`));
    }
    return pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));
  };

  const activeNav =
    FLAT_NAV.find((item) => isRouteActive(item.href)) ?? {
      href: pathname,
      label: pathname.startsWith("/activities/") ? "Activity Detail" : "STRIDE AI",
      icon: LayoutDashboard,
    };

  const handleNavClick = (href: string) => {
    triggerHapticTap();
    if (href !== pathname) {
      setPendingHref(href);
    }
  };

  const openMissionAi = () => {
    triggerHapticTap();
    window.dispatchEvent(new CustomEvent("stride:open-mission-ai"));
  };

  React.useEffect(() => {
    setPinEnabled(Boolean(userId && hasPinLock(userId)));
  }, [userId, pathname]);

  React.useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileMenuOpen]);

  const handleLockApp = () => {
    window.dispatchEvent(new CustomEvent("stride:pin-lock"));
  };

  const handleSignOut = async () => {
    try {
      if (userId) {
        lockPinSession(userId);
      }
      const supabase = createSupabaseBrowserClient();
      if (supabase) {
        await supabase.auth.signOut().catch(() => {});
      }
      await fetch("/api/auth/session-mark?revokeDevice=1", { method: "DELETE" }).catch(() => {});
    } finally {
      router.push("/login");
      router.refresh();
    }
  };

  return (
    <PinLockGate userId={userId} displayName={displayName}>
      <div className="min-h-screen bg-background text-foreground">
        {/* Desktop Sidebar */}
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-border bg-surface/95 backdrop-blur-xl lg:flex">
          <div className="flex h-16 items-center gap-3 border-b border-border px-5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-primary/25 to-primary/5 ring-1 ring-primary/40">
              <svg viewBox="0 0 32 32" className="h-5 w-5" aria-hidden="true">
                <path
                  d="M4 22 L11 12 L16 18 L22 8 L28 22"
                  fill="none"
                  stroke="#F97316"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="22" cy="8" r="2.2" fill="#10B981" />
              </svg>
            </div>
            <div>
              <p className="font-display text-xl font-bold leading-none tracking-wide text-white">
                STRIDE <span className="text-primary">AI</span>
              </p>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Telemetry &amp; Coach
              </p>
            </div>
          </div>

          {/* Desktop grouped navigation */}
          <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Primary">
            {NAV_GROUPS.map((group) => (
              <div key={group.title} className="space-y-1">
                <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground/75">
                  {group.title}
                </p>
                {group.items.map((item) => {
                  const active = isRouteActive(item.href);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      prefetch={true}
                      onClick={() => handleNavClick(item.href)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "native-press group flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium",
                        item.highlight &&
                          !active &&
                          "bg-primary/10 text-orange-300 ring-1 ring-primary/25 hover:bg-primary/20",
                        active
                          ? "bg-gradient-to-r from-primary to-orange-500 text-white shadow-[0_6px_18px_-6px_rgba(234,88,12,0.55)]"
                          : !item.highlight &&
                              "text-muted-foreground hover:bg-white/[0.05] hover:text-foreground"
                      )}
                    >
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0",
                          active ? "text-white" : item.highlight ? "text-primary" : "text-muted-foreground group-hover:text-foreground"
                        )}
                      />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>

          {/* Athlete Footer */}
          <div className="border-t border-border p-3">
            <div className="mb-2 flex items-center gap-2.5 rounded-xl border border-border bg-card/80 p-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary/30 to-accent/15 font-display text-base font-bold text-white ring-1 ring-white/10">
                {(displayName || "A").slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-white">
                  {displayName || "Athlete"}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  @{username || "stride_athlete"}
                </p>
              </div>
            </div>
            <div className="flex gap-1">
              {pinEnabled && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleLockApp}
                  className="flex-1 justify-center text-muted-foreground hover:text-primary"
                  aria-label="Lock App with PIN"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Lock
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSignOut}
                className="flex-1 justify-center text-muted-foreground hover:text-red-400"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </Button>
            </div>
          </div>
        </aside>

        {/* Desktop Sticky Frosted Top Workspace Bar */}
        <header className="glass-bar sticky top-0 z-20 hidden h-16 items-center justify-between border-b border-border px-8 lg:flex lg:pl-[18rem]">
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Workspace
            </span>
            <span className="text-muted-foreground/40">/</span>
            <span className="text-sm font-semibold text-white">{activeNav.label}</span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={openMissionAi}
              className="native-press flex h-9 min-w-[240px] items-center justify-between gap-3 rounded-xl border border-border-strong bg-card/80 px-3 text-xs text-muted-foreground hover:border-primary/45 hover:text-white"
              aria-label="Open Mission Control AI command palette"
            >
              <span className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Ask Mission AI or run command…
              </span>
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                ⌘K
              </kbd>
            </button>
            <Button asChild size="sm">
              <Link href="/track" prefetch={true}>
                <Navigation className="h-3.5 w-3.5" />
                Record
              </Link>
            </Button>
          </div>
        </header>

        {/* Mobile Sticky Frosted Native App Bar (Integrated Mission AI — zero floating obstruction!) */}
        <header className="pt-safe glass-bar sticky top-0 z-20 flex min-h-[58px] items-center justify-between border-b border-border px-3.5 py-1.5 lg:hidden">
          <Link
            href="/dashboard"
            className="flex min-h-[44px] items-center gap-2"
            onClick={() => handleNavClick("/dashboard")}
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 ring-1 ring-primary/40">
              <svg viewBox="0 0 32 32" className="h-4 w-4" aria-hidden="true">
                <path
                  d="M4 22 L11 12 L16 18 L22 8 L28 22"
                  fill="none"
                  stroke="#F97316"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="22" cy="8" r="2.4" fill="#10B981" />
              </svg>
            </div>
            <div className="leading-tight">
              <span className="font-display text-lg font-bold tracking-wide text-white">
                STRIDE <span className="text-primary">AI</span>
              </span>
              <p className="text-[10px] font-medium text-muted-foreground">
                {activeNav.label}
              </p>
            </div>
          </Link>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={openMissionAi}
              className="native-press flex h-11 w-11 items-center justify-center rounded-xl border border-primary/30 bg-primary/10 text-primary"
              aria-label="Open Mission Control AI Agent"
            >
              <Sparkles className="h-4 w-4" />
            </button>
            <Link
              href="/safety"
              className="native-press flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground hover:bg-white/[0.06] hover:text-white"
              aria-label="Safety and SOS"
            >
              <ShieldCheck className="h-[18px] w-[18px]" />
            </Link>
            <button
              type="button"
              onClick={() => {
                triggerHapticTap();
                setMobileMenuOpen(true);
              }}
              className="native-press flex h-11 w-11 items-center justify-center rounded-xl text-foreground hover:bg-white/[0.06]"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
          </div>
        </header>

        {/* Mobile Full Navigation Drawer */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-md lg:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            onClick={(e) => {
              if (e.target === e.currentTarget) setMobileMenuOpen(false);
            }}
          >
            <div className="pt-safe pb-safe flex h-full w-[82vw] max-w-[310px] flex-col border-l border-border-strong bg-surface p-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/20 font-display text-base font-bold text-primary">
                    {(displayName || "A").slice(0, 1).toUpperCase()}
                  </div>
                  <div className="leading-tight">
                    <p className="text-sm font-semibold text-white">{displayName || "Athlete"}</p>
                    <p className="text-[11px] text-muted-foreground">@{username || "stride_athlete"}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground hover:bg-card hover:text-white"
                  aria-label="Close menu"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <nav className="mt-4 flex-1 space-y-5 overflow-y-auto pr-1">
                {NAV_GROUPS.map((group) => (
                  <div key={group.title} className="space-y-1">
                    <p className="px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground/75">
                      {group.title}
                    </p>
                    {group.items.map((item) => {
                      const active = isRouteActive(item.href);
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          prefetch={true}
                          onClick={() => {
                            handleNavClick(item.href);
                            setMobileMenuOpen(false);
                          }}
                          className={cn(
                            "native-press flex min-h-[46px] items-center gap-3 rounded-xl px-3.5 text-sm font-medium",
                            active
                              ? "bg-primary text-white shadow-md shadow-primary/25"
                              : "text-muted-foreground hover:bg-card hover:text-white"
                          )}
                        >
                          <Icon className="h-[18px] w-[18px] shrink-0" />
                          <span>{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                ))}
              </nav>

              <div className="space-y-1.5 border-t border-border pt-3">
                {pinEnabled && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      handleLockApp();
                    }}
                    className="w-full justify-start"
                  >
                    <Lock className="h-4 w-4" />
                    Lock App (PIN)
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void handleSignOut();
                  }}
                  className="w-full justify-start text-red-400 hover:bg-destructive/10"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Main Workspace Content */}
        <main className="min-h-[calc(100vh-4rem)] pb-28 lg:pb-10 lg:pl-64">
          <div className="mx-auto w-full max-w-[1220px] px-3.5 py-4 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
            {children}
          </div>
        </main>

        <LiveUpdateBanner />
        <MissionControlPalette />

        {/* Native-Style Mobile Bottom Navigation (≤5 items, 48px+ targets, safe-area inset) */}
        <nav
          aria-label="Mobile navigation"
          className="pb-safe glass-bar fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.09] shadow-[0_-12px_32px_rgba(0,0,0,0.45)] lg:hidden"
        >
          <div className="mx-auto grid max-w-md grid-cols-5 items-end px-1.5 pt-1.5">
            {MOBILE_TABS.map((tab) => {
              const active = isRouteActive(tab.href);
              const Icon = tab.icon;

              if (tab.primary) {
                return (
                  <Link
                    key={tab.href}
                    href={tab.href}
                    prefetch={true}
                    onClick={() => handleNavClick(tab.href)}
                    aria-current={active ? "page" : undefined}
                    className="flex flex-col items-center gap-0.5 pb-1"
                    aria-label="Record live GPS activity"
                  >
                    <span
                      className={cn(
                        "native-press flex h-14 w-14 -translate-y-3 items-center justify-center rounded-full bg-gradient-to-b from-[#F97316] to-[#EA580C] text-white shadow-[0_8px_24px_-4px_rgba(234,88,12,0.7)] ring-4 ring-[#0B111E]",
                        active && "brightness-110 ring-primary/40"
                      )}
                    >
                      <Icon className="h-6 w-6" />
                    </span>
                    <span className="-mt-2.5 text-[10px] font-bold tracking-wide text-orange-300">
                      {tab.label}
                    </span>
                  </Link>
                );
              }

              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  prefetch={true}
                  onClick={() => handleNavClick(tab.href)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "native-press relative flex min-h-[48px] flex-col items-center justify-center gap-1 pb-1 text-[10px] font-semibold",
                    active ? "text-primary" : "text-muted-foreground"
                  )}
                >
                  {active && (
                    <span className="absolute top-0 h-0.5 w-6 rounded-full bg-primary" aria-hidden="true" />
                  )}
                  <Icon className={cn("h-5 w-5", active && "text-primary")} />
                  <span>{tab.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
    </PinLockGate>
  );
}
