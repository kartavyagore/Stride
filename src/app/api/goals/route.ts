import { startOfMonth, startOfWeek, startOfYear } from "date-fns";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { sportTypeSchema } from "@/lib/validation/schemas";
import { listUserActivities } from "@/services/activities";

const createGoalSchema = z.object({
  title: z.string().trim().min(2).max(120),
  sportType: sportTypeSchema.nullable().optional(),
  goalType: z.enum(["distance", "duration", "activities", "elevation"]),
  period: z.enum(["weekly", "monthly", "yearly"]),
  targetValue: z.number().finite().positive().max(100_000),
  unit: z.string().min(1).max(16),
});

export async function GET() {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const [{ data: goals, error }, activities] = await Promise.all([
    supabase
      .from("user_goals")
      .select("*")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .order("created_at", { ascending: false }),
    listUserActivities(user.id, { limit: 300 }),
  ]);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const now = new Date();
  const weekStart = startOfWeek(now, { weekStartsOn: 1 }).getTime();
  const monthStart = startOfMonth(now).getTime();
  const yearStart = startOfYear(now).getTime();

  const enriched = (goals ?? []).map((g) => {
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

    const pct = Math.min(100, Math.round((currentValue / Number(g.target_value)) * 100));
    return {
      ...g,
      currentValue: Number(currentValue.toFixed(1)),
      progressPct: pct,
      completed: currentValue >= Number(g.target_value),
    };
  });

  return NextResponse.json({ goals: enriched });
}

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const json = await request.json().catch(() => null);
  const parsed = createGoalSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid goal fields.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const { data, error } = await supabase
    .from("user_goals")
    .insert({
      user_id: user.id,
      title: d.title,
      sport_type: d.sportType ?? null,
      goal_type: d.goalType,
      period: d.period,
      target_value: d.targetValue,
      unit: d.unit,
    })
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ goal: data }, { status: 201 });
}
