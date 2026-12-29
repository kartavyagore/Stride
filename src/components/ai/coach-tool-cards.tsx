"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Dna,
  Flame,
  Footprints,
  HeartPulse,
  Lock,
  Moon,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Target,
  Trophy,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import type { UnitSystem } from "@/types/domain";
import { formatDistance, formatDuration, formatPace } from "@/utils/format";

/**
 * Validates that a navigation target is a safe same-origin relative path.
 * Rejects protocol-relative URLs (`//evil.com`), backslashes (`/\evil.com`),
 * control characters, and non-relative schemes (`javascript:`, `https://...`).
 */
export function isSafeInternalPath(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return false;
  if (trimmed.includes("\\") || /[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed, "https://stride.local");
    return parsed.origin === "https://stride.local";
  } catch {
    return false;
  }
}

/**
 * Lightweight, safe React markdown renderer (no dangerouslySetInnerHTML!)
 * supporting headings, bold text, bullet lists, inline code, and provenance highlighting.
 */
export function CoachMarkdown({ text }: { text: string }) {
  const lines = text.split("\n");

  const renderInline = (line: string) => {
    const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return tokens.map((tok, i) => {
      if (tok.startsWith("**") && tok.endsWith("**")) {
        const inner = tok.slice(2, -2);
        const upper = inner.toUpperCase();
        if (upper === "MEASURED") {
          return (
            <span key={i} className="rounded bg-accent/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
              MEASURED
            </span>
          );
        }
        if (upper === "CALCULATED") {
          return (
            <span key={i} className="rounded bg-info/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
              CALCULATED
            </span>
          );
        }
        if (upper === "ESTIMATED") {
          return (
            <span key={i} className="rounded bg-warning/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
              ESTIMATED
            </span>
          );
        }
        return (
          <strong key={i} className="font-semibold text-white">
            {inner}
          </strong>
        );
      }
      if (tok.startsWith("`") && tok.endsWith("`")) {
        return (
          <code key={i} className="rounded bg-surface px-1 py-0.5 font-mono text-[12px] text-orange-300">
            {tok.slice(1, -1)}
          </code>
        );
      }
      return <React.Fragment key={i}>{tok}</React.Fragment>;
    });
  };

  return (
    <div className="space-y-1.5 text-sm leading-relaxed text-foreground/95">
      {lines.map((raw, idx) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={idx} className="h-1" />;
        if (line.startsWith("### ")) {
          return (
            <h4 key={idx} className="pt-2 font-display text-lg font-bold uppercase tracking-wide text-primary">
              {line.slice(4)}
            </h4>
          );
        }
        if (line.startsWith("## ") || line.startsWith("# ")) {
          return (
            <h3 key={idx} className="pt-2 font-display text-xl font-bold uppercase tracking-wide text-white">
              {line.replace(/^#+\s+/, "")}
            </h3>
          );
        }
        if (/^[-*]\s+/.test(line)) {
          return (
            <div key={idx} className="flex gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
              <span className="flex-1">{renderInline(line.replace(/^[-*]\s+/, ""))}</span>
            </div>
          );
        }
        if (/^\d+\.\s+/.test(line)) {
          return (
            <div key={idx} className="pl-1 font-medium text-foreground">
              {renderInline(line)}
            </div>
          );
        }
        return <p key={idx}>{renderInline(line)}</p>;
      })}
    </div>
  );
}

/**
 * Renders rich interactive visual cards & Recharts graphs inside AI Coach chat
 * whenever the model invokes one of STRIDE AI's database tools.
 */
export function CoachToolCard({
  toolName,
  output,
  state,
  unit = "km",
}: {
  toolName: string;
  output: unknown;
  state?: string;
  unit?: UnitSystem;
}) {
  const scaleFactor = unit === "mi" ? 1 / 1.609344 : 1;
  if (!output || typeof output !== "object") {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-lg border border-info/30 bg-info/10 px-2.5 py-1 text-[11px] text-sky-300">
        <Wrench className={`h-3 w-3 ${state !== "output-available" ? "animate-spin" : ""}`} />
        {state === "output-available" ? `Loaded ${toolName}` : `Querying ${toolName}...`}
      </div>
    );
  }

  const data = output as Record<string, unknown>;

  // 1. Weekly / Monthly / Trends Chart Card
  if (
    toolName === "getWeeklyStatistics" ||
    toolName === "getMonthlyStatistics" ||
    toolName === "getFitnessTrends"
  ) {
    const rawSeries = (data.weeks ?? data.months ?? data.series ?? []) as Array<{
      label: string;
      totalDistanceMeters: number;
      activityCount: number;
    }>;
    const chartData = rawSeries.map((s) => ({
      label: s.label,
      distance: Number(((Number(s.totalDistanceMeters ?? 0) / 1000) * scaleFactor).toFixed(2)),
      sessions: Number(s.activityCount ?? 0),
    }));
    const consistency = data.consistency as { currentWeekStreak?: number; activeDaysLast28?: number } | undefined;

    if (chartData.length > 0) {
      return (
        <div className="my-2 rounded-2xl border border-border-strong bg-surface/95 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary">
              <Activity className="h-3.5 w-3.5" />
              {toolName === "getWeeklyStatistics"
                ? `Weekly Volume (${unit})`
                : toolName === "getMonthlyStatistics"
                  ? `Monthly Volume (${unit})`
                  : `Fitness Trend (${unit})`}
            </span>
            {consistency && (
              <Badge variant="accent" className="text-[10px]">
                <Flame className="h-3 w-3" />
                {consistency.currentWeekStreak ?? 0}w streak · {consistency.activeDaysLast28 ?? 0}/28d
              </Badge>
            )}
          </div>
          <div className="h-40 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis dataKey="label" stroke="#94A3B8" fontSize={10} />
                <YAxis stroke="#94A3B8" fontSize={10} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#141D2F",
                    border: "1px solid rgba(255,255,255,0.12)",
                    borderRadius: "8px",
                    fontSize: "11px",
                  }}
                />
                <Bar dataKey="distance" name={`Distance (${unit})`} fill="#EA580C" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      );
    }
  }

  // 2. Readiness, Fitness Score & Mi Band 3 Card
  if (toolName === "getReadinessAndLoad") {
    const band = data.latestBandHealth as Record<string, number | string | null> | null;
    const risk = String(data.riskStatus ?? "optimal");
    return (
      <div className="my-2 rounded-2xl border border-primary/35 bg-surface/95 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary">
            <HeartPulse className="h-3.5 w-3.5" />
            Readiness &amp; Load Snapshot
          </span>
          <Badge variant={risk === "high_risk" ? "destructive" : risk === "caution" ? "warning" : "accent"} className="text-[10px]">
            ACWR {String(data.acwr ?? "—")}
          </Badge>
        </div>
        <div className="grid grid-cols-4 gap-2 text-center">
          {[
            { label: "Fitness", val: String(data.fitnessScore ?? 0), color: "text-primary" },
            { label: "CTL", val: String(data.ctl ?? 0), color: "text-info" },
            { label: "ATL", val: String(data.atl ?? 0), color: "text-warning" },
            { label: "TSB", val: String(data.tsb ?? 0), color: "text-accent" },
          ].map((k) => (
            <div key={k.label} className="rounded-xl border border-border bg-card p-2">
              <p className="text-[9px] uppercase text-muted-foreground">{k.label}</p>
              <p className={`metric-value text-xl font-bold ${k.color}`}>{k.val}</p>
            </div>
          ))}
        </div>
        {band && (
          <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
            {band.steps != null && Number(band.steps) > 0 && (
              <span className="flex items-center gap-1">
                <Footprints className="h-3 w-3 text-accent" />
                {Number(band.steps).toLocaleString()} steps
              </span>
            )}
            {band.avg_heart_rate != null && Number(band.avg_heart_rate) > 0 && (
              <span className="flex items-center gap-1">
                <HeartPulse className="h-3 w-3 text-primary" />
                Avg {band.avg_heart_rate} bpm
              </span>
            )}
            {Number(band.deep_sleep_min ?? 0) + Number(band.light_sleep_min ?? 0) > 0 && (
              <span className="flex items-center gap-1">
                <Moon className="h-3 w-3 text-info" />
                {(((Number(band.deep_sleep_min ?? 0) + Number(band.light_sleep_min ?? 0)) / 60)).toFixed(1)}h sleep
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  // 3. Goals Progress Card
  if (toolName === "getGoalsProgress") {
    const goals = (data.goals ?? []) as Array<{
      id: string;
      title: string;
      currentValue: number;
      targetValue: number;
      unit: string;
      progressPct: number;
    }>;
    if (goals.length > 0) {
      return (
        <div className="my-2 rounded-2xl border border-border-strong bg-surface/95 p-4 space-y-2.5">
          <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-accent">
            <Target className="h-3.5 w-3.5" />
            Active Goals Progress
          </span>
          {goals.map((g) => (
            <div key={g.id} className="space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="font-medium text-white">{g.title}</span>
                <span className="tabular-nums text-muted-foreground">
                  {g.currentValue}/{g.targetValue} {g.unit} ({g.progressPct}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={`h-full rounded-full ${g.progressPct >= 100 ? "bg-accent" : "bg-primary"}`}
                  style={{ width: `${Math.min(100, Math.max(0, Number.isFinite(g.progressPct) ? g.progressPct : 0))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      );
    }
  }

  // 4. Activity History Cards
  if (toolName === "getActivityHistory") {
    const acts = (data.activities ?? []) as Array<{
      id: string;
      title: string;
      sportType: string;
      distanceKm: number;
      movingTimeSec: number;
      avgPaceSecPerKm: number | null;
    }>;
    if (acts.length > 0) {
      return (
        <div className="my-2 space-y-1.5 rounded-2xl border border-border-strong bg-surface/95 p-3">
          <span className="px-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            {acts.length} Recorded Activities
          </span>
          {acts.slice(0, 4).map((a) => (
            <Link
              key={a.id}
              href={`/activities/${a.id}`}
              className="flex items-center justify-between rounded-xl border border-border bg-card px-3 py-2 text-xs hover:border-primary/50"
            >
              <div className="min-w-0">
                <p className="truncate font-semibold text-white">{a.title}</p>
                <p className="text-[10px] uppercase text-muted-foreground">{a.sportType}</p>
              </div>
              <div className="flex items-center gap-2 tabular-nums">
                <span className="font-bold text-white">
                  {formatDistance(Number(a.distanceKm) * 1000, unit)}
                </span>
                <span className="text-muted-foreground">{formatDuration(a.movingTimeSec)}</span>
                <span className="text-accent">{formatPace(a.avgPaceSecPerKm, unit)}</span>
                <ArrowRight className="h-3 w-3 text-muted-foreground" />
              </div>
            </Link>
          ))}
        </div>
      );
    }
  }

  // 5. Personal Records Trophy Grid
  if (toolName === "getPersonalRecords") {
    const records = (data.records ?? []) as Array<{
      id: string;
      recordType: string;
      sportType: string;
      valueNumeric: number;
      unit: string;
    }>;
    if (records.length > 0) {
      return (
        <div className="my-2 rounded-2xl border border-warning/35 bg-surface/95 p-4 space-y-2">
          <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-warning">
            <Trophy className="h-3.5 w-3.5" />
            Personal Records ({records.length})
          </span>
          <div className="grid grid-cols-2 gap-2 text-xs">
            {records.slice(0, 6).map((pr) => (
              <div key={pr.id} className="rounded-xl border border-border bg-card p-2.5">
                <p className="capitalize text-[10px] text-muted-foreground">
                  {pr.recordType.replace(/_/g, " ")}
                </p>
                <p className="metric-value text-lg font-bold text-white">
                  {pr.unit === "m"
                    ? formatDistance(pr.valueNumeric, unit)
                    : pr.unit === "s"
                      ? formatDuration(pr.valueNumeric)
                      : `${formatPace(pr.valueNumeric, unit)}/${unit}`}
                </p>
              </div>
            ))}
          </div>
        </div>
      );
    }
  }

  // 6. Mission Control Action Receipt Cards
  if (
    toolName === "createGoal" ||
    toolName === "updateGoal" ||
    toolName === "updateActivity" ||
    toolName === "logReadinessCheckin" ||
    toolName === "createGearItem"
  ) {
    return (
      <div className="my-2 flex items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent/10 px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-accent" />
          <span>{String(data.summary ?? data.error ?? "Action completed.")}</span>
        </div>
        {typeof data.href === "string" && isSafeInternalPath(data.href) && (
          <Link
            href={data.href}
            className="shrink-0 font-semibold text-accent hover:underline"
          >
            View →
          </Link>
        )}
      </div>
    );
  }

  // 7. Destructive Action Confirmation Gate Card
  if (
    (toolName === "requestDeleteActivity" ||
      toolName === "requestDeleteGoal" ||
      toolName === "requestUpdateProfileSettings") &&
    data.requiresConfirmation &&
    typeof data.confirmationToken === "string"
  ) {
    return (
      <AgentConfirmGateCard
        summary={String(data.summary ?? "Confirm this action?")}
        token={data.confirmationToken}
      />
    );
  }

  // 8. Genetic Algorithm Pacing Solver Card
  if (toolName === "runGeneticPacingSolver" && data.found && !data.error) {
    const saved = Number(data.savedVsEvenSec ?? 0);
    return (
      <div className="my-2 space-y-2 rounded-2xl border border-primary/40 bg-surface/95 p-3.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-primary">
            <Dna className="h-3.5 w-3.5" />
            GA Optimal Pacing ({String(data.activityTitle ?? "Route")})
          </span>
          <Badge variant="warning">Estimated</Badge>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-card p-2">
            <p className="text-[10px] text-muted-foreground">Optimal</p>
            <p className="font-mono font-bold text-accent">
              {formatDuration(Number(data.optimalTotalTimeSec ?? 0))}
            </p>
          </div>
          <div className="rounded-lg bg-card p-2">
            <p className="text-[10px] text-muted-foreground">Even Pace</p>
            <p className="font-mono font-bold text-white">
              {formatDuration(Number(data.evenSpeedTotalTimeSec ?? 0))}
            </p>
          </div>
          <div className="rounded-lg bg-card p-2">
            <p className="text-[10px] text-muted-foreground">Saved</p>
            <p className="font-mono font-bold text-primary">
              {saved > 0 ? `+${saved.toFixed(1)}s` : `${saved.toFixed(1)}s`}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // 9. Bonk ODE Reserve Card
  if (toolName === "runBonkOdeSimulation" && data.found && !data.error) {
    return (
      <div className="my-2 space-y-2 rounded-2xl border border-warning/35 bg-surface/95 p-3.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-warning">
            <Flame className="h-3.5 w-3.5" />
            Bonk ODE · {String(data.activityTitle ?? "")}
          </span>
          <Badge variant="warning">
            {data.predictedBonkMinute !== null && data.predictedBonkMinute !== undefined
              ? `${data.predictedBonkMinute} min`
              : ">180 min"}
          </Badge>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
          <div className="rounded-lg bg-card p-2">
            <p className="text-muted-foreground">Glycogen</p>
            <p className="font-mono font-bold text-amber-300">
              {data.minGlycogenPct != null ? `${String(data.minGlycogenPct)}%` : "—"}
            </p>
          </div>
          <div className="rounded-lg bg-card p-2">
            <p className="text-muted-foreground">Aerobic W&apos;</p>
            <p className="font-mono font-bold text-emerald-300">
              {data.minAerobicPct != null ? `${String(data.minAerobicPct)}%` : "—"}
            </p>
          </div>
          <div className="rounded-lg bg-card p-2">
            <p className="text-muted-foreground">CNS</p>
            <p className="font-mono font-bold text-sky-300">
              {data.minCnsPct != null ? `${String(data.minCnsPct)}%` : "—"}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // 10. Lyapunov & GNSS Integrity Audit Card
  if (toolName === "runLyapunovAndIntegrityAudit" && data.found) {
    const integrity = (data.integrity ?? {}) as { score?: number; status?: string };
    const lyap = (data.lyapunov ?? {}) as { lambdaMax?: number | null; status?: string };
    const nominal = integrity.status === "NOMINAL";
    return (
      <div className="my-2 grid grid-cols-2 gap-2 rounded-2xl border border-border-strong bg-surface/95 p-3.5 text-xs">
        <div className="rounded-xl bg-card p-2.5">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-muted-foreground">
            {nominal ? (
              <ShieldCheck className="h-3.5 w-3.5 text-accent" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5 text-warning" />
            )}
            GNSS Integrity
          </div>
          <p className="mt-1 font-display text-lg font-bold text-white">
            {integrity.score ?? "—"}% · {integrity.status ?? ""}
          </p>
        </div>
        <div className="rounded-xl bg-card p-2.5">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-muted-foreground">
            <Activity className="h-3.5 w-3.5 text-sky-400" />
            Lyapunov λmax
          </div>
          <p className="mt-1 font-display text-lg font-bold text-white">
            {typeof lyap.lambdaMax === "number" ? lyap.lambdaMax.toFixed(3) : "—"} · {lyap.status ?? ""}
          </p>
        </div>
      </div>
    );
  }

  // 11. Zero-Knowledge Merkle Proof Card
  if (toolName === "generateZkWorkoutProof" && data.found) {
    const claims = (data.claims ?? {}) as { distanceBandKm?: string; dateWindow?: string };
    return (
      <div className="my-2 space-y-1.5 rounded-2xl border border-accent/40 bg-surface/95 p-3.5 text-xs">
        <span className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-accent">
          <Lock className="h-3.5 w-3.5" />
          ZK Merkle Proof Generated ({String(data.leafCount ?? 0)} leaves)
        </span>
        <p className="truncate font-mono text-[10px] text-slate-400">
          Root: {String(data.merkleRoot ?? "")}
        </p>
        <p className="text-[11px] text-muted-foreground">
          {[claims.distanceBandKm, claims.dateWindow, "zero GPS coordinates exposed"]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
    );
  }

  // 12. UI Orchestration Launcher Pill
  if (toolName === "dispatchUiAction" && data.clientAction) {
    const action = data.clientAction as { targetPath?: string; label?: string };
    if (isSafeInternalPath(action.targetPath)) {
      return (
        <Link
          href={action.targetPath}
          className="my-2 inline-flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/15 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-primary/25"
        >
          <Rocket className="h-3.5 w-3.5 text-primary" />
          Launch {action.label || "View"}
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      );
    }
  }

  // Fallback compact badge
  return (
    <div className="inline-flex items-center gap-1.5 rounded-lg border border-info/30 bg-info/10 px-2.5 py-1 text-[11px] text-sky-300">
      <Wrench className="h-3 w-3" />
      Analyzed via <code>{toolName}</code>
    </div>
  );
}

function AgentConfirmGateCard({ summary, token }: { summary: string; token: string }) {
  const [state, setState] = React.useState<"idle" | "busy" | "done" | "cancelled" | "expired">("idle");
  const [resultMsg, setResultMsg] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleConfirm = async () => {
    if (inFlightRef.current || state !== "idle") return;
    inFlightRef.current = true;
    setState("busy");
    try {
      const res = await fetch("/api/ai/actions/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const body = await res.json().catch(() => ({}));
      if (!mountedRef.current) return;
      if (!res.ok) {
        const msg = String(body.error || "Action failed.");
        if (res.status === 410 || /expired|invalid token/i.test(msg)) {
          setState("expired");
          setResultMsg(msg);
          toast.error("Confirmation token expired — ask Mission AI to prepare a new one.");
        } else {
          toast.error(msg);
          setState("idle");
        }
        return;
      }
      setResultMsg(body.summary || "Action executed.");
      setState("done");
      toast.success(body.summary || "Confirmed & executed.");
    } catch {
      if (!mountedRef.current) return;
      toast.error("Network error while executing action.");
      setState("idle");
    } finally {
      inFlightRef.current = false;
    }
  };

  if (state === "done") {
    return (
      <div className="my-2 flex items-center gap-2 rounded-2xl border border-accent/40 bg-accent/10 px-3.5 py-2.5 text-xs text-emerald-200">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-accent" />
        <span>{resultMsg}</span>
      </div>
    );
  }

  if (state === "cancelled") {
    return (
      <div className="my-2 rounded-2xl border border-border bg-surface px-3.5 py-2 text-xs text-muted-foreground">
        Action cancelled — nothing was changed.
      </div>
    );
  }

  if (state === "expired") {
    return (
      <div className="my-2 rounded-2xl border border-warning/40 bg-warning/10 px-3.5 py-2 text-xs text-amber-200">
        {resultMsg || "This confirmation token expired."} Ask Mission AI again to confirm.
      </div>
    );
  }

  return (
    <div className="my-2 space-y-2.5 rounded-2xl border border-destructive/45 bg-destructive/10 p-3.5 text-xs">
      <div className="flex items-start gap-2 text-rose-100">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
        <div>
          <p className="font-bold uppercase tracking-wider text-rose-300">
            Confirmation Required
          </p>
          <p className="mt-0.5">{summary}</p>
        </div>
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="destructive"
          disabled={state === "busy"}
          onClick={() => void handleConfirm()}
        >
          {state === "busy" ? "Executing…" : "Confirm & Execute"}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={state === "busy"}
          onClick={() => setState("cancelled")}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}
