import {
  format,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
  subMonths,
  subQuarters,
  subWeeks,
  subYears,
} from "date-fns";
import type { ActivitySummary, AnalyticsPeriodSummary, SportType } from "@/types/domain";

export type AnalyticsGranularity = "weekly" | "monthly" | "quarterly" | "yearly";

const SPORTS: SportType[] = ["running", "walking", "hiking", "cycling"];

function emptySportBuckets(): AnalyticsPeriodSummary["bySport"] {
  return {
    running: { count: 0, distanceMeters: 0, durationSec: 0, avgPaceSecPerKm: null },
    walking: { count: 0, distanceMeters: 0, durationSec: 0, avgPaceSecPerKm: null },
    hiking: { count: 0, distanceMeters: 0, durationSec: 0, avgPaceSecPerKm: null },
    cycling: { count: 0, distanceMeters: 0, durationSec: 0, avgPaceSecPerKm: null },
  };
}

export function bucketStart(date: Date, granularity: AnalyticsGranularity): Date {
  switch (granularity) {
    case "weekly":
      return startOfWeek(date, { weekStartsOn: 1 });
    case "monthly":
      return startOfMonth(date);
    case "quarterly":
      return startOfQuarter(date);
    case "yearly":
      return startOfYear(date);
  }
}

function periodKey(date: Date, granularity: AnalyticsGranularity): string {
  switch (granularity) {
    case "weekly":
      return format(date, "yyyy-'W'II");
    case "monthly":
      return format(date, "yyyy-MM");
    case "quarterly":
      return `${date.getFullYear()}-Q${Math.floor(date.getMonth() / 3) + 1}`;
    case "yearly":
      return format(date, "yyyy");
  }
}

function periodLabel(date: Date, granularity: AnalyticsGranularity): string {
  switch (granularity) {
    case "weekly":
      return format(date, "MMM d");
    case "monthly":
      return format(date, "MMM yyyy");
    case "quarterly":
      return `Q${Math.floor(date.getMonth() / 3) + 1} ${date.getFullYear()}`;
    case "yearly":
      return format(date, "yyyy");
  }
}

/**
 * Aggregates real activity rows into time-series buckets for weekly, monthly,
 * quarterly, and yearly dashboards. Zero synthetic padding values.
 */
export function buildAnalyticsSeries(
  activities: ActivitySummary[],
  granularity: AnalyticsGranularity,
  periodsCount = 8,
  now = new Date()
): AnalyticsPeriodSummary[] {
  const buckets = new Map<string, AnalyticsPeriodSummary>();
  const currentStart = bucketStart(now, granularity);

  for (let i = periodsCount - 1; i >= 0; i--) {
    let start: Date;
    switch (granularity) {
      case "weekly":
        start = subWeeks(currentStart, i);
        break;
      case "monthly":
        start = subMonths(currentStart, i);
        break;
      case "quarterly":
        start = subQuarters(currentStart, i);
        break;
      case "yearly":
        start = subYears(currentStart, i);
        break;
    }
    const key = periodKey(start, granularity);
    buckets.set(key, {
      period: key,
      label: periodLabel(start, granularity),
      totalDistanceMeters: 0,
      totalDurationSec: 0,
      totalMovingTimeSec: 0,
      totalElevationGainM: 0,
      activityCount: 0,
      avgPaceSecPerKm: null,
      bySport: emptySportBuckets(),
    });
  }

  for (const act of activities) {
    if (act.status === "discarded") continue;
    const started = new Date(act.startedAt);
    if (Number.isNaN(started.getTime())) continue;
    const start = bucketStart(started, granularity);
    const key = periodKey(start, granularity);
    const bucket = buckets.get(key);
    if (!bucket) continue;

    bucket.activityCount += 1;
    bucket.totalDistanceMeters += act.distanceMeters;
    bucket.totalDurationSec += act.elapsedTimeSec;
    bucket.totalMovingTimeSec += act.movingTimeSec;
    bucket.totalElevationGainM += act.elevationGainM;

    const sb = bucket.bySport[act.sportType];
    sb.count += 1;
    sb.distanceMeters += act.distanceMeters;
    sb.durationSec += act.movingTimeSec;
  }

  // Compute exact weighted pace per period and sport
  for (const bucket of buckets.values()) {
    if (bucket.totalDistanceMeters > 50 && bucket.totalMovingTimeSec > 0) {
      bucket.avgPaceSecPerKm = Number(
        (bucket.totalMovingTimeSec / (bucket.totalDistanceMeters / 1000)).toFixed(1)
      );
    }
    for (const sport of SPORTS) {
      const sb = bucket.bySport[sport];
      if (sb.distanceMeters > 50 && sb.durationSec > 0) {
        sb.avgPaceSecPerKm = Number((sb.durationSec / (sb.distanceMeters / 1000)).toFixed(1));
      }
    }
  }

  return Array.from(buckets.values());
}

/**
 * Computes training consistency score (current week streak & active days in last 28 days).
 */
export function computeConsistency(
  activities: ActivitySummary[],
  now = new Date()
): {
  activeDaysLast28: number;
  consistencyPct: number;
  currentWeekStreak: number;
  totalSessionsLast28: number;
} {
  const valid = activities.filter((a) => a.status !== "discarded");
  const dayMs = 86_400_000;
  const cutoff28 = now.getTime() - 28 * dayMs;
  const activeDayKeys = new Set<string>();
  let totalSessionsLast28 = 0;

  const activeWeekKeys = new Set<string>();

  for (const act of valid) {
    const d = new Date(act.startedAt);
    if (Number.isNaN(d.getTime())) continue;
    activeWeekKeys.add(periodKey(startOfWeek(d, { weekStartsOn: 1 }), "weekly"));
    if (d.getTime() >= cutoff28 && d.getTime() <= now.getTime() + dayMs) {
      activeDayKeys.add(format(d, "yyyy-MM-dd"));
      totalSessionsLast28 += 1;
    }
  }

  let streak = 0;
  const thisWeek = startOfWeek(now, { weekStartsOn: 1 });
  for (let w = 0; w < 52; w++) {
    const checkKey = periodKey(subWeeks(thisWeek, w), "weekly");
    if (activeWeekKeys.has(checkKey)) {
      streak += 1;
    } else if (w > 0) {
      // Allow current week to be in progress without breaking prior streak
      break;
    }
  }

  return {
    activeDaysLast28: activeDayKeys.size,
    consistencyPct: Math.round((activeDayKeys.size / 28) * 100),
    currentWeekStreak: streak,
    totalSessionsLast28,
  };
}

/**
 * Compares walking vs running volume and pacing from real recorded sessions.
 */
export function compareWalkingVsRunning(activities: ActivitySummary[]) {
  const summarize = (sport: "walking" | "running") => {
    const items = activities.filter((a) => a.sportType === sport && a.status !== "discarded");
    const distanceMeters = items.reduce((s, a) => s + a.distanceMeters, 0);
    const movingTimeSec = items.reduce((s, a) => s + a.movingTimeSec, 0);
    const elevationGainM = items.reduce((s, a) => s + a.elevationGainM, 0);
    const avgPaceSecPerKm =
      distanceMeters > 50 && movingTimeSec > 0
        ? movingTimeSec / (distanceMeters / 1000)
        : null;
    return {
      sport,
      count: items.length,
      distanceMeters,
      movingTimeSec,
      elevationGainM,
      avgPaceSecPerKm,
    };
  };

  return {
    walking: summarize("walking"),
    running: summarize("running"),
  };
}
