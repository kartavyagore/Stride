import { startOfMonth, startOfWeek, startOfYear } from "date-fns";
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
  listPersonalRecords,
  listUserActivities,
} from "@/services/activities";

/**
 * Builds the 8 database-grounded structured tools for STRIDE AI Coach.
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
        const activities = await listUserActivities(userId, { limit: 200 });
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
        const activities = await listUserActivities(userId, { limit: 300 });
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
        const activities = await listUserActivities(userId, { limit: 300 });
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
        const activities = await listUserActivities(userId, { limit: 100 });
        const weekly = buildAnalyticsSeries(activities, "weekly", 4);
        const avgWeeklyKm =
          weekly.reduce((s, w) => s + w.totalDistanceMeters / 1000, 0) /
          Math.max(1, weekly.length);
        const runItems = activities.filter((a) => a.sportType === "running" && a.avgPaceSecPerKm);
        const baselineRunPace =
          runItems.length > 0
            ? Math.round(
                runItems.reduce((s, a) => s + (a.avgPaceSecPerKm ?? 0), 0) / runItems.length
              )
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
        const activities = await listUserActivities(userId, { limit: 200 });
        const load = computeFitnessFatigueSeries(activities, 42);
        const fitness = computeFitnessScoreSeries(activities, 42);

        let latestCheckin = null;
        let latestBandHealth = null;
        if (supabase) {
          const [{ data: checkins }, { data: health }] = await Promise.all([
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
        const [{ data: goals }, activities] = await Promise.all([
          supabase.from("user_goals").select("*").eq("user_id", userId).eq("is_active", true),
          listUserActivities(userId, { limit: 250 }),
        ]);

        const now = new Date();
        const weekStart = startOfWeek(now, { weekStartsOn: 1 }).getTime();
        const monthStart = startOfMonth(now).getTime();
        const yearStart = startOfYear(now).getTime();

        return {
          goals: (goals ?? []).map((g) => {
            const startMs = g.period === "weekly" ? weekStart : g.period === "monthly" ? monthStart : yearStart;
            const matching = activities.filter(
              (a) => a.status !== "discarded" && (!g.sport_type || a.sportType === g.sport_type) && Date.parse(a.startedAt) >= startMs
            );
            const current =
              g.goal_type === "distance"
                ? matching.reduce((s, a) => s + a.distanceMeters / 1000, 0)
                : g.goal_type === "duration"
                  ? matching.reduce((s, a) => s + a.movingTimeSec / 60, 0)
                  : g.goal_type === "elevation"
                    ? matching.reduce((s, a) => s + a.elevationGainM, 0)
                    : matching.length;
            return {
              id: g.id,
              title: g.title,
              period: g.period,
              targetValue: Number(g.target_value),
              currentValue: Number(current.toFixed(1)),
              unit: g.unit,
              progressPct: Math.min(100, Math.round((current / Number(g.target_value)) * 100)),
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
        const { data } = await supabase
          .from("gear_items")
          .select("id, name, brand, category, total_distance_meters, max_distance_meters, is_retired")
          .eq("user_id", userId)
          .eq("is_retired", false);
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
