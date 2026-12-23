import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { syncPointsBatchSchema } from "@/lib/validation/schemas";

export const maxDuration = 30;

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`gps_sync:${user.id}`, 60, 60);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Points remain queued locally and will retry shortly." },
      { status: 429, headers: { "Retry-After": "15" } }
    );
  }

  const json = await request.json().catch(() => null);
  const parsed = syncPointsBatchSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid GPS batch payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { sessionId, sportType, startedAt, title, points } = parsed.data;

  // Idempotently ensure the parent recording activity exists for this user + client_session_id
  const { data: existingActivity, error: findError } = await supabase
    .from("activities")
    .select("id, status")
    .eq("user_id", user.id)
    .eq("client_session_id", sessionId)
    .maybeSingle();

  if (findError) {
    return NextResponse.json(
      { error: `Failed to check activity session: ${findError.message}` },
      { status: 500 }
    );
  }

  let activityId: string;

  if (existingActivity) {
    const existingStatus = String(existingActivity.status);
    if (existingStatus === "completed" || existingStatus === "discarded") {
      return NextResponse.json(
        { error: `Cannot append GPS points to a ${existingStatus} activity.` },
        { status: 409 }
      );
    }
    activityId = String(existingActivity.id);
  } else {
    const sportTitle = sportType.charAt(0).toUpperCase() + sportType.slice(1);
    const { data: created, error: createError } = await supabase
      .from("activities")
      .insert({
        user_id: user.id,
        client_session_id: sessionId,
        title: title || `${sportTitle} Activity`,
        sport_type: sportType,
        status: "recording",
        visibility: "followers",
        source: "web_gps",
        started_at: startedAt,
      })
      .select("id")
      .single();

    if (createError || !created) {
      // Handle rare concurrent creation race
      const { data: retry } = await supabase
        .from("activities")
        .select("id")
        .eq("user_id", user.id)
        .eq("client_session_id", sessionId)
        .maybeSingle();
      if (!retry) {
        return NextResponse.json(
          { error: createError?.message || "Could not create activity session." },
          { status: 500 }
        );
      }
      activityId = String(retry.id);
    } else {
      activityId = String(created.id);
    }
  }

  // Upsert points with ignoreDuplicates enforcing (activity_id, client_point_id) uniqueness
  const rows = points.map((p) => ({
    activity_id: activityId,
    user_id: user.id,
    client_point_id: p.clientPointId,
    seq: p.seq,
    segment_index: p.segmentIndex,
    recorded_at: p.recordedAt,
    lat: p.lat,
    lng: p.lng,
    altitude_m: p.altitudeM ?? null,
    accuracy_m: p.accuracyM ?? null,
    altitude_accuracy_m: p.altitudeAccuracyM ?? null,
    speed_mps: p.speedMps ?? null,
    heading_deg: p.headingDeg ?? null,
    heart_rate: p.heartRate ?? null,
    cadence: p.cadence ?? null,
    is_filtered_out: p.isFilteredOut,
    filter_reason: p.filterReason ?? null,
  }));

  const { error: insertError } = await supabase
    .from("activity_points")
    .upsert(rows, {
      onConflict: "activity_id,client_point_id",
      ignoreDuplicates: true,
    });

  if (insertError) {
    return NextResponse.json(
      { error: `Failed to store GPS points: ${insertError.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    activityId,
    acceptedBatchCount: rows.length,
    remainingRateLimit: limit.remaining,
  });
}
