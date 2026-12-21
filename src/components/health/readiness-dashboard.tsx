"use client";

import * as React from "react";
import { Activity, Footprints, HeartPulse, Moon, ShieldAlert, CheckCircle2, Loader2 } from "lucide-react";
import {
  Area,
  ComposedChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import type { FitnessFatiguePoint } from "@/features/analytics/sports-science";

interface HealthMetricRow {
  metric_date: string;
  steps: number | null;
  active_calories: number | null;
  avg_heart_rate: number | null;
  min_heart_rate: number | null;
  max_heart_rate: number | null;
  deep_sleep_min: number | null;
  light_sleep_min: number | null;
  awake_min: number | null;
  source: string;
}

interface ReadinessRow {
  checkin_date: string;
  sleep_hours: number | null;
  resting_heart_rate: number | null;
  mood: number | null;
  soreness: number | null;
  energy: number | null;
}

export function ReadinessDashboard({
  initialCheckins,
  initialHealthMetrics,
  trainingLoad,
}: {
  initialCheckins: ReadinessRow[];
  initialHealthMetrics: HealthMetricRow[];
  trainingLoad: {
    series: FitnessFatiguePoint[];
    currentCtl: number;
    currentAtl: number;
    currentTsb: number;
    acwr: number | null;
    riskStatus: "low_load" | "optimal" | "caution" | "high_risk";
  };
}) {
  const today = new Date().toISOString().slice(0, 10);
  const existingToday = initialCheckins.find((c) => c.checkin_date === today);

  const [sleepHours, setSleepHours] = React.useState(
    existingToday?.sleep_hours ? String(existingToday.sleep_hours) : ""
  );
  const [restingHr, setRestingHr] = React.useState(
    existingToday?.resting_heart_rate ? String(existingToday.resting_heart_rate) : ""
  );
  const [mood, setMood] = React.useState(existingToday?.mood ?? 4);
  const [soreness, setSoreness] = React.useState(existingToday?.soreness ?? 2);
  const [energy, setEnergy] = React.useState(existingToday?.energy ?? 4);
  const [saving, setSaving] = React.useState(false);

  const latestHealth = initialHealthMetrics[0] ?? null;

  const handleSaveCheckin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/readiness", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checkinDate: today,
          sleepHours: sleepHours ? Number(sleepHours) : null,
          restingHeartRate: restingHr ? Number(restingHr) : null,
          mood,
          soreness,
          energy,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not save check-in.");
        return;
      }
      toast.success("Today's readiness check-in saved!");
    } finally {
      setSaving(false);
    }
  };

  const riskBadge =
    trainingLoad.riskStatus === "optimal"
      ? { variant: "accent" as const, label: "Optimal Load Zone" }
      : trainingLoad.riskStatus === "caution"
        ? { variant: "warning" as const, label: "Ramp Caution (1.3–1.5)" }
        : trainingLoad.riskStatus === "high_risk"
          ? { variant: "destructive" as const, label: "Spike Risk (>1.5)" }
          : { variant: "secondary" as const, label: "Building Base" };

  return (
    <div className="space-y-6">
      {/* Training Load KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="border-border-strong">
          <CardContent className="p-5">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
              Fitness (CTL 42d)
            </p>
            <p className="metric-value mt-1 text-4xl font-bold text-info">
              {trainingLoad.currentCtl}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Chronic training load</p>
          </CardContent>
        </Card>
        <Card className="border-border-strong">
          <CardContent className="p-5">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
              Fatigue (ATL 7d)
            </p>
            <p className="metric-value mt-1 text-4xl font-bold text-warning">
              {trainingLoad.currentAtl}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Acute training load</p>
          </CardContent>
        </Card>
        <Card className="border-border-strong">
          <CardContent className="p-5">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
              Form (TSB)
            </p>
            <p
              className={`metric-value mt-1 text-4xl font-bold ${
                trainingLoad.currentTsb >= 0 ? "text-accent" : "text-primary"
              }`}
            >
              {trainingLoad.currentTsb > 0 ? "+" : ""}
              {trainingLoad.currentTsb}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">CTL minus ATL</p>
          </CardContent>
        </Card>
        <Card className="border-border-strong">
          <CardContent className="space-y-1.5 p-5">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
              ACWR Injury Guard
            </p>
            <p className="metric-value text-4xl font-bold text-white">
              {trainingLoad.acwr ?? "—"}
            </p>
            <Badge variant={riskBadge.variant} className="text-[10px]">
              {trainingLoad.riskStatus === "high_risk" ? (
                <ShieldAlert className="h-3 w-3" />
              ) : (
                <CheckCircle2 className="h-3 w-3" />
              )}
              {riskBadge.label}
            </Badge>
          </CardContent>
        </Card>
      </div>

      {/* Fitness & Fatigue Chart */}
      <Card>
        <CardHeader>
          <CardTitle className="font-display text-2xl uppercase">
            42-Day Fitness, Fatigue &amp; Form (CTL / ATL / TSB)
          </CardTitle>
          <CardDescription>
            Uses measured TRIMP when heart rate is available (Mi Band 3 / BLE / FIT/GPX),
            otherwise session RPE or duration-weighted load.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={trainingLoad.series}>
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
                <Area
                  type="monotone"
                  dataKey="tsb"
                  name="Form (TSB)"
                  fill="rgba(16,185,129,0.14)"
                  stroke="#10B981"
                  strokeWidth={1.5}
                />
                <Line
                  type="monotone"
                  dataKey="ctl"
                  name="Fitness (CTL)"
                  stroke="#38BDF8"
                  strokeWidth={2.5}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="atl"
                  name="Fatigue (ATL)"
                  stroke="#F59E0B"
                  strokeWidth={2}
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Daily Morning Readiness Check-In */}
        <Card className="border-primary/35">
          <CardHeader>
            <CardTitle className="font-display text-2xl uppercase">
              Morning Readiness Check-In
            </CardTitle>
            <CardDescription>{today} — takes 15 seconds</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveCheckin} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="r-sleep">Sleep (hours)</Label>
                  <Input
                    id="r-sleep"
                    type="number"
                    min="0"
                    max="24"
                    step="0.25"
                    placeholder="7.5"
                    value={sleepHours}
                    onChange={(e) => setSleepHours(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="r-rhr">Resting HR (bpm)</Label>
                  <Input
                    id="r-rhr"
                    type="number"
                    min="30"
                    max="140"
                    placeholder="58"
                    value={restingHr}
                    onChange={(e) => setRestingHr(e.target.value)}
                  />
                </div>
              </div>

              {[
                { label: "Energy", value: energy, setter: setEnergy },
                { label: "Mood", value: mood, setter: setMood },
                { label: "Muscle Soreness (1=fresh, 5=sore)", value: soreness, setter: setSoreness },
              ].map((row) => (
                <div key={row.label} className="space-y-1.5">
                  <Label>{row.label}</Label>
                  <div className="grid grid-cols-5 gap-2">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => row.setter(n)}
                        className={`h-10 rounded-xl border text-sm font-bold transition-colors ${
                          row.value === n
                            ? "border-primary bg-primary text-white"
                            : "border-border bg-surface text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              <Button type="submit" className="w-full" disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Save Daily Readiness
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Mi Band 3 / Zepp Life Imported Daily Summary */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 font-display text-2xl uppercase">
              <HeartPulse className="h-5 w-5 text-primary" />
              Mi Band 3 / Zepp Life Daily Health
            </CardTitle>
            <CardDescription>
              {latestHealth
                ? `Latest imported day: ${latestHealth.metric_date}`
                : "Import ACTIVITY.csv, SLEEP.csv, or HEARTRATE_AUTO.csv on the Import page."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {latestHealth ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-border bg-surface p-4">
                  <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-muted-foreground">
                    <Footprints className="h-3.5 w-3.5 text-accent" />
                    Steps
                  </p>
                  <p className="metric-value mt-1 text-3xl font-bold text-white">
                    {latestHealth.steps?.toLocaleString() ?? "—"}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-4">
                  <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-muted-foreground">
                    <HeartPulse className="h-3.5 w-3.5 text-primary" />
                    Avg / Range HR
                  </p>
                  <p className="metric-value mt-1 text-3xl font-bold text-white">
                    {latestHealth.avg_heart_rate ? `${latestHealth.avg_heart_rate} bpm` : "—"}
                  </p>
                  {latestHealth.min_heart_rate && latestHealth.max_heart_rate && (
                    <p className="text-[11px] text-muted-foreground">
                      {latestHealth.min_heart_rate}–{latestHealth.max_heart_rate} bpm
                    </p>
                  )}
                </div>
                <div className="rounded-xl border border-border bg-surface p-4">
                  <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-muted-foreground">
                    <Moon className="h-3.5 w-3.5 text-info" />
                    Sleep Stages
                  </p>
                  <p className="metric-value mt-1 text-2xl font-bold text-white">
                    {latestHealth.deep_sleep_min !== null || latestHealth.light_sleep_min !== null
                      ? `${(((latestHealth.deep_sleep_min ?? 0) + (latestHealth.light_sleep_min ?? 0)) / 60).toFixed(1)}h`
                      : "—"}
                  </p>
                  {(latestHealth.deep_sleep_min !== null || latestHealth.light_sleep_min !== null) && (
                    <p className="text-[11px] text-muted-foreground">
                      Deep {latestHealth.deep_sleep_min ?? 0}m · Light {latestHealth.light_sleep_min ?? 0}m
                    </p>
                  )}
                </div>
                <div className="rounded-xl border border-border bg-surface p-4">
                  <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-muted-foreground">
                    <Activity className="h-3.5 w-3.5 text-warning" />
                    Active Burn
                  </p>
                  <p className="metric-value mt-1 text-3xl font-bold text-white">
                    {latestHealth.active_calories ? `${latestHealth.active_calories}` : "—"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">kcal (estimated by band)</p>
                </div>
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-border bg-surface/60 p-6 text-center text-xs text-muted-foreground">
                No Zepp Life daily health files imported yet. Visit{" "}
                <strong>Import &amp; Sync</strong> to pair your Mi Band 3 live or upload
                historical Zepp Life CSV exports.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
