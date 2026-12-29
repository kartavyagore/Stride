import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { readinessCheckinSchema } from "@/lib/validation/schemas";

export async function GET() {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const [
    { data: checkins, error: checkinsErr },
    { data: healthMetrics, error: healthErr },
  ] = await Promise.all([
    supabase
      .from("readiness_checkins")
      .select("*")
      .eq("user_id", user.id)
      .order("checkin_date", { ascending: false })
      .limit(30),
    supabase
      .from("health_metrics_daily")
      .select("*")
      .eq("user_id", user.id)
      .order("metric_date", { ascending: false })
      .limit(30),
  ]);

  if (checkinsErr || healthErr) {
    return NextResponse.json(
      { error: checkinsErr?.message || healthErr?.message || "Failed to load readiness data." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    checkins: checkins ?? [],
    healthMetrics: healthMetrics ?? [],
  });
}

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const json = await request.json().catch(() => null);
  const parsed = readinessCheckinSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid readiness check-in payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const { data, error } = await supabase
    .from("readiness_checkins")
    .upsert(
      {
        user_id: user.id,
        checkin_date: d.checkinDate,
        sleep_hours: d.sleepHours ?? null,
        resting_heart_rate: d.restingHeartRate ?? null,
        mood: d.mood ?? null,
        soreness: d.soreness ?? null,
        energy: d.energy ?? null,
        notes: d.notes ?? null,
        source: "manual",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,checkin_date" }
    )
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true, checkin: data }, { status: 201 });
}
