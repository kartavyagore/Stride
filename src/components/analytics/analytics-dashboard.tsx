"use client";

import * as React from "react";
import { Flame, Footprints, Trophy, Zap } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  buildAnalyticsSeries,
  compareWalkingVsRunning,
  computeConsistency,
  type AnalyticsGranularity,
} from "@/features/analytics/engine";
import type { ActivitySummary, PersonalRecord, UnitSystem } from "@/types/domain";
import {
  formatDateShort,
  formatDistance,
  formatDuration,
  formatPace,
  sportLabel,
} from "@/utils/format";

const TABS: Array<{ id: AnalyticsGranularity; label: string; count: number }> = [
  { id: "weekly", label: "Weekly", count: 8 },
  { id: "monthly", label: "Monthly", count: 6 },
  { id: "quarterly", label: "Quarterly", count: 4 },
  { id: "yearly", label: "Yearly", count: 3 },
];

export function AnalyticsDashboard({
  activities,
  personalRecords,
  unit = "km",
}: {
  activities: ActivitySummary[];
  personalRecords: PersonalRecord[];
  unit?: UnitSystem;
}) {
  const [granularity, setGranularity] = React.useState<AnalyticsGranularity>("weekly");
  const activeTab = TABS.find((t) => t.id === granularity)!;
  const scaleFactor = unit === "mi" ? 1 / 1.609344 : 1;

  const series = React.useMemo(
    () => buildAnalyticsSeries(activities, granularity, activeTab.count),
    [activities, granularity, activeTab.count]
  );

  const chartData = React.useMemo(
    () =>
      series.map((s) => ({
        label: s.label,
        distance: Number(((s.totalDistanceMeters / 1000) * scaleFactor).toFixed(2)),
        count: s.activityCount,
        paceMin:
          s.avgPaceSecPerKm !== null
            ? Number(((s.avgPaceSecPerKm * (unit === "mi" ? 1.609344 : 1)) / 60).toFixed(2))
            : null,
      })),
    [series, scaleFactor, unit]
  );

  const consistency = React.useMemo(() => computeConsistency(activities), [activities]);
  const wvr = React.useMemo(() => compareWalkingVsRunning(activities), [activities]);

  return (
    <div className="space-y-6">
      {/* Granularity Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setGranularity(tab.id)}
            className={`rounded-xl px-4 py-2 text-xs font-semibold uppercase tracking-wider transition-all ${
              granularity === tab.id
                ? "bg-primary text-white shadow-md shadow-primary/20"
                : "border border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Consistency KPI Row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="border-border-strong">
          <CardContent className="p-5">
            <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
              28-Day Consistency
            </p>
            <p className="metric-value mt-1 text-4xl font-bold text-accent">
              {consistency.consistencyPct}%
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {consistency.activeDaysLast28} of 28 days active
            </p>
          </CardContent>
        </Card>
        <Card className="border-border-strong">
          <CardContent className="p-5">
            <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
              Week Streak
            </p>
            <p className="metric-value mt-1 flex items-center gap-1.5 text-4xl font-bold text-white">
              <Flame className="h-6 w-6 text-warning" />
              {consistency.currentWeekStreak}w
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Consecutive active weeks</p>
          </CardContent>
        </Card>
        <Card className="border-border-strong">
          <CardContent className="p-5">
            <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
              Sessions (28d)
            </p>
            <p className="metric-value mt-1 text-4xl font-bold text-white">
              {consistency.totalSessionsLast28}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Completed activities</p>
          </CardContent>
        </Card>
        <Card className="border-border-strong">
          <CardContent className="p-5">
            <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
              Total Logged
            </p>
            <p className="metric-value mt-1 text-4xl font-bold text-primary">
              {formatDistance(
                activities.reduce((s, a) => s + a.distanceMeters, 0),
                unit,
                1
              )}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{activities.length} activities</p>
          </CardContent>
        </Card>
      </div>

      {/* Charts Grid */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="font-display text-2xl uppercase">
              Distance Trend ({unit})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="label" stroke="#64748B" fontSize={11} />
                  <YAxis stroke="#64748B" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#141D2F",
                      border: "1px solid rgba(255,255,255,0.12)",
                      borderRadius: "10px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="distance" name={`Distance (${unit})`} fill="#EA580C" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="font-display text-2xl uppercase">
              Pace Trend (min/{unit})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="label" stroke="#64748B" fontSize={11} />
                  <YAxis stroke="#64748B" fontSize={11} reversed />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#141D2F",
                      border: "1px solid rgba(255,255,255,0.12)",
                      borderRadius: "10px",
                      fontSize: "12px",
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="paceMin"
                    name={`Avg Pace (min/${unit})`}
                    stroke="#10B981"
                    strokeWidth={2.5}
                    connectNulls
                    dot={{ fill: "#10B981", r: 4 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="font-display text-2xl uppercase">
              Activity Frequency
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="label" stroke="#64748B" fontSize={11} />
                  <YAxis allowDecimals={false} stroke="#64748B" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#141D2F",
                      border: "1px solid rgba(255,255,255,0.12)",
                      borderRadius: "10px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="count" name="Sessions" fill="#38BDF8" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Walking vs Running Comparison */}
        <Card>
          <CardHeader>
            <CardTitle className="font-display text-2xl uppercase">
              Walking vs Running
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            {[
              { data: wvr.running, label: "Running", icon: Zap, color: "text-primary" },
              { data: wvr.walking, label: "Walking", icon: Footprints, color: "text-accent" },
            ].map(({ data, label, icon: Icon, color }) => (
              <div
                key={label}
                className="space-y-3 rounded-xl border border-border bg-surface p-4"
              >
                <div className="flex items-center gap-2">
                  <Icon className={`h-4 w-4 ${color}`} />
                  <span className="text-xs font-semibold uppercase tracking-wider text-white">
                    {label}
                  </span>
                </div>
                <div className="space-y-2 text-xs tabular-nums">
                  <div>
                    <p className="text-muted-foreground">Sessions</p>
                    <p className="metric-value text-2xl font-bold text-white">
                      {data.count}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Total Distance</p>
                    <p className="font-semibold text-white">
                      {formatDistance(data.distanceMeters, unit)}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Moving Time</p>
                    <p className="font-semibold text-white">
                      {formatDuration(data.movingTimeSec)}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Avg Pace</p>
                    <p className={`font-semibold ${color}`}>
                      {formatPace(data.avgPaceSecPerKm, unit)}/{unit}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Personal Records Table */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 font-display text-2xl uppercase">
            <Trophy className="h-5 w-5 text-warning" />
            Personal Records
          </CardTitle>
        </CardHeader>
        <CardContent>
          {personalRecords.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No personal records yet. Save or import a GPS activity to track milestones.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {personalRecords.map((pr) => (
                <div
                  key={pr.id}
                  className="flex items-center justify-between rounded-xl border border-border bg-surface p-3.5"
                >
                  <div>
                    <p className="text-xs font-semibold capitalize text-white">
                      {pr.recordType.replace(/_/g, " ")}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {sportLabel(pr.sportType)} · {formatDateShort(pr.achievedAt)}
                    </p>
                  </div>
                  <p className="metric-value text-2xl font-bold text-primary">
                    {pr.unit === "m"
                      ? formatDistance(pr.valueNumeric, unit)
                      : pr.unit === "s"
                        ? formatDuration(pr.valueNumeric)
                        : `${formatPace(pr.valueNumeric, unit)}/${unit}`}
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
