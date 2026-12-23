import { format, subDays } from "date-fns";
import { haversineDistanceMeters } from "@/features/gps/engine";
import type { ActivitySummary, GpsPoint } from "@/types/domain";

export interface HrZoneDistribution {
  z1: number; // <60% max HR (recovery)
  z2: number; // 60-70% (aerobic base)
  z3: number; // 70-80% (tempo)
  z4: number; // 80-90% (threshold)
  z5: number; // >=90% (VO2max)
}

export interface FitnessFatiguePoint {
  date: string;
  label: string;
  dailyLoad: number;
  ctl: number; // 42-day Chronic Training Load (Fitness)
  atl: number; // 7-day Acute Training Load (Fatigue)
  tsb: number; // Form = CTL - ATL
}

/**
 * Minetti-inspired metabolic cost ratio for grade-adjusted pace (GAP).
 * Clamps grade to [-0.30, +0.30] to avoid noisy GPS elevation blowups.
 */
export function minettiEnergyCostFactor(gradeDecimal: number): number {
  const i = Math.max(-0.3, Math.min(0.3, gradeDecimal));
  const cost =
    155.4 * Math.pow(i, 5) -
    30.4 * Math.pow(i, 4) -
    43.3 * Math.pow(i, 3) +
    46.3 * Math.pow(i, 2) +
    19.5 * i +
    3.6;
  return cost / 3.6; // Normalized to flat ground = 1.0
}

/**
 * Computes Grade-Adjusted Pace (sec/km) from accepted GPS points when altitude exists.
 * Returns null if altitude coverage is insufficient.
 */
export function computeGradeAdjustedPace(points: GpsPoint[]): number | null {
  const accepted = points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
  const withAlt = accepted.filter((p) => p.altitudeM !== null);
  if (accepted.length < 3 || withAlt.length / accepted.length < 0.5) {
    return null;
  }

  let equivMeters = 0;
  let totalTimeSec = 0;

  // Apply simple 3-point moving average to altitude to suppress single-fix GPS vertical jitter
  const smoothedAlt: Array<number | null> = accepted.map((pt, idx) => {
    if (pt.altitudeM === null) return null;
    const vals = [pt.altitudeM];
    const prev = accepted[idx - 1];
    const next = accepted[idx + 1];
    if (prev && prev.segmentIndex === pt.segmentIndex && prev.altitudeM !== null) {
      vals.push(prev.altitudeM);
    }
    if (next && next.segmentIndex === pt.segmentIndex && next.altitudeM !== null) {
      vals.push(next.altitudeM);
    }
    return vals.reduce((s, v) => s + v, 0) / vals.length;
  });

  for (let i = 1; i < accepted.length; i++) {
    const prev = accepted[i - 1];
    const curr = accepted[i];
    if (curr.segmentIndex !== prev.segmentIndex) continue;

    const dtSec = (curr.timestampMs - prev.timestampMs) / 1000;
    if (dtSec <= 0 || dtSec > 60) continue;

    const dist = haversineDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng);
    if (dist < 1) continue;

    const aPrev = smoothedAlt[i - 1];
    const aCurr = smoothedAlt[i];
    const rawDAlt = aPrev !== null && aCurr !== null ? aCurr - aPrev : 0;
    // Deadband of 1m per step suppresses flat-ground elevation noise
    const dAlt = Math.abs(rawDAlt) < 1 ? 0 : rawDAlt;
    const grade = dist > 10 ? dAlt / dist : 0;
    const factor = minettiEnergyCostFactor(grade);
    equivMeters += dist * Math.max(0.55, Math.min(2.8, factor));
    totalTimeSec += dtSec;
  }

  if (equivMeters < 100 || totalTimeSec < 30) return null;
  return Number((totalTimeSec / (equivMeters / 1000)).toFixed(1));
}

/**
 * Returns the 1-indexed HR zone (1..5) for a BPM value given athlete's max HR.
 */
