import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Bot,
  Flame,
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
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">
            Last 7 Days · Real GPS Data
          </p>
          <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
            Welcome back, {profile?.displayName?.split(" ")[0] || "Athlete"}
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="secondary">
            <Link href="/integrations">
              <Upload className="h-4 w-4" />
              Import GPX/TCX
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

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="border-border-strong">
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="uppercase tracking-wider">7-Day Distance</span>
              <TrendingUp className="h-4 w-4 text-primary" />
            </div>
            <p className="metric-value mt-2 text-4xl font-bold text-white">
              {formatDistance(weekDistance, unit)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {thisWeek.length} session{thisWeek.length === 1 ? "" : "s"} recorded
            </p>
          </CardContent>
        </Card>

        <Card className="border-border-strong">
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="uppercase tracking-wider">Moving Time</span>
              <Timer className="h-4 w-4 text-info" />
            </div>
            <p className="metric-value mt-2 text-4xl font-bold text-white">
              {formatDuration(weekDuration)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Calculated from GPS intervals
            </p>
          </CardContent>
        </Card>

        <Card className="border-border-strong">
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="uppercase tracking-wider">Avg Pace</span>
              <Activity className="h-4 w-4 text-accent" />
            </div>
            <p className="metric-value mt-2 text-4xl font-bold text-accent">
              {formatPace(weekAvgPace, unit)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">per {unit}</p>
          </CardContent>
        </Card>

        <Card className="border-border-strong">
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="uppercase tracking-wider">Streak</span>
              <Flame className="h-4 w-4 text-warning" />
            </div>
            <p className="metric-value mt-2 text-4xl font-bold text-white">
              {consistency.currentWeekStreak}w
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {consistency.activeDaysLast28}/28 active days
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Content Split */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Recent Activities */}
        <Card className="lg:col-span-8">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="font-display text-2xl uppercase">
              Recent Activities
            </CardTitle>
            <Link
              href="/activities"
              className="flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              View all
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="space-y-3">
            {recent.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border-strong bg-surface/60 p-8 text-center">
                <Activity className="mx-auto h-8 w-8 text-muted-foreground" />
                <p className="mt-3 text-sm font-semibold text-white">
                  No activities recorded yet
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Start a live GPS workout on your phone or import an existing GPX/TCX
                  file to see your routes, splits, and analytics here.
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
              recent.map((act) => (
                <Link
                  key={act.id}
                  href={`/activities/${act.id}`}
                  className="flex items-center gap-4 rounded-xl border border-border bg-surface/70 p-3.5 transition-all hover:border-primary/40 hover:bg-card-elevated"
                >
                  <RouteThumbnail
                    polyline={act.summaryPolyline}
                    color={sportColor(act.sportType)}
                    className="hidden h-14 w-24 shrink-0 sm:block"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="default" className="text-[10px] uppercase">
                        {sportLabel(act.sportType)}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">
                        {formatDateShort(act.startedAt)}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-sm font-semibold text-white">
                      {act.title}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                      <span className="font-medium text-foreground">
                        {formatDistance(act.distanceMeters, unit)}
                      </span>
                      <span>{formatDuration(act.movingTimeSec)}</span>
                      <span>{formatPace(act.avgPaceSecPerKm, unit)} /{unit}</span>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        {/* Side Column: AI Coach & PRs */}
        <div className="space-y-6 lg:col-span-4">
          <Card className="border-primary/30 bg-gradient-to-br from-primary/15 via-card to-card">
            <CardContent className="space-y-4 p-5">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-white">
                  <Bot className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-bold uppercase text-white">
                    STRIDE AI Coach
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    DB-grounded analysis
                  </p>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Ask for a weekly performance report, pace comparison, walking vs running
                load analysis, or a personalized training block built directly from your
                saved GPS activities.
              </p>
              <Button asChild className="w-full" size="sm">
                <Link href="/coach">
                  Open AI Coach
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
                  Complete or import activities over 100 m to unlock verified personal
                  records.
                </p>
              ) : (
                prs.slice(0, 5).map((pr) => (
                  <div
                    key={pr.id}
                    className="flex items-center justify-between rounded-xl border border-border bg-surface px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-medium capitalize text-foreground">
                        {pr.recordType.replace(/_/g, " ")}
                      </p>
                      <p className="text-[10px] uppercase text-muted-foreground">
                        {sportLabel(pr.sportType)} · {formatDateShort(pr.achievedAt)}
                      </p>
                    </div>
                    <span className="metric-value text-base font-bold text-primary">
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
