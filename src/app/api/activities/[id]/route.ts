import { NextResponse } from "next/server";
import { createSupabaseAdminClient, getAuthenticatedUser } from "@/lib/supabase/server";
import { updateActivitySchema } from "@/lib/validation/schemas";
import {
  getActivityDetail,
  recomputePersonalRecordsForSport,
} from "@/services/activities";
import type { JournalPhotoPin, SportType } from "@/types/domain";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET_NAME = "activity-media";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid activity ID." }, { status: 400 });
  }

  const activity = await getActivityDetail(id, user.id);
  if (!activity) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }

  return NextResponse.json({ activity });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid activity ID." }, { status: 400 });
  }

  const json = await request.json().catch(() => null);
  const parsed = updateActivitySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid update payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.title !== undefined) updates.title = parsed.data.title;
  if (parsed.data.description !== undefined) updates.description = parsed.data.description;
  if (parsed.data.sportType !== undefined) updates.sport_type = parsed.data.sportType;
  if (parsed.data.visibility !== undefined) updates.visibility = parsed.data.visibility;

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No fields provided to update." }, { status: 400 });
  }

  let prevSportType: SportType | null = null;
  if (parsed.data.sportType !== undefined) {
    const { data: existing } = await supabase
      .from("activities")
      .select("sport_type")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ error: "Activity not found or forbidden." }, { status: 404 });
    }
    prevSportType = existing.sport_type as SportType;
  }

  const { data, error } = await supabase
    .from("activities")
    .update(updates)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message || "Activity not found or forbidden." },
      { status: error ? 500 : 404 }
    );
  }

  // Recompute PRs when sport_type changes so old/new sport records stay accurate
  if (prevSportType && parsed.data.sportType && prevSportType !== parsed.data.sportType) {
    await Promise.all([
      recomputePersonalRecordsForSport(user.id, prevSportType),
      recomputePersonalRecordsForSport(user.id, parsed.data.sportType),
    ]);
  }

  return NextResponse.json({ activity: data });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid activity ID." }, { status: 400 });
  }

  const { data: existing, error: findErr } = await supabase
    .from("activities")
    .select(
      "id, sport_type, status, distance_meters, moving_time_sec, elevation_gain_m, gear_id, started_at, ai_debrief"
    )
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (findErr) {
    return NextResponse.json({ error: findErr.message }, { status: 500 });
  }
  if (!existing) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }

  const { error } = await supabase
    .from("activities")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Remove orphaned journal photos from Storage
  const debrief = existing.ai_debrief as { journalPhotos?: JournalPhotoPin[] } | null;
  const storagePaths = (debrief?.journalPhotos ?? [])
    .map((p) => p.storagePath)
    .filter((p): p is string => Boolean(p));
  if (storagePaths.length > 0) {
    const admin = createSupabaseAdminClient();
    await admin?.storage
      .from(BUCKET_NAME)
      .remove(storagePaths)
      .catch((err) => console.error("[DELETE activity] storage cleanup failed:", err));
  }

  if (existing.status === "completed") {
    const dist = Number(existing.distance_meters ?? 0);
    const moving = Number(existing.moving_time_sec ?? 0);
    const elev = Number(existing.elevation_gain_m ?? 0);
    const sport = existing.sport_type as SportType;

    // Decrement gear mileage
    if (existing.gear_id && dist > 0) {
      const { data: gear } = await supabase
        .from("gear_items")
        .select("total_distance_meters")
        .eq("id", String(existing.gear_id))
        .eq("user_id", user.id)
        .maybeSingle();
      if (gear) {
        const nextDist = Math.max(0, Number(gear.total_distance_meters ?? 0) - dist);
        const { error: gearErr } = await supabase
          .from("gear_items")
          .update({ total_distance_meters: nextDist })
          .eq("id", String(existing.gear_id))
          .eq("user_id", user.id);
        if (gearErr) console.error("[DELETE activity] gear decrement failed:", gearErr.message);
      }
    }

    // Decrement matching joined challenge progress
    const { data: participations } = await supabase
      .from("challenge_participants")
      .select(
        "challenge_id, progress_value, completed_at, challenges(sport_type, challenge_type, target_value, starts_at, ends_at)"
      )
      .eq("user_id", user.id);
    const actTime = Date.parse(String(existing.started_at));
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
        const stillCompleted = nextProgress >= target;
        const { error: chErr } = await supabase
          .from("challenge_participants")
          .update({
            progress_value: Number(nextProgress.toFixed(2)),
            completed_at: stillCompleted ? p.completed_at : null,
          })
          .eq("challenge_id", p.challenge_id)
          .eq("user_id", user.id);
        if (chErr) console.error("[DELETE activity] challenge decrement failed:", chErr.message);
      }
    }

    // Recompute PRs so deleted outlier activities don't leave bogus records
    await recomputePersonalRecordsForSport(user.id, sport);
  }

  return NextResponse.json({ ok: true });
}
