import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Bike,
  Bot,
  ChevronRight,
  Flame,
  Footprints,
  Mountain,
  Navigation,
  Timer,
  TrendingUp,
  Trophy,
  Upload,
} from "lucide-react";
import { RouteThumbnail } from "@/components/maps/route-thumbnail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { computeConsistency } from "@/features/analytics/engine";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { listPersonalRecords, listUserActivities } from "@/services/activities";
import { getUserProfile } from "@/services/profile";
import {
  formatDateShort,
  formatDistance,
  formatDuration,
  formatPace,
  sportColor,
  sportLabel,
} from "@/utils/format";

export const metadata = {
  title: "Overview Dashboard",
};

const QUICK_SPORTS = [
  { sport: "walking", label: "Walk", icon: Footprints, color: "text-emerald-400 bg-emerald-500/12 border-emerald-500/25" },
  { sport: "running", label: "Run", icon: Activity, color: "text-orange-400 bg-orange-500/12 border-orange-500/25" },
  { sport: "hiking", label: "Hike", icon: Mountain, color: "text-amber-400 bg-amber-500/12 border-amber-500/25" },
  { sport: "cycling", label: "Ride", icon: Bike, color: "text-sky-400 bg-sky-500/12 border-sky-500/25" },
] as const;

export default async function DashboardPage() {
  const configured = isSupabaseConfigured();
  if (!configured) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-primary">
              Setup Required
            </p>
            <h1 className="font-display text-4xl font-bold uppercase text-white">
              STRIDE AI Dashboard
            </h1>
          </div>
          <Button asChild size="lg">
            <Link href="/track">
              <Navigation className="h-4 w-4" />
              Open GPS Tracker
            </Link>
          </Button>
        </div>
        <Card className="border-warning/40 bg-warning/10">
          <CardContent className="space-y-3 p-6 text-sm text-amber-100">
            <p className="font-semibold">
              Connect Supabase and your AI provider to unlock full cloud persistence.
            </p>
            <p className="text-xs text-amber-100/80">
              Copy <code>.env.example</code> to <code>.env.local</code>, add your
              Supabase URL/keys and run{" "}
              <code>supabase/migrations/0001_initial_schema.sql</code> in the SQL
              editor. In the meantime, the Live GPS Tracker still collects real device
              coordinates into local IndexedDB storage.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { user } = await getAuthenticatedUser();
  if (!user) return null;

  const [profile, activities, prs] = await Promise.all([
    getUserProfile(user.id),
    listUserActivities(user.id, { limit: 60 }),
    listPersonalRecords(user.id),
  ]);

  const unit = profile?.preferredUnit ?? "km";
  const now = new Date();
  const weekAgo = now.getTime() - 7 * 86_400_000;
  const thisWeek = activities.filter((a) => Date.parse(a.startedAt) >= weekAgo);
  const weekDistance = thisWeek.reduce((s, a) => s + a.distanceMeters, 0);
  const weekDuration = thisWeek.reduce((s, a) => s + a.movingTimeSec, 0);
  const weekAvgPace =
    weekDistance > 50 && weekDuration > 0
      ? weekDuration / (weekDistance / 1000)
      : null;

  const consistency = computeConsistency(activities, now);
  const recent = activities.slice(0, 6);

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Greeting & Quick Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary">
            Last 7 Days · Live Telemetry
          </p>
          <h1 className="mt-0.5 font-display text-3xl font-bold uppercase tracking-tight text-white sm:text-4xl lg:text-[42px]">
            Welcome back, {profile?.displayName?.split(" ")[0] || "Athlete"}
          </h1>
        </div>
        <div className="hidden gap-2 sm:flex">
          <Button asChild variant="secondary">
            <Link href="/integrations">
              <Upload className="h-4 w-4" />
              Import
            </Link>
          </Button>
          <Button asChild>
            <Link href="/track">
              <Navigation className="h-4 w-4" />
              Start Tracking
            </Link>
          </Button>
        </div>
      </div>

      {/* Native 1-Tap Quick-Start Sport Strip (mobile & laptop) */}
      <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-0.5">
        {QUICK_SPORTS.map((s) => {
          const Icon = s.icon;
          return (
            <Link
              key={s.sport}
              href={`/track?sport=${s.sport}`}
              className="native-press flex min-h-[48px] shrink-0 items-center gap-2.5 rounded-2xl border border-border bg-card/90 px-4 py-2.5 hover:border-border-strong hover:bg-card-elevated sm:flex-1 sm:justify-center"
            >
              <span className={`flex h-8 w-8 items-center justify-center rounded-xl border ${s.color}`}>
                <Icon className="h-4 w-4" />
              </span>
              <div className="leading-tight">
                <p className="text-xs font-bold text-white">Start {s.label}</p>
                <p className="text-[10px] text-muted-foreground">GPS Live</p>
              </div>
            </Link>
          );
        })}
      </div>

      {/* Compact High-Contrast KPI Grid */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
        <Card className="border-t-2 border-t-primary/80">
          <CardContent className="p-3.5 sm:p-5">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span className="uppercase tracking-wider">Distance</span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <TrendingUp className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="metric-value mt-2 text-3xl font-bold text-white sm:text-4xl">
              {formatDistance(weekDistance, unit)}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {thisWeek.length} session{thisWeek.length === 1 ? "" : "s"} · 7d
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-2 border-t-sky-500/80">
          <CardContent className="p-3.5 sm:p-5">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span className="uppercase tracking-wider">Time</span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                <Timer className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="metric-value mt-2 text-3xl font-bold text-white sm:text-4xl">
              {formatDuration(weekDuration)}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Moving time
            </p>
          </CardContent>
        </Card>

        <Card className="border-t-2 border-t-accent/80">
          <CardContent className="p-3.5 sm:p-5">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span className="uppercase tracking-wider">Avg Pace</span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent/15 text-accent">
                <Activity className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="metric-value mt-2 text-3xl font-bold text-accent sm:text-4xl">
              {formatPace(weekAvgPace, unit)}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">per {unit}</p>
          </CardContent>
        </Card>

        <Card className="border-t-2 border-t-amber-500/80">
          <CardContent className="p-3.5 sm:p-5">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span className="uppercase tracking-wider">Streak</span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
                <Flame className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="metric-value mt-2 text-3xl font-bold text-white sm:text-4xl">
              {consistency.currentWeekStreak}w
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {consistency.activeDaysLast28}/28 days active
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Content Split */}
      <div className="grid gap-5 lg:grid-cols-12 lg:gap-6">
        {/* Recent Activities Feed */}
        <Card className="lg:col-span-8">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="font-display text-2xl uppercase tracking-wide">
              Recent Activities
            </CardTitle>
            <Link
              href="/activities"
              className="flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-primary/10"
            >
              View all
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {recent.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border-strong bg-surface/60 p-8 text-center">
                <Activity className="mx-auto h-8 w-8 text-muted-foreground" />
                <p className="mt-3 text-sm font-semibold text-white">
                  No activities recorded yet
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Start a live GPS workout on your phone or import a GPX/TCX file.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <Button asChild size="sm">
                    <Link href="/track">Start Live GPS</Link>
                  </Button>
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/integrations">Import GPX/TCX</Link>
                  </Button>
                </div>
              </div>
            ) : (
              recent.map((act) => {
                const color = sportColor(act.sportType);
                return (
                  <Link
                    key={act.id}
                    href={`/activities/${act.id}`}
                    className="native-press group relative flex items-center gap-3 overflow-hidden rounded-xl border border-border bg-surface/80 p-3 hover:border-primary/45 hover:bg-card-elevated sm:gap-4 sm:p-3.5"
                  >
                    <span
                      className="absolute inset-y-0 left-0 w-1"
                      style={{ backgroundColor: color }}
                      aria-hidden="true"
                    />
                    <RouteThumbnail
                      polyline={act.summaryPolyline}
                      color={color}
                      className="h-14 w-[70px] shrink-0 rounded-lg sm:h-16 sm:w-28"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="default" className="px-1.5 py-0 text-[10px] uppercase">
                          {sportLabel(act.sportType)}
                        </Badge>
                        <span className="text-[11px] text-muted-foreground">
                          {formatDateShort(act.startedAt)}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-sm font-semibold text-white sm:text-[15px]">
                        {act.title}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-x-3.5 gap-y-0.5 text-xs tabular-nums">
                        <span className="font-bold text-white">
                          {formatDistance(act.distanceMeters, unit)}
                        </span>
                        <span className="text-muted-foreground">
                          {formatDuration(act.movingTimeSec)}
                        </span>
                        <span className="font-semibold text-accent">
                          {formatPace(act.avgPaceSecPerKm, unit)}/{unit}
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-white" />
                  </Link>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Side Column: Mission AI & PRs */}
        <div className="space-y-5 lg:col-span-4 lg:space-y-6">
          <Card className="border-primary/35 bg-gradient-to-br from-primary/18 via-card to-card">
            <CardContent className="space-y-3.5 p-4 sm:p-5">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-b from-orange-400 to-primary text-white shadow-lg shadow-primary/30">
                  <Bot className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-bold uppercase text-white">
                    Mission Control AI
                  </h2>
                  <p className="text-[11px] text-muted-foreground">
                    Executes tools, pacing &amp; audits
                  </p>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Run Genetic Algorithm pacing, Bonk ODE simulations, GNSS spoof audits, or create goals with one command.
              </p>
              <Button asChild className="w-full" size="sm">
                <Link href="/coach">
                  Open Mission AI
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 font-display text-xl uppercase">
                <Trophy className="h-4 w-4 text-warning" />
                Personal Records
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {prs.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Complete or import activities over 100 m to unlock verified personal records.
                </p>
              ) : (
                prs.slice(0, 5).map((pr) => (
                  <div
                    key={pr.id}
                    className="flex items-center justify-between rounded-xl border border-border bg-surface/80 px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0 pr-2">
                      <p className="truncate font-semibold capitalize text-white">
                        {pr.recordType.replace(/_/g, " ")}
                      </p>
                      <p className="text-[10px] uppercase text-muted-foreground">
                        {sportLabel(pr.sportType)} · {formatDateShort(pr.achievedAt)}
                      </p>
                    </div>
                    <span className="metric-value shrink-0 text-base font-bold text-primary">
                      {pr.unit === "m"
                        ? formatDistance(pr.valueNumeric, unit)
                        : pr.unit === "s"
                          ? formatDuration(pr.valueNumeric)
                          : `${formatPace(pr.valueNumeric, unit)}/${unit}`}
                    </span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
