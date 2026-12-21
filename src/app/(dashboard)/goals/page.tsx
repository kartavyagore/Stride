import { startOfMonth, startOfWeek, startOfYear } from "date-fns";
import { GoalsClient, type GoalRow } from "@/components/goals/goals-client";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { listUserActivities } from "@/services/activities";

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

  const [{ data: goals }, activities] = await Promise.all([
    supabase
      .from("user_goals")
      .select("*")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .order("created_at", { ascending: false }),
    listUserActivities(user.id, { limit: 300 }),
  ]);

  const now = new Date();
  const weekStart = startOfWeek(now, { weekStartsOn: 1 }).getTime();
  const monthStart = startOfMonth(now).getTime();
  const yearStart = startOfYear(now).getTime();

  const enriched: GoalRow[] = (goals ?? []).map((g) => {
    const startMs =
      g.period === "weekly" ? weekStart : g.period === "monthly" ? monthStart : yearStart;
    const matching = activities.filter((a) => {
      if (a.status === "discarded") return false;
      if (g.sport_type && a.sportType !== g.sport_type) return false;
      return Date.parse(a.startedAt) >= startMs;
    });

    let currentValue = 0;
    if (g.goal_type === "distance") {
      currentValue = matching.reduce((s, a) => s + a.distanceMeters / 1000, 0);
    } else if (g.goal_type === "duration") {
      currentValue = matching.reduce((s, a) => s + a.movingTimeSec / 60, 0);
    } else if (g.goal_type === "elevation") {
      currentValue = matching.reduce((s, a) => s + a.elevationGainM, 0);
    } else {
      currentValue = matching.length;
    }

    return {
      ...g,
      currentValue: Number(currentValue.toFixed(1)),
      progressPct: Math.min(100, Math.round((currentValue / Number(g.target_value)) * 100)),
      completed: currentValue >= Number(g.target_value),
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
