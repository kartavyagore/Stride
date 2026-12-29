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
import { signConfirmedActionToken } from "@/features/ai-coach/action-signing";
import { generateZkWorkoutProof } from "@/features/crypto/zk-merkle-proof";
import { haversineDistanceMeters } from "@/features/gps/engine";
import { scanKinematicIntegrity } from "@/features/gps/spoof-scanner";
import { simulateBonkOde } from "@/features/science/bonk-ode";
import {
  buildPacingSegmentsFromTrack,
  solveGeneticOptimalPacing,
} from "@/features/science/genetic-pacing";
import { computeLyapunovExponent } from "@/features/science/lyapunov";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  getActivityDetail,
  listAllUserActivities,
  listPersonalRecords,
  listUserActivities,
  recomputePersonalRecordsForSport,
} from "@/services/activities";
import type { SportType } from "@/types/domain";

const KM_PER_MI = 1.609344;
const M_PER_FT = 0.3048;

function isSafeRelativePath(raw: string): boolean {
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return false;
  }
  if (/[\u0000-\u001f\u007f]/.test(raw)) {
    return false;
  }
  try {
    const parsed = new URL(raw, "https://stride.local");
    return parsed.origin === "https://stride.local";
  } catch {
    return false;
  }
}

async function safeLogAiActionAudit(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  row: Record<string, unknown>
) {
  try {
    // Gracefully skip if migration 0006 (`ai_action_audit`) has not been applied yet
    await supabase.from("ai_action_audit").insert(row);
  } catch {
    // Non-fatal
  }
}

