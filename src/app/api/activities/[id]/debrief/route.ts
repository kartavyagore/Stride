import { NextResponse } from "next/server";
import { buildDeterministicDebrief } from "@/features/ai-coach/debrief";
import {
  computeGradeAdjustedPace,
  computeHeartRateMetrics,
} from "@/features/analytics/sports-science";
import { fetchActivityWeather } from "@/features/weather/open-meteo";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { getActivityDetail } from "@/services/activities";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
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

  const activity = await getActivityDetail(id, user.id);
  if (!activity || activity.userId !== user.id) {
    return NextResponse.json({ error: "Activity not found or forbidden." }, { status: 404 });
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("max_heart_rate, resting_heart_rate")
    .eq("id", user.id)
    .maybeSingle();

  const firstPt = activity.points.find((p) => !p.isFilteredOut);
  const fetchedWeather = firstPt
    ? await fetchActivityWeather(firstPt.lat, firstPt.lng, activity.startedAt)
    : null;
  // Preserve existing weather snapshot when Open-Meteo is unavailable or returns null
  const weather = fetchedWeather ?? activity.weatherData ?? null;

  const computedGap = computeGradeAdjustedPace(activity.points);
  const computedHrMetrics = computeHeartRateMetrics(activity.points, {
    maxHr: profile?.max_heart_rate ? Number(profile.max_heart_rate) : undefined,
    restingHr: profile?.resting_heart_rate ? Number(profile.resting_heart_rate) : undefined,
  });

  // Preserve previously saved enrichments if points failed to load or returned null
  const hasPoints = activity.points.length >= 3;
  const gap = computedGap ?? activity.gradeAdjustedPaceSecPerKm ?? null;
  const trimpLoad = hasPoints
    ? (computedHrMetrics?.trimpLoad ?? activity.trimpLoad ?? null)
    : (activity.trimpLoad ?? null);
  const hrZones = hasPoints
    ? (computedHrMetrics?.zones ?? activity.hrZoneSeconds ?? null)
    : (activity.hrZoneSeconds ?? null);
  const aerobicEfficiency = hasPoints
    ? (computedHrMetrics?.aerobicEfficiency ?? activity.aerobicEfficiency ?? null)
    : (activity.aerobicEfficiency ?? null);
  const cardiacDriftPct = hasPoints
    ? (computedHrMetrics?.cardiacDriftPct ?? activity.cardiacDriftPct ?? null)
    : (activity.cardiacDriftPct ?? null);

  const baseDebrief = buildDeterministicDebrief({
    sportType: activity.sportType,
    distanceMeters: activity.distanceMeters,
    movingTimeSec: activity.movingTimeSec,
    avgPaceSecPerKm: activity.avgPaceSecPerKm,
    splits: activity.splits,
    elevationGainM: activity.elevationGainM,
    avgHeartRate: activity.avgHeartRate,
    cardiacDriftPct,
    rpe: activity.rpe ?? null,
    weather,
    missingDataNotes: activity.missingDataNotes,
  });

  // Preserve journalPhotos, voiceNotes, and gpsEnrichment on refresh
  const existingDebrief = activity.aiDebrief ?? {};
  const debrief = {
    ...existingDebrief,
    ...baseDebrief,
  };

  const { error: updateErr } = await supabase
    .from("activities")
    .update({
      weather_data: weather,
      ai_debrief: debrief,
      grade_adjusted_pace_sec_per_km: gap,
      trimp_load: trimpLoad,
      hr_zone_seconds: hrZones,
      aerobic_efficiency: aerobicEfficiency,
      cardiac_drift_pct: cardiacDriftPct,
    })
    .eq("id", id)
    .eq("user_id", user.id);

  if (updateErr) {
    return NextResponse.json(
      { error: `Failed to save refreshed debrief: ${updateErr.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    weather,
    debrief,
    gradeAdjustedPaceSecPerKm: gap,
    hrMetrics: computedHrMetrics,
  });
}
