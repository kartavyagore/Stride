import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getTrustedClientIp } from "@/lib/security/webauthn";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const ip = getTrustedClientIp(request);
  const limit = await checkRateLimit(`beacon_view:${ip}`, 60, 60);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many beacon requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const { token } = await context.params;
  if (!token || !TOKEN_RE.test(token)) {
    return NextResponse.json({ error: "Invalid beacon token." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Live beacon requires server admin configuration." },
      { status: 503 }
    );
  }

  const { data: beacon, error } = await admin
    .from("live_beacons")
    .select(
      "title, sport_type, is_active, last_lat, last_lng, last_distance_meters, last_elapsed_sec, last_pace_sec_per_km, last_heart_rate, trail_coords, last_updated_at, expires_at, profiles(display_name)"
    )
    .eq("token", token)
    .maybeSingle();

  if (error || !beacon) {
    return NextResponse.json({ error: "Beacon link not found." }, { status: 404 });
  }

  const expired = Date.parse(String(beacon.expires_at)) < Date.now();
  const isActive = Boolean(beacon.is_active) && !expired;
  const profile = beacon.profiles as unknown as { display_name?: string } | null;

  return NextResponse.json({
    beacon: {
      athleteName: profile?.display_name || "Athlete",
      title: String(beacon.title),
      sportType: String(beacon.sport_type),
      isActive,
      expired,
      // Privacy hardening: strip exact live coordinates once stopped or expired
      lastLat: isActive ? beacon.last_lat : null,
      lastLng: isActive ? beacon.last_lng : null,
      distanceMeters: Number(beacon.last_distance_meters ?? 0),
      elapsedSec: Number(beacon.last_elapsed_sec ?? 0),
      paceSecPerKm: beacon.last_pace_sec_per_km !== null ? Number(beacon.last_pace_sec_per_km) : null,
      heartRate: isActive && beacon.last_heart_rate !== null ? Number(beacon.last_heart_rate) : null,
      trailCoords: isActive && Array.isArray(beacon.trail_coords) ? beacon.trail_coords : [],
      lastUpdatedAt: String(beacon.last_updated_at),
      expiresAt: String(beacon.expires_at),
    },
  });
}