/**
 * Builds the 24 database-grounded Mission Control structured tools for STRIDE AI Coach.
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

    // =========================================================================
    // MISSION CONTROL WRITE / ACTION TOOLS (Safe Mutations + Audit Log)
    // =========================================================================

    createGoal: tool({
      description:
        "Create a real custom fitness goal in Supabase for the user (weekly, monthly, or yearly).",
      inputSchema: z.object({
        title: z.string().min(2).max(120),
        period: z.enum(["weekly", "monthly", "yearly"]).default("weekly"),
        goalType: z.enum(["distance", "duration", "activities", "elevation"]).default("distance"),
        sportType: z.enum(["running", "walking", "hiking", "cycling"]).nullable().optional(),
        targetValue: z.number().positive().max(100_000),
        unit: z.string().min(1).max(16).default("km"),
      }),
      execute: async ({ title, period, goalType, sportType, targetValue, unit }) => {
        const supabase = await createSupabaseServerClient();
        if (!supabase) return { ok: false, error: "Database unavailable." };
        const { data, error } = await supabase
          .from("user_goals")
          .insert({
            user_id: userId,
            title,
            period,
            goal_type: goalType,
            sport_type: sportType ?? null,
            target_value: targetValue,
            unit,
            is_active: true,
          })
          .select("id, title, period, goal_type, target_value, unit")
          .single();
        if (error) return { ok: false, error: error.message };

        await safeLogAiActionAudit(supabase, {
          user_id: userId,
          tool_name: "createGoal",
          target_type: "goal",
          target_id: data.id,
          summary: `Created ${period} goal "${title}" (${targetValue} ${unit})`,
          next_state: data,
          confirmed: true,
        });

        return {
          ok: true,
          actionType: "create_goal",
          summary: `Created ${period} goal "${title}" (${targetValue} ${unit}).`,
          href: "/goals",
          goal: data,
        };
      },
    }),

    updateGoal: tool({
      description: "Update an existing goal's title, target value, or active status.",
      inputSchema: z.object({
        goalId: z.string().uuid(),
        title: z.string().min(2).max(120).optional(),
        targetValue: z.number().positive().max(100_000).optional(),
        isActive: z.boolean().optional(),
      }),
      execute: async ({ goalId, title, targetValue, isActive }) => {
        const supabase = await createSupabaseServerClient();
        if (!supabase) return { ok: false, error: "Database unavailable." };
        // NOTE: public.user_goals does not have an updated_at column (see migration 0003)
        const patch: Record<string, unknown> = {};
        if (title !== undefined) patch.title = title;
        if (targetValue !== undefined) patch.target_value = targetValue;
        if (isActive !== undefined) patch.is_active = isActive;
        if (Object.keys(patch).length === 0) {
          return { ok: false, error: "No goal updates specified." };
        }
        const { data, error } = await supabase
          .from("user_goals")
          .update(patch)
          .eq("id", goalId)
          .eq("user_id", userId)
          .select("id, title, target_value, unit, is_active")
          .maybeSingle();
        if (error) return { ok: false, error: error.message };
        if (!data) return { ok: false, error: "Goal not found." };

        return {
          ok: true,
          actionType: "update_goal",
          summary: `Updated goal "${data.title}".`,
          href: "/goals",
          goal: data,
        };
      },
    }),

    updateActivity: tool({
      description:
        "Update an activity's title, description, visibility, sport type, or RPE (perceived effort 1-10).",
      inputSchema: z.object({
        activityId: z.string().uuid(),
        title: z.string().min(1).max(120).optional(),
        description: z.string().max(1000).nullable().optional(),
        visibility: z.enum(["public", "followers", "private"]).optional(),
        sportType: z.enum(["running", "walking", "hiking", "cycling"]).optional(),
        rpe: z.number().int().min(1).max(10).optional(),
      }),
      execute: async ({ activityId, title, description, visibility, sportType, rpe }) => {
        const supabase = await createSupabaseServerClient();
        if (!supabase) return { ok: false, error: "Database unavailable." };
        const patch: Record<string, unknown> = {};
        if (title !== undefined) patch.title = title;
        if (description !== undefined) patch.description = description;
        if (visibility !== undefined) patch.visibility = visibility;
        if (sportType !== undefined) patch.sport_type = sportType;
        if (rpe !== undefined) patch.rpe = rpe;
        if (Object.keys(patch).length === 0) {
          return { ok: false, error: "No activity updates specified." };
        }
        patch.updated_at = new Date().toISOString();

        let prevSportType: SportType | null = null;
        if (sportType !== undefined) {
          const { data: prev } = await supabase
            .from("activities")
            .select("sport_type")
            .eq("id", activityId)
            .eq("user_id", userId)
            .maybeSingle();
          if (!prev) return { ok: false, error: "Activity not found." };
          prevSportType = prev.sport_type as SportType;
        }

        const { data, error } = await supabase
          .from("activities")
          .update(patch)
          .eq("id", activityId)
          .eq("user_id", userId)
          .select("id, title, sport_type, visibility, rpe")
          .maybeSingle();
        if (error) return { ok: false, error: error.message };
        if (!data) return { ok: false, error: "Activity not found." };

        if (prevSportType && sportType && prevSportType !== sportType) {
          await Promise.all([
            recomputePersonalRecordsForSport(userId, prevSportType),
            recomputePersonalRecordsForSport(userId, sportType),
          ]);
        }

        await safeLogAiActionAudit(supabase, {
          user_id: userId,
          tool_name: "updateActivity",
          target_type: "activity",
          target_id: activityId,
          summary: `Updated activity "${data.title}"`,
          next_state: patch,
          confirmed: true,
        });

        return {
          ok: true,
          actionType: "update_activity",
          summary: `Updated activity "${data.title}".`,
          href: `/activities/${activityId}`,
          activity: data,
        };
      },
    }),

    logReadinessCheckin: tool({
      description:
        "Log or update today's morning readiness check-in (sleep hours, resting HR, energy, soreness, mood).",
      inputSchema: z.object({
        checkinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        sleepHours: z.number().min(0).max(24).optional(),
        restingHeartRate: z.number().int().min(30).max(140).optional(),
        energy: z.number().int().min(1).max(5).optional(),
        soreness: z.number().int().min(1).max(5).optional(),
        mood: z.number().int().min(1).max(5).optional(),
      }),
      execute: async ({ checkinDate, sleepHours, restingHeartRate, energy, soreness, mood }) => {
        const supabase = await createSupabaseServerClient();
        if (!supabase) return { ok: false, error: "Database unavailable." };
        const dateStr = checkinDate ?? new Date().toISOString().slice(0, 10);
        const row = {
          user_id: userId,
          checkin_date: dateStr,
          sleep_hours: sleepHours ?? null,
          resting_heart_rate: restingHeartRate ?? null,
          energy: energy ?? null,
          soreness: soreness ?? null,
          mood: mood ?? null,
        };
        const { error } = await supabase
          .from("readiness_checkins")
          .upsert(row, { onConflict: "user_id,checkin_date" });
        if (error) return { ok: false, error: error.message };

        return {
          ok: true,
          actionType: "log_readiness",
          summary: `Logged readiness check-in for ${dateStr}.`,
          href: "/readiness",
          checkin: row,
        };
      },
    }),

    createGearItem: tool({
      description: "Add a new pair of shoes or bike to track mileage wear and replacement threshold.",
      inputSchema: z.object({
        name: z.string().min(2).max(100),
        brand: z.string().max(60).optional(),
        category: z.enum(["shoes", "bike"]).default("shoes"),
        maxDistanceKm: z.number().positive().max(25_000).default(700),
      }),
      execute: async ({ name, brand, category, maxDistanceKm }) => {
        const supabase = await createSupabaseServerClient();
        if (!supabase) return { ok: false, error: "Database unavailable." };
        const { data, error } = await supabase
          .from("gear_items")
          .insert({
            user_id: userId,
            name,
            brand: brand ?? null,
            category,
            total_distance_meters: 0,
            max_distance_meters: Math.round(maxDistanceKm * 1000),
            is_retired: false,
          })
          .select("id, name, brand, category, max_distance_meters")
          .single();
        if (error) return { ok: false, error: error.message };

        return {
          ok: true,
          actionType: "create_gear",
          summary: `Added ${category} "${name}" (alert at ${maxDistanceKm} km).`,
          href: "/gear",
          gear: data,
        };
      },
    }),

    // =========================================================================
    // TWO-PHASE CONFIRMATION GATE (Destructive / Sensitive Actions)
    // =========================================================================

    requestDeleteActivity: tool({
      description:
        "Prepare a confirmation prompt to permanently delete a user's activity. Does NOT delete immediately — requires user confirmation button.",
      inputSchema: z.object({
        activityId: z.string().uuid(),
      }),
      execute: async ({ activityId }) => {
        const supabase = await createSupabaseServerClient();
        if (!supabase) return { ok: false, error: "Database unavailable." };
        const { data, error } = await supabase
          .from("activities")
          .select("id, title, sport_type, distance_meters, started_at")
          .eq("id", activityId)
          .eq("user_id", userId)
          .maybeSingle();
        if (error) return { ok: false, error: error.message };
        if (!data) return { ok: false, error: "Activity not found." };

        const confirmationToken = signConfirmedActionToken({
          kind: "delete_activity",
          userId,
          activityId: data.id,
          title: data.title,
        });
        return {
          requiresConfirmation: true,
          actionKind: "delete_activity",
          summary: `Permanently delete "${data.title}" (${(Number(data.distance_meters) / 1000).toFixed(2)} km)?`,
          confirmationToken,
        };
      },
    }),

    requestDeleteGoal: tool({
      description:
        "Prepare a confirmation prompt to delete a fitness goal. Does NOT delete immediately.",
      inputSchema: z.object({
        goalId: z.string().uuid(),
      }),
      execute: async ({ goalId }) => {
        const supabase = await createSupabaseServerClient();
        if (!supabase) return { ok: false, error: "Database unavailable." };
        const { data, error } = await supabase
          .from("user_goals")
          .select("id, title, period, target_value, unit")
          .eq("id", goalId)
          .eq("user_id", userId)
          .maybeSingle();
        if (error) return { ok: false, error: error.message };
        if (!data) return { ok: false, error: "Goal not found." };

        const confirmationToken = signConfirmedActionToken({
          kind: "delete_goal",
          userId,
          goalId: data.id,
          title: data.title,
        });
        return {
          requiresConfirmation: true,
          actionKind: "delete_goal",
          summary: `Delete ${data.period} goal "${data.title}" (${data.target_value} ${data.unit})?`,
          confirmationToken,
        };
      },
    }),

    requestUpdateProfileSettings: tool({
      description:
        "Prepare a confirmation prompt to update sensitive profile settings (preferred unit, weight, max/resting HR, privacy zone).",
      inputSchema: z.object({
        preferredUnit: z.enum(["km", "mi"]).optional(),
        weightKg: z.number().min(25).max(300).optional(),
        maxHeartRate: z.number().int().min(120).max(230).optional(),
        restingHeartRate: z.number().int().min(30).max(120).optional(),
        privacyZoneMeters: z.number().int().min(0).max(2000).optional(),
      }),
      execute: async ({ preferredUnit, weightKg, maxHeartRate, restingHeartRate, privacyZoneMeters }) => {
        const updates: {
          preferred_unit?: "km" | "mi";
          weight_kg?: number;
          max_heart_rate?: number;
          resting_heart_rate?: number;
          privacy_zone_meters?: number;
        } = {};
        if (preferredUnit !== undefined) updates.preferred_unit = preferredUnit;
        if (weightKg !== undefined) updates.weight_kg = weightKg;
        if (maxHeartRate !== undefined) updates.max_heart_rate = maxHeartRate;
        if (restingHeartRate !== undefined) updates.resting_heart_rate = restingHeartRate;
        if (privacyZoneMeters !== undefined) updates.privacy_zone_meters = privacyZoneMeters;

        const keys = Object.keys(updates);
        if (keys.length === 0) return { ok: false, error: "No profile changes specified." };

        if (maxHeartRate !== undefined || restingHeartRate !== undefined) {
          const supabase = await createSupabaseServerClient();
          const { data: current } = supabase
            ? await supabase
                .from("profiles")
                .select("max_heart_rate, resting_heart_rate")
                .eq("id", userId)
                .maybeSingle()
            : { data: null };
          const effMax =
            maxHeartRate ??
            (current?.max_heart_rate !== null && current?.max_heart_rate !== undefined
              ? Number(current.max_heart_rate)
              : null);
          const effRest =
            restingHeartRate ??
            (current?.resting_heart_rate !== null && current?.resting_heart_rate !== undefined
              ? Number(current.resting_heart_rate)
              : null);
          if (effMax !== null && effRest !== null && effRest >= effMax) {
            return {
              ok: false,
              error: "Resting heart rate must be lower than max heart rate.",
            };
          }
        }

        const summary = `Update profile: ${keys.join(", ")}`;
        const confirmationToken = signConfirmedActionToken({
          kind: "update_profile",
          userId,
          updates,
          summary,
        });
        return {
          requiresConfirmation: true,
          actionKind: "update_profile",
          summary,
          updates,
          confirmationToken,
        };
      },
    }),

    // =========================================================================
    // DEEP-TECH COMPUTE TOOLS (Runs Real Science, Forensics & Crypto Engines)
    // =========================================================================

    runGeneticPacingSolver: tool({
      description:
        "Run the Genetic Algorithm Optimal Pacing Solver on a real activity's elevation profile to find the fastest energy-equalized split strategy.",
      inputSchema: z.object({
        activityId: z.string().uuid(),
        generations: z.number().int().min(20).max(100).default(50),
      }),
      execute: async ({ activityId, generations }) => {
        const detail = await getActivityDetail(activityId, userId);
        if (!detail || detail.userId !== userId) {
          return { found: false, error: "Activity not found." };
        }
        const accepted = detail.points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
        if (accepted.length < 3) {
          return { found: true, error: "Need at least 3 GPS points to optimize pacing." };
        }
        const t0 = accepted[0].timestampMs;
        let cumDist = 0;
        const pts = accepted.map((p, i) => {
          if (i > 0 && p.segmentIndex === accepted[i - 1].segmentIndex) {
            const prev = accepted[i - 1];
            cumDist += haversineDistanceMeters(prev.lat, prev.lng, p.lat, p.lng);
          }
          return {
            distanceM: cumDist,
            altitudeM: p.altitudeM,
            elapsedSec: (p.timestampMs - t0) / 1000,
          };
        });
        const segs = buildPacingSegmentsFromTrack(pts, 250);
        const avgSpd =
          Number.isFinite(detail.avgSpeedMps) && detail.avgSpeedMps > 0
            ? detail.avgSpeedMps
            : 1.4;
        const result = solveGeneticOptimalPacing(segs, {
          baseFlatSpeedMps: Math.max(0.8, avgSpd),
          populationSize: 120,
          generations,
          seed: 42,
        });
        return {
          found: true,
          activityTitle: detail.title,
          ...result,
          splits: result.splits.slice(0, 12),
          generationCurve: undefined,
        };
      },
    }),

    runBonkOdeSimulation: tool({
      description:
        "Run the 3-Compartment RK4 nonlinear Bonk-Time ODE simulation (Glycogen, Aerobic W', CNS drive) on an activity.",
      inputSchema: z.object({
        activityId: z.string().uuid(),
      }),
      execute: async ({ activityId }) => {
        const detail = await getActivityDetail(activityId, userId);
        if (!detail || detail.userId !== userId) {
          return { found: false, error: "Activity not found." };
        }
        const accepted = detail.points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
        if (accepted.length < 2) {
          return { found: true, error: "Not enough points for ODE simulation." };
        }
        const t0 = accepted[0].timestampMs;
        const rows = accepted.map((p, i) => {
          const prev = i > 0 ? accepted[i - 1] : null;
          const dt = prev ? Math.max(0.2, (p.timestampMs - prev.timestampMs) / 1000) : 1;
          const dist =
            prev && p.segmentIndex === prev.segmentIndex
              ? Math.hypot(
                  (p.lat - prev.lat) * 111_320,
                  (p.lng - prev.lng) * 111_320 * Math.cos((p.lat * Math.PI) / 180)
                )
              : 0;
          const spd = p.speedMps !== null ? p.speedMps : dist / dt;
          const grade =
            prev && p.altitudeM !== null && prev.altitudeM !== null && dist > 4
              ? ((p.altitudeM - prev.altitudeM) / dist) * 100
              : 0;
          return { elapsedSec: (p.timestampMs - t0) / 1000, speedMps: spd, gradePct: grade };
        });
        const crit =
          detail.sportType === "cycling" ? 6.2 : detail.sportType === "running" ? 2.85 : 1.45;
        const ode = simulateBonkOde(rows, {
          criticalSpeedMps: Math.max(crit, detail.avgSpeedMps * 0.96),
          maxOutputSamples: 40,
        });
        return {
          found: true,
          activityTitle: detail.title,
          predictedBonkMinute: ode.predictedBonkMinute,
          timeToBonkFromEndMin: ode.timeToBonkFromEndMin,
          minGlycogenPct: ode.minGlycogenPct,
          minAerobicPct: ode.minAerobicPct,
          minCnsPct: ode.minCnsPct,
          finalReservePct: ode.finalReservePct,
          limitingSystem: ode.limitingSystem,
          peakIntensityRatio: ode.peakIntensityRatio,
          provenance: ode.provenance,
        };
      },
    }),

    runLyapunovAndIntegrityAudit: tool({
      description:
        "Audit an activity with both the GNSS Spoof/Kinematic Integrity Scanner and Rosenstein's Maximum Lyapunov Exponent (λ_max) stability test.",
      inputSchema: z.object({
        activityId: z.string().uuid(),
      }),
      execute: async ({ activityId }) => {
        const detail = await getActivityDetail(activityId, userId);
        if (!detail || detail.userId !== userId) {
          return { found: false, error: "Activity not found." };
        }
        const integrity = scanKinematicIntegrity(detail.points, detail.sportType);
        const accepted = detail.points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
        const speeds: number[] = [];
        for (let i = 0; i < accepted.length; i++) {
          const p = accepted[i];
          if (p.speedMps !== null && Number.isFinite(p.speedMps)) {
            speeds.push(p.speedMps);
          } else if (i > 0 && p.segmentIndex === accepted[i - 1].segmentIndex) {
            const prev = accepted[i - 1];
            const dt = (p.timestampMs - prev.timestampMs) / 1000;
            if (dt > 0.2 && dt <= 60) {
              speeds.push(haversineDistanceMeters(prev.lat, prev.lng, p.lat, p.lng) / dt);
            }
          }
        }
        const lyap = computeLyapunovExponent(speeds, {
          source: "calculated_from_gps_proxy",
          sampleRateHz: 1,
        });
        return {
          found: true,
          activityTitle: detail.title,
          integrity,
          lyapunov: {
            lambdaMax: lyap.lambdaMax,
            status: lyap.status,
            source: lyap.source,
            note: lyap.note,
          },
        };
      },
    }),

    generateZkWorkoutProof: tool({
      description:
        "Generate a privacy-preserving salted SHA-256 Zero-Knowledge Merkle Proof of an activity without exposing any GPS coordinates or home address.",
      inputSchema: z.object({
        activityId: z.string().uuid(),
      }),
      execute: async ({ activityId }) => {
        const detail = await getActivityDetail(activityId, userId);
        if (!detail || detail.userId !== userId) {
          return { found: false, error: "Activity not found." };
        }
        const integrity = scanKinematicIntegrity(detail.points, detail.sportType);
        const accepted = detail.points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
        const t0 = accepted[0]?.timestampMs ?? Date.now();
        const segs = accepted.map((p, i) => {
          const prev = i > 0 ? accepted[i - 1] : null;
          const dist =
            prev && p.segmentIndex === prev.segmentIndex
              ? Math.hypot(
                  (p.lat - prev.lat) * 111_320,
                  (p.lng - prev.lng) * 111_320 * Math.cos((p.lat * Math.PI) / 180)
                )
              : 0;
          return {
            seq: p.seq,
            timeBucketSec: Math.round((p.timestampMs - t0) / 10000) * 10,
            distDeltaM: dist,
            elevDeltaM:
              prev && p.altitudeM !== null && prev.altitudeM !== null
                ? p.altitudeM - prev.altitudeM
                : 0,
            speedMps: p.speedMps ?? 0,
          };
        });
        const proof = await generateZkWorkoutProof({
          sportType: detail.sportType,
          startedAtIso: detail.startedAt,
          distanceMeters: detail.distanceMeters,
          movingTimeSec: detail.movingTimeSec,
          elevationGainM: detail.elevationGainM,
          physicsIntegrityPct: integrity.score,
          segments: segs,
        });
        return {
          found: true,
          activityTitle: detail.title,
          merkleRoot: proof.merkleRoot,
          claims: proof.claims,
          leafCount: proof.leafCount,
        };
      },
    }),

    // =========================================================================
    // UI ORCHESTRATION / NAVIGATION DIRECTIVE TOOL
    // =========================================================================

    dispatchUiAction: tool({
      description:
        "Navigate the user's app directly to any page or launch an activity visualizer (Pit-Wall Console, Ray-Marched SDF Obsidian Replay, 3D Flyover, or Live Tracker).",
      inputSchema: z.object({
        action: z.enum([
          "navigate",
          "open_pitwall",
          "open_sdf_obsidian",
          "open_flyover_3d",
          "start_tracking",
        ]),
        path: z.string().max(200).optional(),
        activityId: z.string().uuid().optional(),
        sportType: z.enum(["running", "walking", "hiking", "cycling"]).optional(),
        label: z.string().max(80).optional(),
      }),
      execute: async ({ action, path, activityId, sportType, label }) => {
        let targetPath = "/dashboard";
        if (action === "start_tracking") {
          targetPath = sportType ? `/track?sport=${sportType}` : "/track";
        } else if (action === "open_pitwall") {
          if (!activityId) return { ok: false, error: "activityId is required to open Pit-Wall." };
          targetPath = `/activities/${activityId}?open=pitwall`;
        } else if (action === "open_sdf_obsidian") {
          if (!activityId) return { ok: false, error: "activityId is required to open SDF Obsidian." };
          targetPath = `/activities/${activityId}?open=sdf`;
        } else if (action === "open_flyover_3d") {
          if (!activityId) return { ok: false, error: "activityId is required to open 3D Flyover." };
          targetPath = `/activities/${activityId}?open=flyover`;
        } else if (action === "navigate") {
          if (!path || !isSafeRelativePath(path)) {
            return { ok: false, error: "Invalid navigation path (must be a safe relative route)." };
          }
          targetPath = path;
        }
        return {
          ok: true,
          clientAction: {
            action,
            targetPath,
            label: label ?? targetPath,
          },
        };
      },
    }),
  };
}
