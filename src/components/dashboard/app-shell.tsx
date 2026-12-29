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
  Target,
  Trophy,
  Upload,
  Users,
  X,
} from "lucide-react";
import { MissionControlPalette } from "@/components/ai/mission-control-palette";
import { PinLockGate } from "@/components/auth/pin-lock-gate";
import { LiveUpdateBanner } from "@/components/dashboard/live-update-banner";
import { hasPinLock, lockPinSession } from "@/lib/security/pin-lock";
import { cn } from "@/lib/utils";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

const SIDEBAR_ITEMS = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/track", label: "Live Track", icon: Navigation, highlight: true },
  { href: "/routes", label: "Routes Studio", icon: MapIcon },
  { href: "/heatmap", label: "City Heatmap", icon: Flame },
  { href: "/segments", label: "Segments", icon: Repeat2 },
  { href: "/activities", label: "Activities", icon: Activity },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/goals", label: "Goals", icon: Target },
  { href: "/readiness", label: "Readiness", icon: HeartPulse },
  { href: "/coach", label: "AI Coach", icon: Bot },
  { href: "/gear", label: "Gear", icon: Footprints },
  { href: "/safety", label: "Safety & SOS", icon: ShieldCheck },
  { href: "/social", label: "Community", icon: Users },
  { href: "/challenges", label: "Challenges", icon: Trophy },
  { href: "/integrations", label: "Import & Sync", icon: Upload },
  { href: "/settings", label: "Settings", icon: Settings },
];

const MOBILE_TABS = [
  { href: "/dashboard", label: "Home", icon: LayoutDashboard },
  { href: "/activities", label: "History", icon: Activity },
  { href: "/track", label: "Record", icon: Navigation, primary: true },
  { href: "/analytics", label: "Stats", icon: BarChart3 },
  { href: "/coach", label: "AI Coach", icon: Bot },
];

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

  const isRouteActive = (href: string) => {
    if (pendingHref) {
      return pendingHref === href || (href !== "/dashboard" && pendingHref.startsWith(`${href}/`));
    }
    return pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));
  };

  const handleNavClick = (href: string) => {
    if (href !== pathname) {
      setPendingHref(href);
    }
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
    if (userId) {
      lockPinSession(userId);
    }
    const supabase = createSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    await fetch("/api/auth/session-mark?revokeDevice=1", { method: "DELETE" }).catch(() => {});
    router.push("/login");
    router.refresh();
  };

  return (
    <PinLockGate userId={userId} displayName={displayName}>
    <div className="min-h-screen bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-border bg-surface/95 lg:flex">
        <div className="flex h-16 items-center gap-3 border-b border-border px-6">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/15 ring-1 ring-primary/40">
            <svg viewBox="0 0 32 32" className="h-5 w-5" aria-hidden="true">
              <path
                d="M4 22 L11 12 L16 18 L22 8 L28 22"
                fill="none"
                stroke="#EA580C"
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
            <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
              GPS &amp; Coaching
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Primary">
          {SIDEBAR_ITEMS.map((item) => {
            const active = isRouteActive(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={true}
                onClick={() => handleNavClick(item.href)}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all",
                  item.highlight && !active && "bg-primary/10 text-orange-300 ring-1 ring-primary/25 hover:bg-primary/20",
                  active
                    ? "bg-primary text-white shadow-md shadow-primary/20"
                    : !item.highlight && "text-muted-foreground hover:bg-card hover:text-foreground",
                  pendingHref === item.href && "opacity-90"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-border p-4">
          <div className="mb-3 flex items-center gap-3 rounded-xl bg-card p-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/20 font-display text-base font-bold text-primary">
              {(displayName || "A").slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">
                {displayName || "Athlete"}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                @{username || "stride_athlete"}
              </p>
            </div>
          </div>
          {pinEnabled && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleLockApp}
              className="mb-1 w-full justify-start text-muted-foreground hover:text-primary"
            >
              <Lock className="h-4 w-4" />
              Lock App (PIN)
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={handleSignOut}
            className="w-full justify-start text-muted-foreground hover:text-destructive"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="pt-safe sticky top-0 z-20 flex min-h-14 items-center justify-between border-b border-border bg-surface/90 px-4 py-2 backdrop-blur-md lg:hidden">
        <Link href="/dashboard" className="flex items-center gap-2">
          <span className="font-display text-xl font-bold tracking-wide text-white">
            STRIDE <span className="text-primary">AI</span>
          </span>
        </Link>
        <div className="flex items-center gap-1">
          <Link
            href="/routes"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground hover:bg-card hover:text-foreground"
            aria-label="Routes Studio"
          >
            <MapIcon className="h-4 w-4" />
          </Link>
          <Link
            href="/safety"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground hover:bg-card hover:text-foreground"
            aria-label="Safety and SOS"
          >
            <ShieldCheck className="h-4 w-4" />
          </Link>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-foreground hover:bg-card"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Mobile Full Navigation Drawer (gives 1-tap access to Readiness, Gear, Goals, Challenges, Sign Out) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div className="flex h-full w-72 flex-col border-l border-border-strong bg-surface p-4 pt-safe">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <span className="font-display text-xl font-bold text-white">
                STRIDE <span className="text-primary">AI</span>
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-muted-foreground hover:bg-card hover:text-white"
                aria-label="Close menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="mt-3 flex-1 space-y-1 overflow-y-auto">
              {SIDEBAR_ITEMS.map((item) => {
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
                      "flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors",
                      active ? "bg-primary text-white" : "text-muted-foreground hover:bg-card hover:text-foreground"
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
            <div className="border-t border-border pt-3 space-y-1">
              {pinEnabled && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleLockApp();
                  }}
                  className="w-full justify-start text-muted-foreground hover:text-primary"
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

      {/* Main Content */}
      <main className="min-h-screen pb-24 lg:pb-8 lg:pl-64">
        <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </div>
      </main>
      <LiveUpdateBanner />
      <MissionControlPalette />

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 backdrop-blur-lg lg:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-5 items-end px-2 pt-2">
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
                  className="flex flex-col items-center gap-1 pb-1"
                  aria-label="Record live GPS activity"
                >
                  <span
                    className={cn(
                      "flex h-12 w-12 -translate-y-2 items-center justify-center rounded-full shadow-lg shadow-primary/35 ring-4 ring-surface transition-transform active:scale-95",
                      active ? "bg-primary-hover text-white" : "bg-primary text-white"
                    )}
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="-mt-1.5 text-[10px] font-semibold text-orange-300">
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
                className={cn(
                  "flex min-h-[44px] flex-col items-center justify-center gap-1 pb-1 text-[10px] font-medium transition-colors",
                  active ? "text-primary" : "text-muted-foreground"
                )}
              >
                <Icon className="h-5 w-5" />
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
