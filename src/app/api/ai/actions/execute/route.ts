import { NextResponse } from "next/server";
import { verifyConfirmedActionToken } from "@/features/ai-coach/action-signing";
import { getAuthenticatedUser } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as { token?: string } | null;
  if (!body?.token) {
    return NextResponse.json({ error: "Missing confirmation token." }, { status: 400 });
  }

  const check = verifyConfirmedActionToken(body.token, user.id);
  if (!check.valid) {
    return NextResponse.json({ error: check.reason }, { status: 403 });
  }

  const payload = check.payload;

  try {
    if (payload.kind === "delete_activity") {
      const { data: prev } = await supabase
        .from("activities")
        .select("id, title, sport_type, distance_meters, started_at")
        .eq("id", payload.activityId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!prev) {
        return NextResponse.json({ error: "Activity not found." }, { status: 404 });
      }
      const { error } = await supabase
        .from("activities")
        .delete()
        .eq("id", payload.activityId)
        .eq("user_id", user.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });

      await supabase
        .from("ai_action_audit")
        .insert({
          user_id: user.id,
          tool_name: "deleteActivity",
          target_type: "activity",
          target_id: payload.activityId,
          summary: `Deleted activity "${prev.title}"`,
          previous_state: prev,
          confirmed: true,
        })
        .then(() => {}, () => {});

      return NextResponse.json({ ok: true, summary: `Deleted activity "${prev.title}".` });
    }

    if (payload.kind === "delete_goal") {
      const { data: prev } = await supabase
        .from("user_goals")
        .select("id, title, period, target_value, unit")
        .eq("id", payload.goalId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!prev) {
        return NextResponse.json({ error: "Goal not found." }, { status: 404 });
      }
      const { error } = await supabase
        .from("user_goals")
        .delete()
        .eq("id", payload.goalId)
        .eq("user_id", user.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });

      await supabase
        .from("ai_action_audit")
        .insert({
          user_id: user.id,
          tool_name: "deleteGoal",
          target_type: "goal",
          target_id: payload.goalId,
          summary: `Deleted goal "${prev.title}"`,
          previous_state: prev,
          confirmed: true,
        })
        .then(() => {}, () => {});

      return NextResponse.json({ ok: true, summary: `Deleted goal "${prev.title}".` });
    }

    if (payload.kind === "update_profile") {
      const { data: prev } = await supabase
        .from("profiles")
        .select("preferred_unit, weight_kg, max_heart_rate, resting_heart_rate, privacy_zone_meters")
        .eq("id", user.id)
        .maybeSingle();

      const { error } = await supabase
        .from("profiles")
        .update({ ...payload.updates, updated_at: new Date().toISOString() })
        .eq("id", user.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });

      await supabase
        .from("ai_action_audit")
        .insert({
          user_id: user.id,
          tool_name: "updateProfileSettings",
          target_type: "profile",
          target_id: user.id,
          summary: payload.summary,
          previous_state: prev ?? null,
          next_state: payload.updates,
          confirmed: true,
        })
        .then(() => {}, () => {});

      return NextResponse.json({ ok: true, summary: payload.summary });
    }

    return NextResponse.json({ error: "Unsupported action kind." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Action execution failed." },
      { status: 500 }
    );
  }
}
