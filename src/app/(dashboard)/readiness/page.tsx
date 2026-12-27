import { ReadinessDashboard } from "@/components/health/readiness-dashboard";
import { computeFitnessFatigueSeries } from "@/features/analytics/sports-science";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { listUserActivities } from "@/services/activities";

export const metadata = {
  title: "Health & Readiness",
};

export default async function ReadinessPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-4xl font-bold uppercase text-white">
          Health &amp; Readiness
        </h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to track morning readiness, CTL/ATL/TSB
          training load, and Mi Band 3 / Zepp Life daily health metrics.
        </p>
      </div>
    );
  }

  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) return null;

  // 42 displayed days + 84 warmup days = 126 days (bounded query instead of scanning history)
  const fromIso = new Date(Date.now() - 130 * 86_400_000).toISOString();

  const [activities, checkinsRes, healthRes] = await Promise.all([
    listUserActivities(user.id, { fromIso, limit: 250 }),
    supabase
      .from("readiness_checkins")
      .select("checkin_date, sleep_hours, resting_heart_rate, mood, soreness, energy")
      .eq("user_id", user.id)
      .order("checkin_date", { ascending: false })
      .limit(30),
    supabase
      .from("health_metrics_daily")
      .select(
        "metric_date, steps, active_calories, avg_heart_rate, min_heart_rate, max_heart_rate, deep_sleep_min, light_sleep_min, awake_min, source"
      )
      .eq("user_id", user.id)
      .order("metric_date", { ascending: false })
      .limit(30),
  ]);

  const trainingLoad = computeFitnessFatigueSeries(activities, 42);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Recovery &amp; Sports Science
        </p>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          Health &amp; Readiness
        </h1>
        <p className="text-sm text-muted-foreground">
          Combine objective GPS + heart-rate load with subjective morning readiness and
          Mi Band 3 / Zepp Life daily stats.
        </p>
      </div>

      <ReadinessDashboard
        initialCheckins={checkinsRes.data ?? []}
        initialHealthMetrics={healthRes.data ?? []}
        trainingLoad={trainingLoad}
      />
    </div>
  );
}