export function getHeartRateZone(bpm: number, maxHr = 190): 1 | 2 | 3 | 4 | 5 {
  const pct = bpm / Math.max(120, maxHr);
  if (pct < 0.6) return 1;
  if (pct < 0.7) return 2;
  if (pct < 0.8) return 3;
  if (pct < 0.9) return 4;
  return 5;
}

/**
 * Computes seconds spent in each HR zone (Z1-Z5) and Banister TRIMP training load.
 * Uses measured HR values strictly; returns null if HR was not recorded.
 */
export function computeHeartRateMetrics(
  points: GpsPoint[],
  options: { maxHr?: number; restingHr?: number } = {}
): {
  zones: HrZoneDistribution;
  trimpLoad: number;
  cardiacDriftPct: number | null;
  aerobicEfficiency: number | null;
} | null {
  const accepted = points
    .filter(
      (p): p is GpsPoint & { heartRate: number } =>
        !p.isFilteredOut && p.heartRate !== null && p.heartRate >= 35 && p.heartRate <= 240
    )
    .sort((a, b) => a.seq - b.seq);
  if (accepted.length < 3) return null;

  const maxHr = options.maxHr ?? 190;
  const restingHr = Math.min(options.restingHr ?? 60, maxHr - 30);
  const zones: HrZoneDistribution = { z1: 0, z2: 0, z3: 0, z4: 0, z5: 0 };
  let trimp = 0;

  interface HrSegment {
    dtSec: number;
    dist: number;
    avgBpm: number;
  }
  const segments: HrSegment[] = [];
  let totalValidTimeSec = 0;

  for (let i = 1; i < accepted.length; i++) {
    const prev = accepted[i - 1];
    const curr = accepted[i];
    if (curr.segmentIndex !== prev.segmentIndex) continue;

    const dtSec = Math.max(0, (curr.timestampMs - prev.timestampMs) / 1000);
    if (dtSec <= 0 || dtSec > 60) continue;

    const avgBpm = (prev.heartRate + curr.heartRate) / 2;
    const zone = getHeartRateZone(avgBpm, maxHr);
    zones[`z${zone}`] += Math.round(dtSec);

    const hrr = Math.max(0, Math.min(1, (avgBpm - restingHr) / Math.max(30, maxHr - restingHr)));
    trimp += (dtSec / 60) * hrr * 0.64 * Math.exp(1.92 * hrr);

    const dist = haversineDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng);
    segments.push({ dtSec, dist, avgBpm });
    totalValidTimeSec += dtSec;
  }

  // Split cardiac drift halves by elapsed active time (not raw point index)
  const halfTimeSec = totalValidTimeSec / 2;
  let elapsed = 0;
  let firstDist = 0,
    firstTime = 0,
    firstHrWeighted = 0;
  let secondDist = 0,
    secondTime = 0,
    secondHrWeighted = 0;

  for (const seg of segments) {
    if (elapsed + seg.dtSec / 2 <= halfTimeSec) {
      firstDist += seg.dist;
      firstTime += seg.dtSec;
      firstHrWeighted += seg.avgBpm * seg.dtSec;
    } else {
      secondDist += seg.dist;
      secondTime += seg.dtSec;
      secondHrWeighted += seg.avgBpm * seg.dtSec;
    }
    elapsed += seg.dtSec;
  }

  let cardiacDriftPct: number | null = null;
  let aerobicEfficiency: number | null = null;

  if (firstTime > 60 && secondTime > 60 && firstHrWeighted > 0 && secondHrWeighted > 0) {
    const ef1 = (firstDist / firstTime) * 60 / (firstHrWeighted / firstTime); // m/min per bpm
    const ef2 = (secondDist / secondTime) * 60 / (secondHrWeighted / secondTime);
    if (ef1 > 0.1) {
      cardiacDriftPct = Number((((ef1 - ef2) / ef1) * 100).toFixed(1));
      aerobicEfficiency = Number(((ef1 + ef2) / 2).toFixed(3));
    }
  }

  return {
    zones,
    trimpLoad: Number(trimp.toFixed(1)),
    cardiacDriftPct,
    aerobicEfficiency,
  };
}

