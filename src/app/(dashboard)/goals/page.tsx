import { startOfMonth, startOfWeek, startOfYear } from "date-fns";
import { GoalsClient, type GoalRow } from "@/components/goals/goals-client";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { listAllUserActivities } from "@/services/activities";
import { getUserProfile } from "@/services/profile";

const KM_PER_MI = 1.609344;
const M_PER_FT = 0.3048;

export const metadata = {
  title: "Custom Goals",
};

export default async function GoalsPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-4xl font-bold uppercase text-white">Goals</h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to set and track custom fitness goals.
        </p>
      </div>
    );
  }

  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) return null;

  const now = new Date();
  const weekStart = startOfWeek(now, { weekStartsOn: 1 }).getTime();
  const monthStart = startOfMonth(now).getTime();
  const yearStart = startOfYear(now).getTime();
  const earliestIso = new Date(Math.min(weekStart, monthStart, yearStart)).toISOString();

  const [profile, { data: goals }, activities] = await Promise.all([
    getUserProfile(user.id),
    supabase
      .from("user_goals")
      .select(
        "id, title, sport_type, goal_type, period, target_value, unit, is_active, created_at"
      )
      .eq("user_id", user.id)
      .eq("is_active", true)
      .order("created_at", { ascending: false }),
    listAllUserActivities(user.id, { fromIso: earliestIso }),
  ]);

  const preferredUnit = profile?.preferredUnit ?? "km";

  const enriched: GoalRow[] = (goals ?? []).map((g) => {
    const startMs =
      g.period === "weekly" ? weekStart : g.period === "monthly" ? monthStart : yearStart;
    const matching = activities.filter((a) => {
      if (a.status !== "completed") return false;
      if (g.sport_type && a.sportType !== g.sport_type) return false;
      return Date.parse(a.startedAt) >= startMs;
    });

    const goalUnit = typeof g.unit === "string" ? g.unit.toLowerCase() : preferredUnit;
    let currentValue = 0;
    if (g.goal_type === "distance") {
      const km = matching.reduce((s, a) => s + a.distanceMeters / 1000, 0);
      currentValue = goalUnit === "mi" ? km / KM_PER_MI : km;
    } else if (g.goal_type === "duration") {
      currentValue = matching.reduce((s, a) => s + a.movingTimeSec / 60, 0);
    } else if (g.goal_type === "elevation") {
      const m = matching.reduce((s, a) => s + (a.elevationGainM ?? 0), 0);
      currentValue = goalUnit === "ft" ? m / M_PER_FT : m;
    } else {
      currentValue = matching.length;
    }

    const targetValue = Number(g.target_value);
    const hasValidTarget = Number.isFinite(targetValue) && targetValue > 0;
    const progressPct = hasValidTarget
      ? Math.min(100, Math.max(0, Math.round((currentValue / targetValue) * 100)))
      : 0;

    return {
      ...g,
      currentValue: Number(currentValue.toFixed(1)),
      progressPct,
      completed: hasValidTarget && currentValue >= targetValue,
    } as GoalRow;
  });

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Personal Targets &amp; Progress
        </p>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          Custom Goals
        </h1>
        <p className="text-sm text-muted-foreground">
          Set weekly, monthly, or yearly distance, duration, session, or elevation goals —
          automatically updated from your real GPS activities.
        </p>
      </div>
      <GoalsClient initialGoals={enriched} />
    </div>
  );
}
