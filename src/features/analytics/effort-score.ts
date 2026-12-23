import { eachDayOfInterval, format, subDays } from "date-fns";
import type { ActivitySplit, ActivitySummary } from "@/types/domain";

/**
 * Computes a calibrated Strava-style **Relative Effort** score across all sports
 * so pairing a Mi Band 3 / HR strap does not break longitudinal comparisons.
 *
 * Provenance:
 * - HR/TRIMP available -> scaled from Banister TRIMP (exact measured cardiovascular load)
 * - RPE available -> Foster session-RPE proxy
 * - Otherwise -> conservative sport + duration + elevation proxy
 */
export function computeRelativeEffort(activity: {
  movingTimeSec: number;
  distanceMeters?: number;
  elevationGainM: number;
  sportType: ActivitySummary["sportType"];
  trimpLoad?: number | null;
  rpe?: number | null;
}): { score: number; label: "Easy" | "Moderate" | "Hard" | "Peak"; method: "TRIMP" | "RPE" | "Estimated" } {
  const mins = Math.max(0, activity.movingTimeSec / 60);
  let score = 0;
  let method: "TRIMP" | "RPE" | "Estimated" = "Estimated";

  if (activity.trimpLoad !== null && activity.trimpLoad !== undefined && Number.isFinite(activity.trimpLoad) && activity.trimpLoad >= 0) {
    // Calibrated so a 45-min Zone 2-3 run sits around ~45–60
    score = Math.round(activity.trimpLoad * 0.92);
    method = "TRIMP";
  } else if (activity.rpe && activity.rpe >= 1) {
    score = Math.round(mins * activity.rpe * 0.16);
    method = "RPE";
  } else {
    const sportMult =
      activity.sportType === "running"
        ? 1.05
        : activity.sportType === "cycling"
          ? 0.85
          : activity.sportType === "hiking"
            ? 0.8
            : 0.55;
    const elevBonus = Math.min(25, activity.elevationGainM * 0.06);
    score = Math.round(mins * sportMult + elevBonus);
  }

  score = Math.max(0, Math.min(300, score));
  const label =
    score >= 90 ? "Peak" : score >= 55 ? "Hard" : score >= 25 ? "Moderate" : "Easy";

  return { score, label, method };
}

function utcDayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Computes a Strava-style **Fitness Score** curve over the past N days using
 * the proper exponential impulse-response constant `1 - exp(-1/tau)` (tau=42d).
 */
export function computeFitnessScoreSeries(
  activities: ActivitySummary[],
  days = 60,
  now = new Date()
): {
  series: Array<{ date: string; label: string; fitnessScore: number; effort: number }>;
  currentScore: number;
  delta7d: number;
} {
  const dailyEffort = new Map<string, number>();
  for (const act of activities) {
    if (act.status === "discarded" || act.status === "recording") continue;
    const dt = new Date(act.startedAt);
    if (Number.isNaN(dt.getTime())) continue;
    const key = utcDayKey(dt);
    const effort = computeRelativeEffort(act).score;
    dailyEffort.set(key, (dailyEffort.get(key) ?? 0) + effort);
  }

  const k = 1 - Math.exp(-1 / 42);
  let fitness = 0;
  const simDays = days + 84;
  const out: Array<{ date: string; label: string; fitnessScore: number; effort: number }> = [];

  for (let i = simDays - 1; i >= 0; i--) {
    const d = subDays(now, i);
    const key = utcDayKey(d);
    const effort = dailyEffort.get(key) ?? 0;
    fitness = fitness + (effort - fitness) * k;
    if (i < days) {
      out.push({
        date: key,
        label: format(d, "MMM d"),
        fitnessScore: Number(fitness.toFixed(1)),
        effort,
      });
    }
  }

  const currentScore = out[out.length - 1]?.fitnessScore ?? 0;
  const weekAgoScore = out[Math.max(0, out.length - 8)]?.fitnessScore ?? 0;

  return {
    series: out,
    currentScore,
    delta7d: Number((currentScore - weekAgoScore).toFixed(1)),
  };
}

/**
 * Builds a 12-week (84-day) GitHub/Strava-style training consistency heatmap matrix.
 */
export function buildTrainingHeatmap(
  activities: ActivitySummary[],
  weeks = 12,
  now = new Date()
): Array<{
  date: string;
  count: number;
  distanceMeters: number;
  effort: number;
  level: 0 | 1 | 2 | 3 | 4;
}> {
  const start = subDays(now, weeks * 7 - 1);
  const days = eachDayOfInterval({ start, end: now });
  const map = new Map<string, { count: number; distanceMeters: number; effort: number }>();

  for (const act of activities) {
    if (act.status === "discarded" || act.status === "recording") continue;
    const dt = new Date(act.startedAt);
    if (Number.isNaN(dt.getTime())) continue;
    const key = utcDayKey(dt);
    const cur = map.get(key) ?? { count: 0, distanceMeters: 0, effort: 0 };
    cur.count += 1;
    cur.distanceMeters += act.distanceMeters;
    cur.effort += computeRelativeEffort(act).score;
    map.set(key, cur);
  }

  return days.map((d) => {
    const key = utcDayKey(d);
    const cell = map.get(key) ?? { count: 0, distanceMeters: 0, effort: 0 };
    const level: 0 | 1 | 2 | 3 | 4 =
      cell.effort === 0
        ? 0
        : cell.effort < 25
          ? 1
          : cell.effort < 50
            ? 2
            : cell.effort < 80
              ? 3
              : 4;
    return { date: key, ...cell, level };
  });
}

/**
 * Computes pacing consistency score (0-100) from coefficient of variation of full splits.
 */
export function computePacingConsistency(splits: ActivitySplit[]): number | null {
  const full = splits
    .filter((s) => s.distanceMeters >= 800 && s.avgPaceSecPerKm && s.avgPaceSecPerKm > 0)
    .map((s) => s.avgPaceSecPerKm!);
  if (full.length < 2) return null;
  const mean = full.reduce((s, v) => s + v, 0) / full.length;
  if (mean <= 0) return null;
  const variance = full.reduce((s, v) => s + (v - mean) ** 2, 0) / full.length;
  const cvPct = (Math.sqrt(variance) / mean) * 100;
  return Math.max(0, Math.min(100, Math.round(100 - cvPct * 4)));
}