/**
 * Computes daily training load (Banister TRIMP when HR exists, otherwise duration/RPE proxy)
 * and rolls forward CTL (42-day), ATL (7-day), TSB (Form), and ACWR (Injury Risk).
 */
export function computeFitnessFatigueSeries(
  activities: Array<
    Pick<ActivitySummary, "startedAt" | "movingTimeSec" | "distanceMeters" | "sportType"> & {
      status?: ActivitySummary["status"];
      trimpLoad?: number | null;
      rpe?: number | null;
    }
  >,
  days = 42,
  now = new Date()
): {
  series: FitnessFatiguePoint[];
  currentCtl: number;
  currentAtl: number;
  currentTsb: number;
  acwr: number | null;
  riskStatus: "low_load" | "optimal" | "caution" | "high_risk";
} {
  const dailyMap = new Map<string, number>();

  for (const act of activities) {
    if (act.status === "discarded" || act.status === "recording") continue;
    const dt = new Date(act.startedAt);
    if (Number.isNaN(dt.getTime())) continue;
    const key = dt.toISOString().slice(0, 10);

    let load: number;
    if (act.trimpLoad !== null && act.trimpLoad !== undefined && act.trimpLoad >= 0) {
      load = act.trimpLoad;
    } else if (act.rpe && act.rpe >= 1) {
      // Session-RPE Foster method (minutes × RPE × 0.18 scaled to TRIMP range)
      load = (act.movingTimeSec / 60) * act.rpe * 0.18;
    } else {
      // Distance + duration conservative intensity factor
      const sportFactor =
        act.sportType === "running"
          ? 1.15
          : act.sportType === "cycling"
            ? 0.9
            : act.sportType === "hiking"
              ? 0.85
              : 0.6;
      load = (act.movingTimeSec / 60) * sportFactor;
    }

    dailyMap.set(key, (dailyMap.get(key) ?? 0) + load);
  }

  // Warm up 84 days (2× tau) and use the exact Banister impulse-response constants
  // matching computeFitnessScoreSeries (1 - exp(-1/tau)).
  const totalSimDays = days + 84;
  const kCtl = 1 - Math.exp(-1 / 42);
  const kAtl = 1 - Math.exp(-1 / 7);
  let ctl = 0;
  let atl = 0;
  const fullSeries: FitnessFatiguePoint[] = [];

  for (let i = totalSimDays - 1; i >= 0; i--) {
    const d = subDays(now, i);
    const key = d.toISOString().slice(0, 10);
    const dailyLoad = Number((dailyMap.get(key) ?? 0).toFixed(1));
    ctl = ctl + (dailyLoad - ctl) * kCtl;
    atl = atl + (dailyLoad - atl) * kAtl;
    const tsb = ctl - atl;

    if (i < days) {
      fullSeries.push({
        date: key,
        label: format(d, "MMM d"),
        dailyLoad,
        ctl: Number(ctl.toFixed(1)),
        atl: Number(atl.toFixed(1)),
        tsb: Number(tsb.toFixed(1)),
      });
    }
  }

  const latest = fullSeries[fullSeries.length - 1] ?? { ctl: 0, atl: 0, tsb: 0 };
  const acwr = latest.ctl >= 5 ? Number((latest.atl / latest.ctl).toFixed(2)) : null;

  let riskStatus: "low_load" | "optimal" | "caution" | "high_risk" = "optimal";
  if (acwr === null || acwr < 0.8) riskStatus = "low_load";
  else if (acwr <= 1.3) riskStatus = "optimal";
  else if (acwr <= 1.5) riskStatus = "caution";
  else riskStatus = "high_risk";

  return {
    series: fullSeries,
    currentCtl: latest.ctl,
    currentAtl: latest.atl,
    currentTsb: latest.tsb,
    acwr,
    riskStatus,
  };
}
