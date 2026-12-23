import { NextResponse } from "next/server";
import { buildDeterministicDebrief } from "@/features/ai-coach/debrief";
import {
  computeGradeAdjustedPace,
  computeHeartRateMetrics,
} from "@/features/analytics/sports-science";
import { fetchActivityWeather } from "@/features/weather/open-meteo";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { getActivityDetail } from "@/services/activities";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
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
  const weather = firstPt
    ? await fetchActivityWeather(firstPt.lat, firstPt.lng, activity.startedAt)
    : activity.weatherData ?? null;

  const gap = computeGradeAdjustedPace(activity.points);
  const hrMetrics = computeHeartRateMetrics(activity.points, {
    maxHr: profile?.max_heart_rate ? Number(profile.max_heart_rate) : undefined,
    restingHr: profile?.resting_heart_rate ? Number(profile.resting_heart_rate) : undefined,
  });

  const baseDebrief = buildDeterministicDebrief({
    sportType: activity.sportType,
    distanceMeters: activity.distanceMeters,
    movingTimeSec: activity.movingTimeSec,
    avgPaceSecPerKm: activity.avgPaceSecPerKm,
    splits: activity.splits,
    elevationGainM: activity.elevationGainM,
    avgHeartRate: activity.avgHeartRate,
    cardiacDriftPct: hrMetrics?.cardiacDriftPct ?? null,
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

  await supabase
    .from("activities")
    .update({
      weather_data: weather,
      ai_debrief: debrief,
      grade_adjusted_pace_sec_per_km: gap,
      trimp_load: hrMetrics?.trimpLoad ?? null,
      hr_zone_seconds: hrMetrics?.zones ?? null,
      aerobic_efficiency: hrMetrics?.aerobicEfficiency ?? null,
      cardiac_drift_pct: hrMetrics?.cardiacDriftPct ?? null,
    })
    .eq("id", id)
    .eq("user_id", user.id);

  return NextResponse.json({
    ok: true,
    weather,
    debrief,
    gradeAdjustedPaceSecPerKm: gap,
    hrMetrics,
  });
}
