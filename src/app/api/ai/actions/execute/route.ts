import { NextResponse } from "next/server";
import { verifyConfirmedActionToken } from "@/features/ai-coach/action-signing";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { createSupabaseAdminClient, getAuthenticatedUser } from "@/lib/supabase/server";
import { recomputePersonalRecordsForSport } from "@/services/activities";
import type { JournalPhotoPin, SportType } from "@/types/domain";

const BUCKET_NAME = "activity-media";

async function safeAuditInsert(
  supabase: NonNullable<Awaited<ReturnType<typeof getAuthenticatedUser>>["supabase"]>,
  row: Record<string, unknown>
) {
  try {
    // Gracefully skip if migration 0006 (`ai_action_audit`) has not been applied yet
    await supabase.from("ai_action_audit").insert(row);
  } catch {
    // Non-fatal
  }
}

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`ai_action:${user.id}`, 20, 60);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many AI action requests. Please wait a minute." },
      { status: 429 }
    );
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
      const { data: prev, error: prevErr } = await supabase
        .from("activities")
        .select(
          "id, title, sport_type, status, distance_meters, moving_time_sec, elevation_gain_m, gear_id, started_at, ai_debrief"
        )
        .eq("id", payload.activityId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (prevErr) return NextResponse.json({ error: prevErr.message }, { status: 500 });
      if (!prev) {
        return NextResponse.json({ error: "Activity not found." }, { status: 404 });
      }
      const { error } = await supabase
        .from("activities")
        .delete()
        .eq("id", payload.activityId)
        .eq("user_id", user.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });

      // Remove orphaned journal photos from Storage
      const debrief = prev.ai_debrief as { journalPhotos?: JournalPhotoPin[] } | null;
      const storagePaths = (debrief?.journalPhotos ?? [])
        .map((p) => p.storagePath)
        .filter((p): p is string => Boolean(p));
      if (storagePaths.length > 0) {
        const admin = createSupabaseAdminClient();
        await admin?.storage.from(BUCKET_NAME).remove(storagePaths).catch(() => {});
      }

      // Mirror DELETE /api/activities/[id] cleanup for completed activities
      if (prev.status === "completed") {
        const dist = Number(prev.distance_meters ?? 0);
        const moving = Number(prev.moving_time_sec ?? 0);
        const elev = Number(prev.elevation_gain_m ?? 0);
        const sport = prev.sport_type as SportType;

        if (prev.gear_id && dist > 0) {
          const { data: gear } = await supabase
            .from("gear_items")
            .select("total_distance_meters")
            .eq("id", String(prev.gear_id))
            .eq("user_id", user.id)
            .maybeSingle();
          if (gear) {
            const nextDist = Math.max(0, Number(gear.total_distance_meters ?? 0) - dist);
            await supabase
              .from("gear_items")
              .update({ total_distance_meters: nextDist })
              .eq("id", String(prev.gear_id))
              .eq("user_id", user.id);
          }
        }

        const { data: participations } = await supabase
          .from("challenge_participants")
          .select(
            "challenge_id, progress_value, completed_at, challenges(sport_type, challenge_type, target_value, starts_at, ends_at)"
          )
          .eq("user_id", user.id);
        const actTime = Date.parse(String(prev.started_at));
        for (const p of participations ?? []) {
          const ch = p.challenges as unknown as Record<string, unknown> | null;
          if (!ch) continue;
          if (actTime < Date.parse(String(ch.starts_at)) || actTime > Date.parse(String(ch.ends_at))) {
            continue;
          }
          if (ch.sport_type && ch.sport_type !== sport) continue;
          let delta = 0;
          if (ch.challenge_type === "distance") delta = dist / 1000;
          else if (ch.challenge_type === "duration") delta = moving / 60;
          else if (ch.challenge_type === "activities") delta = 1;
          else if (ch.challenge_type === "elevation") delta = elev;
          if (delta > 0) {
            const nextProgress = Math.max(0, Number(p.progress_value ?? 0) - delta);
            const target = Number(ch.target_value ?? Infinity);
            await supabase
              .from("challenge_participants")
              .update({
                progress_value: Number(nextProgress.toFixed(2)),
                completed_at: nextProgress >= target ? p.completed_at : null,
              })
              .eq("challenge_id", p.challenge_id)
              .eq("user_id", user.id);
          }
        }

        await recomputePersonalRecordsForSport(user.id, sport);
      }

      await safeAuditInsert(supabase, {
        user_id: user.id,
        tool_name: "deleteActivity",
        target_type: "activity",
        target_id: payload.activityId,
        summary: `Deleted activity "${prev.title}"`,
        previous_state: {
          id: prev.id,
          title: prev.title,
          sport_type: prev.sport_type,
          distance_meters: prev.distance_meters,
          started_at: prev.started_at,
        },
        confirmed: true,
      });

      return NextResponse.json({ ok: true, summary: `Deleted activity "${prev.title}".` });
    }

    if (payload.kind === "delete_goal") {
      const { data: prev, error: prevErr } = await supabase
        .from("user_goals")
        .select("id, title, period, target_value, unit")
        .eq("id", payload.goalId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (prevErr) return NextResponse.json({ error: prevErr.message }, { status: 500 });
      if (!prev) {
        return NextResponse.json({ error: "Goal not found." }, { status: 404 });
      }
      const { error } = await supabase
        .from("user_goals")
        .delete()
        .eq("id", payload.goalId)
        .eq("user_id", user.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });

      await safeAuditInsert(supabase, {
        user_id: user.id,
        tool_name: "deleteGoal",
        target_type: "goal",
        target_id: payload.goalId,
        summary: `Deleted goal "${prev.title}"`,
        previous_state: prev,
        confirmed: true,
      });

      return NextResponse.json({ ok: true, summary: `Deleted goal "${prev.title}".` });
    }

    if (payload.kind === "update_profile") {
      if (!payload.updates || Object.keys(payload.updates).length === 0) {
        return NextResponse.json({ error: "No profile updates specified." }, { status: 400 });
      }

      const { data: prev, error: prevErr } = await supabase
        .from("profiles")
        .select("preferred_unit, weight_kg, max_heart_rate, resting_heart_rate, privacy_zone_meters")
        .eq("id", user.id)
        .maybeSingle();
      if (prevErr) return NextResponse.json({ error: prevErr.message }, { status: 500 });

      const effMax =
        payload.updates.max_heart_rate !== undefined
          ? payload.updates.max_heart_rate
          : prev?.max_heart_rate !== null && prev?.max_heart_rate !== undefined
            ? Number(prev.max_heart_rate)
            : null;
      const effRest =
        payload.updates.resting_heart_rate !== undefined
          ? payload.updates.resting_heart_rate
          : prev?.resting_heart_rate !== null && prev?.resting_heart_rate !== undefined
            ? Number(prev.resting_heart_rate)
            : null;
      if (effMax !== null && effRest !== null && effRest >= effMax) {
        return NextResponse.json(
          { error: "Resting heart rate must be lower than max heart rate." },
          { status: 400 }
        );
      }

      const { error } = await supabase
        .from("profiles")
        .update({ ...payload.updates, updated_at: new Date().toISOString() })
        .eq("id", user.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });

      await safeAuditInsert(supabase, {
        user_id: user.id,
        tool_name: "updateProfileSettings",
        target_type: "profile",
        target_id: user.id,
        summary: payload.summary,
        previous_state: prev ?? null,
        next_state: payload.updates,
        confirmed: true,
      });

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
