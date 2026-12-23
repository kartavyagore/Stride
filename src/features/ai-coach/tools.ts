import { startOfMonth, startOfWeek, startOfYear, subMonths, subWeeks, subYears } from "date-fns";
import { tool } from "ai";
import { z } from "zod";
import {
  buildAnalyticsSeries,
  compareWalkingVsRunning,
  computeConsistency,
} from "@/features/analytics/engine";
import { computeFitnessScoreSeries } from "@/features/analytics/effort-score";
import { computeFitnessFatigueSeries } from "@/features/analytics/sports-science";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  getActivityDetail,
  listAllUserActivities,
  listPersonalRecords,
  listUserActivities,
} from "@/services/activities";

const KM_PER_MI = 1.609344;
const M_PER_FT = 0.3048;

/**
 * Builds the 11 database-grounded structured tools for STRIDE AI Coach.
 * Every tool strictly scopes queries to the authenticated `userId`.
 */
export function buildCoachTools(userId: string) {
  return {
    getActivityHistory: tool({
      description:
        "Fetch the authenticated user's real activity history from the database, optionally filtered by sport type or date range.",
      inputSchema: z.object({
        sportType: z.enum(["running", "walking", "hiking", "cycling"]).optional(),
        limit: z.number().int().min(1).max(50).default(15),
      }),
      execute: async ({ sportType, limit }) => {
        const activities = await listUserActivities(userId, { sportType, limit });
        return {
          provenance: "calculated_from_gps_db",
          count: activities.length,
          activities: activities.map((a) => ({
            id: a.id,
            title: a.title,
            sportType: a.sportType,
            startedAt: a.startedAt,
            distanceKm: Number((a.distanceMeters / 1000).toFixed(2)),
            movingTimeSec: a.movingTimeSec,
            elapsedTimeSec: a.elapsedTimeSec,
            avgPaceSecPerKm: a.avgPaceSecPerKm,
            elevationGainM: a.elevationGainM,
            avgHeartRateMeasured: a.avgHeartRate,
            estimatedCalories: a.estimatedCalories,
            gpsQualityScore: a.gpsQualityScore,
            missingDataNotes: a.missingDataNotes,
          })),
        };
      },
    }),

    getActivityDetails: tool({
      description:
        "Retrieve full details, splits, GPS quality score, and missing-data diagnostics for a specific activity by ID.",
      inputSchema: z.object({
        activityId: z.string().uuid(),
      }),
      execute: async ({ activityId }) => {
        const detail = await getActivityDetail(activityId, userId);
        if (!detail || detail.userId !== userId) {
          return { found: false, message: "Activity not found or not accessible." };
        }
        return {
          found: true,
          provenance: {
            heartRate: detail.avgHeartRate ? "measured" : "unavailable",
            altitude: detail.minAltitudeM !== null ? "measured" : "unavailable",
            distanceAndPace: "calculated",
            calories: detail.estimatedCalories ? "estimated_met" : "unavailable",
          },
          activity: {
            id: detail.id,
            title: detail.title,
            sportType: detail.sportType,
            startedAt: detail.startedAt,
            distanceKm: Number((detail.distanceMeters / 1000).toFixed(2)),
            movingTimeSec: detail.movingTimeSec,
            pausedTimeSec: detail.pausedTimeSec,
            avgPaceSecPerKm: detail.avgPaceSecPerKm,
            bestPaceSecPerKm: detail.bestPaceSecPerKm,
            elevationGainM: detail.elevationGainM,
            elevationLossM: detail.elevationLossM,
            avgHeartRate: detail.avgHeartRate,
            maxHeartRate: detail.maxHeartRate,
            estimatedCalories: detail.estimatedCalories,
            gpsQualityScore: detail.gpsQualityScore,
            filteredPointCount: detail.filteredPointCount,
            pointCount: detail.pointCount,
            missingDataNotes: detail.missingDataNotes,
            splits: detail.splits,
          },
        };
      },
    }),

    getWeeklyStatistics: tool({
      description:
        "Aggregate the user's weekly fitness statistics (distance, duration, pace, sport breakdown) over recent weeks.",
      inputSchema: z.object({
        weeks: z.number().int().min(1).max(16).default(4),
      }),
      execute: async ({ weeks }) => {
        const fromIso = subWeeks(startOfWeek(new Date(), { weekStartsOn: 1 }), weeks + 4).toISOString();
        const activities = await listAllUserActivities(userId, { fromIso });
        const series = buildAnalyticsSeries(activities, "weekly", weeks);
        const consistency = computeConsistency(activities);
        return {
          provenance: "calculated_from_gps_db",
          weeks: series,
          consistency,
        };
      },
    }),

    getMonthlyStatistics: tool({
      description:
        "Aggregate the user's monthly fitness statistics (distance, pace, elevation, activity frequency) over recent months.",
      inputSchema: z.object({
        months: z.number().int().min(1).max(12).default(6),
      }),
      execute: async ({ months }) => {
        const fromIso = subMonths(startOfMonth(new Date()), months).toISOString();
        const activities = await listAllUserActivities(userId, { fromIso });
        const series = buildAnalyticsSeries(activities, "monthly", months);
        const walkVsRun = compareWalkingVsRunning(activities);
        return {
          provenance: "calculated_from_gps_db",
          months: series,
          walkingVsRunning: walkVsRun,
        };
      },
    }),

    compareActivities: tool({
      description:
        "Compare two recorded activities side-by-side (distance, pace, moving time, elevation, splits, and GPS quality).",
      inputSchema: z.object({
        activityIdA: z.string().uuid(),
        activityIdB: z.string().uuid(),
      }),
      execute: async ({ activityIdA, activityIdB }) => {
        const [a, b] = await Promise.all([
          getActivityDetail(activityIdA, userId),
          getActivityDetail(activityIdB, userId),
        ]);
        if (!a || !b || a.userId !== userId || b.userId !== userId) {
          return { found: false, message: "One or both activities could not be found." };
        }
        return {
          found: true,
          activityA: {
            id: a.id,
            title: a.title,
            sportType: a.sportType,
            date: a.startedAt,
            distanceKm: Number((a.distanceMeters / 1000).toFixed(2)),
            movingTimeSec: a.movingTimeSec,
            avgPaceSecPerKm: a.avgPaceSecPerKm,
            elevationGainM: a.elevationGainM,
            gpsQualityScore: a.gpsQualityScore,
          },
          activityB: {
            id: b.id,
            title: b.title,
            sportType: b.sportType,
            date: b.startedAt,
            distanceKm: Number((b.distanceMeters / 1000).toFixed(2)),
            movingTimeSec: b.movingTimeSec,
            avgPaceSecPerKm: b.avgPaceSecPerKm,
            elevationGainM: b.elevationGainM,
            gpsQualityScore: b.gpsQualityScore,
          },
          deltas: {
            distanceKmDiff: Number(((b.distanceMeters - a.distanceMeters) / 1000).toFixed(2)),
            paceSecPerKmDiff:
              a.avgPaceSecPerKm && b.avgPaceSecPerKm
                ? Number((b.avgPaceSecPerKm - a.avgPaceSecPerKm).toFixed(1))
                : null,
            elevationGainDiffM: Number((b.elevationGainM - a.elevationGainM).toFixed(1)),
          },
        };
      },
    }),

    getPersonalRecords: tool({
      description:
        "Retrieve all verified personal records stored for the user across running, walking, hiking, and cycling.",
      inputSchema: z.object({}),
      execute: async () => {
        const records = await listPersonalRecords(userId);
        return {
          provenance: "calculated_from_gps_db",
          count: records.length,
          records,
        };
      },
    }),

    getFitnessTrends: tool({
      description:
        "Analyze multi-period fitness trends, consistency streak, and walking vs running comparison from real activity history.",
      inputSchema: z.object({
        granularity: z.enum(["weekly", "monthly", "quarterly", "yearly"]).default("weekly"),
      }),
      execute: async ({ granularity }) => {
        const now = new Date();
        const fromIso =
          granularity === "yearly"
            ? subYears(startOfYear(now), 4).toISOString()
            : granularity === "quarterly"
              ? subMonths(startOfMonth(now), 15).toISOString()
              : granularity === "monthly"
                ? subMonths(startOfMonth(now), 7).toISOString()
                : subWeeks(startOfWeek(now, { weekStartsOn: 1 }), 10).toISOString();
        const activities = await listAllUserActivities(userId, { fromIso });
        return {
          provenance: "calculated_from_gps_db",
          totalActivities: activities.length,
          consistency: computeConsistency(activities),
          walkingVsRunning: compareWalkingVsRunning(activities),
          series: buildAnalyticsSeries(
            activities,
            granularity,
            granularity === "weekly" ? 8 : granularity === "monthly" ? 6 : 4
          ),
        };
      },
    }),

    generateTrainingPlan: tool({
      description:
        "Compute the athlete's real recent weekly baseline volume and pacing to ground an estimated personalized training plan.",
      inputSchema: z.object({
        goal: z.string().min(3).max(200),
        daysPerWeek: z.number().int().min(2).max(6).default(4),
        weeks: z.number().int().min(1).max(12).default(4),
      }),
      execute: async ({ goal, daysPerWeek, weeks }) => {
        const fourWeeksAgoIso = subWeeks(new Date(), 4).toISOString();
        const activities = await listAllUserActivities(userId, { fromIso: fourWeeksAgoIso });
        const weekly = buildAnalyticsSeries(activities, "weekly", 4);
        const avgWeeklyKm =
          weekly.reduce((s, w) => s + w.totalDistanceMeters / 1000, 0) /
          Math.max(1, weekly.length);
        const runItems = activities.filter(
          (a) => a.sportType === "running" && a.distanceMeters >= 50 && a.movingTimeSec > 0
        );
        const totalRunDist = runItems.reduce((s, a) => s + a.distanceMeters, 0);
        const totalRunTime = runItems.reduce((s, a) => s + a.movingTimeSec, 0);
        const baselineRunPace =
          totalRunDist >= 50 && totalRunTime > 0
            ? Math.round(totalRunTime / (totalRunDist / 1000))
            : null;

        return {
          provenance: "baseline_calculated_plan_estimated",
          goal,
          daysPerWeek,
          weeks,
          baseline: {
            recent4WeekActivityCount: activities.length,
            avgWeeklyDistanceKm: Number(avgWeeklyKm.toFixed(2)),
            avgRunningPaceSecPerKm: baselineRunPace,
          },
          guidance:
            "Keep weekly distance progression <= 10% above baseline and explicitly mark suggested training paces and target durations as ESTIMATED.",
        };
      },
    }),

    getReadinessAndLoad: tool({
      description:
        "Retrieve morning readiness check-ins (sleep, resting HR, energy, soreness, mood), Mi Band 3 / Zepp Life daily steps/HR/sleep, Fitness Score, and CTL/ATL/TSB/ACWR training load.",
      inputSchema: z.object({}),
      execute: async () => {
        const supabase = await createSupabaseServerClient();
        // 42 displayed days + 84 warmup days = 126 days window
        const fromIso = subWeeks(new Date(), 19).toISOString();
        const activities = await listAllUserActivities(userId, { fromIso });
        const load = computeFitnessFatigueSeries(activities, 42);
        const fitness = computeFitnessScoreSeries(activities, 42);

        let latestCheckin = null;
        let latestBandHealth = null;
        if (supabase) {
          const [{ data: checkins, error: cErr }, { data: health, error: hErr }] = await Promise.all([
            supabase
              .from("readiness_checkins")
              .select("checkin_date, sleep_hours, resting_heart_rate, mood, soreness, energy")
              .eq("user_id", userId)
              .order("checkin_date", { ascending: false })
              .limit(1),
            supabase
              .from("health_metrics_daily")
              .select("metric_date, steps, active_calories, avg_heart_rate, min_heart_rate, max_heart_rate, deep_sleep_min, light_sleep_min")
              .eq("user_id", userId)
              .order("metric_date", { ascending: false })
              .limit(1),
          ]);
          if (cErr) console.error("[getReadinessAndLoad] checkins error:", cErr.message);
          if (hErr) console.error("[getReadinessAndLoad] health error:", hErr.message);
          latestCheckin = checkins?.[0] ?? null;
          latestBandHealth = health?.[0] ?? null;
        }

        return {
          provenance: "calculated_and_measured",
          fitnessScore: fitness.currentScore,
          fitnessDelta7d: fitness.delta7d,
          ctl: load.currentCtl,
          atl: load.currentAtl,
          tsb: load.currentTsb,
          acwr: load.acwr,
          riskStatus: load.riskStatus,
          latestCheckin,
          latestBandHealth,
        };
      },
    }),

    getGoalsProgress: tool({
      description:
        "Check all active custom weekly, monthly, and yearly fitness goals and their real progress percentage.",
      inputSchema: z.object({}),
      execute: async () => {
        const supabase = await createSupabaseServerClient();
        if (!supabase) return { goals: [] };
        const now = new Date();
        const yearStart = startOfYear(now);
        const weekStart = startOfWeek(now, { weekStartsOn: 1 });
        const monthStart = startOfMonth(now);
        const earliestMs = Math.min(yearStart.getTime(), weekStart.getTime(), monthStart.getTime());

        const [{ data: goals, error: goalsErr }, activities] = await Promise.all([
          supabase.from("user_goals").select("*").eq("user_id", userId).eq("is_active", true),
          listAllUserActivities(userId, { fromIso: new Date(earliestMs).toISOString() }),
        ]);
        if (goalsErr) {
          console.error("[getGoalsProgress] goals query error:", goalsErr.message);
          return { goals: [] };
        }

        return {
          goals: (goals ?? []).map((g) => {
            const startMs =
              g.period === "weekly"
                ? weekStart.getTime()
                : g.period === "monthly"
                  ? monthStart.getTime()
                  : yearStart.getTime();
            const matching = activities.filter(
              (a) =>
                a.status === "completed" &&
                (!g.sport_type || a.sportType === g.sport_type) &&
                Date.parse(a.startedAt) >= startMs
            );
            const unitLower = String(g.unit ?? "").toLowerCase().trim();
            let current = 0;
            if (g.goal_type === "distance") {
              const km = matching.reduce((s, a) => s + a.distanceMeters / 1000, 0);
              current = unitLower === "mi" || unitLower === "miles" ? km / KM_PER_MI : km;
            } else if (g.goal_type === "duration") {
              const min = matching.reduce((s, a) => s + a.movingTimeSec / 60, 0);
              current = unitLower === "hr" || unitLower === "hrs" || unitLower === "h" ? min / 60 : min;
            } else if (g.goal_type === "elevation") {
              const m = matching.reduce((s, a) => s + a.elevationGainM, 0);
              current = unitLower === "ft" || unitLower === "feet" ? m / M_PER_FT : m;
            } else {
              current = matching.length;
            }
            const target = Number(g.target_value);
            const progressPct =
              Number.isFinite(target) && target > 0
                ? Math.min(100, Math.round((current / target) * 100))
                : 0;
            return {
              id: g.id,
              title: g.title,
              period: g.period,
              targetValue: target,
              currentValue: Number(current.toFixed(1)),
              unit: g.unit,
              progressPct,
            };
          }),
        };
      },
    }),

    getGearStatus: tool({
      description: "Fetch the athlete's tracked shoes and bikes with mileage wear vs replacement threshold.",
      inputSchema: z.object({}),
      execute: async () => {
        const supabase = await createSupabaseServerClient();
        if (!supabase) return { gear: [] };
        const { data, error } = await supabase
          .from("gear_items")
          .select("id, name, brand, category, total_distance_meters, max_distance_meters, is_retired")
          .eq("user_id", userId)
          .eq("is_retired", false);
        if (error) {
          console.error("[getGearStatus] query error:", error.message);
          return { gear: [] };
        }
        return {
          gear: (data ?? []).map((g) => ({
            name: g.name,
            brand: g.brand,
            category: g.category,
            distanceKm: Number((Number(g.total_distance_meters) / 1000).toFixed(1)),
            maxKm: Number((Number(g.max_distance_meters) / 1000).toFixed(0)),
            wearPct: Math.min(100, Math.round((Number(g.total_distance_meters) / Math.max(1, Number(g.max_distance_meters))) * 100)),
          })),
        };
      },
    }),
  };
}
