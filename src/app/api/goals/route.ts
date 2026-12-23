import { startOfMonth, startOfWeek, startOfYear } from "date-fns";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { sportTypeSchema } from "@/lib/validation/schemas";
import { listAllUserActivities } from "@/services/activities";

const KM_PER_MI = 1.609344;
const M_PER_FT = 0.3048;

const createGoalSchema = z.object({
  title: z.string().trim().min(2).max(120),
  sportType: sportTypeSchema.nullable().optional(),
  goalType: z.enum(["distance", "duration", "activities", "elevation"]),
  period: z.enum(["weekly", "monthly", "yearly"]),
  targetValue: z.number().finite().positive().max(100_000),
  unit: z.string().trim().min(1).max(16),
});

export async function GET() {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const now = new Date();
  const weekStart = startOfWeek(now, { weekStartsOn: 1 }).getTime();
  const monthStart = startOfMonth(now).getTime();
  const yearStart = startOfYear(now).getTime();
  const earliestMs = Math.min(weekStart, monthStart, yearStart);

  const [{ data: goals, error }, activities] = await Promise.all([
    supabase
      .from("user_goals")
      .select("*")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .order("created_at", { ascending: false }),
    listAllUserActivities(user.id, { fromIso: new Date(earliestMs).toISOString() }),
  ]);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const enriched = (goals ?? []).map((g) => {
    const startMs =
      g.period === "weekly" ? weekStart : g.period === "monthly" ? monthStart : yearStart;
    const matching = activities.filter((a) => {
      if (a.status !== "completed") return false;
      if (g.sport_type && a.sportType !== g.sport_type) return false;
      return Date.parse(a.startedAt) >= startMs;
    });

    const unitLower = String(g.unit ?? "").toLowerCase().trim();
    let currentValue = 0;
    if (g.goal_type === "distance") {
      const km = matching.reduce((s, a) => s + a.distanceMeters / 1000, 0);
      currentValue = unitLower === "mi" || unitLower === "miles" ? km / KM_PER_MI : km;
    } else if (g.goal_type === "duration") {
      const min = matching.reduce((s, a) => s + a.movingTimeSec / 60, 0);
      currentValue =
        unitLower === "hr" || unitLower === "hrs" || unitLower === "h" ? min / 60 : min;
    } else if (g.goal_type === "elevation") {
      const m = matching.reduce((s, a) => s + a.elevationGainM, 0);
      currentValue = unitLower === "ft" || unitLower === "feet" ? m / M_PER_FT : m;
    } else {
      currentValue = matching.length;
    }

    const target = Number(g.target_value);
    const pct =
      Number.isFinite(target) && target > 0
        ? Math.min(100, Math.round((currentValue / target) * 100))
        : 0;
    return {
      ...g,
      currentValue: Number(currentValue.toFixed(1)),
      progressPct: pct,
      completed: Number.isFinite(target) && target > 0 && currentValue >= target,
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
