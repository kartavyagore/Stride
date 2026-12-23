import crypto from "crypto";
import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { updateBeaconSchema } from "@/lib/validation/schemas";

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`beacon:${user.id}`, 40, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded." }, { status: 429 });
  }

  const json = await request.json().catch(() => null);
  const parsed = updateBeaconSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid beacon payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const expiresAt = new Date(Date.now() + 6 * 3600 * 1000).toISOString();

  const { data: existing, error: findErr } = await supabase
    .from("live_beacons")
    .select("id, token")
    .eq("user_id", user.id)
    .eq("session_id", d.sessionId)
    .maybeSingle();

  if (findErr) return NextResponse.json({ error: findErr.message }, { status: 500 });

  if (existing) {
    const { error } = await supabase
      .from("live_beacons")
      .update({
        is_active: true,
        last_lat: d.lat ?? null,
        last_lng: d.lng ?? null,
        last_distance_meters: d.distanceMeters,
        last_elapsed_sec: d.elapsedSec,
        last_pace_sec_per_km: d.paceSecPerKm ?? null,
        last_heart_rate: d.heartRate ?? null,
        trail_coords: (d.trailCoords ?? []).slice(-300),
        last_updated_at: new Date().toISOString(),
        expires_at: expiresAt,
      })
      .eq("id", existing.id)
      .eq("user_id", user.id);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, token: existing.token });
  }

  const token = crypto.randomBytes(18).toString("base64url");
  const { error } = await supabase.from("live_beacons").insert({
    user_id: user.id,
    token,
    session_id: d.sessionId,
    sport_type: d.sportType,
    title: d.title,
    is_active: true,
    last_lat: d.lat ?? null,
    last_lng: d.lng ?? null,
    last_distance_meters: d.distanceMeters,
    last_elapsed_sec: d.elapsedSec,
    last_pace_sec_per_km: d.paceSecPerKm ?? null,
    last_heart_rate: d.heartRate ?? null,
    trail_coords: (d.trailCoords ?? []).slice(-300),
    expires_at: expiresAt,
  });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, token }, { status: 201 });
}

export async function DELETE(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const sessionId = searchParams.get("sessionId");
  if (!sessionId) {
    return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  }

  const { error } = await supabase
    .from("live_beacons")
    .update({ is_active: false, last_updated_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("session_id", sessionId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
