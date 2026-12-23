import { NextResponse } from "next/server";
import { buildDeterministicDebrief } from "@/features/ai-coach/debrief";
import {
  computeGradeAdjustedPace,
  computeHeartRateMetrics,
} from "@/features/analytics/sports-science";
import { computeActivityMetrics } from "@/features/gps/engine";
import {
  countGpsGapBreaks,
  fetchDemElevationCorrection,
  snapRouteToRoads,
} from "@/features/gps/enrichment";
import { fetchAllActivityPointRows } from "@/features/gps/pagination";
import { fetchActivityWeather } from "@/features/weather/open-meteo";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { finalizeActivitySchema } from "@/lib/validation/schemas";
import {
  recomputePersonalRecordsForSport,
  updatePersonalRecordsForActivity,
} from "@/services/activities";
import type { GpsPoint, SportType } from "@/types/domain";

export const maxDuration = 30;

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`finalize:${user.id}`, 20, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Too many finalize requests." }, { status: 429 });
  }

  const json = await request.json().catch(() => null);
  const parsed = finalizeActivitySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid activity finalize payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const input = parsed.data;

  // Lookup activity belonging strictly to this user (including prior state for idempotency)
  const { data: activity, error: findError } = await supabase
    .from("activities")
    .select(
      "id, status, sport_type, distance_meters, moving_time_sec, elevation_gain_m, gear_id, started_at, ai_debrief"
    )
    .eq("user_id", user.id)
    .eq("client_session_id", input.sessionId)
    .maybeSingle();

  if (findError || !activity) {
    return NextResponse.json(
      { error: "No synced GPS points found for this session. Wait for sync to complete and retry." },
      { status: 404 }
    );
  }

  const activityId = String(activity.id);
  const wasCompleted = activity.status === "completed";
  const prevSportType = activity.sport_type as SportType;
  const prevGearId = activity.gear_id ? String(activity.gear_id) : null;
  const prevDistanceMeters = Number(activity.distance_meters ?? 0);
  const prevMovingTimeSec = Number(activity.moving_time_sec ?? 0);
  const prevElevationGainM = Number(activity.elevation_gain_m ?? 0);
  const storedStartedAt = String(activity.started_at || input.startedAt);
  const existingDebrief = (activity.ai_debrief as Record<string, unknown> | null) ?? {};

  // Verify gearId belongs strictly to this user before writing it onto the activity
  if (input.gearId) {
    const { data: ownedGear, error: gearLookupErr } = await supabase
      .from("gear_items")
      .select("id")
      .eq("id", input.gearId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (gearLookupErr) {
      return NextResponse.json({ error: gearLookupErr.message }, { status: 500 });
    }
    if (!ownedGear) {
      return NextResponse.json({ error: "Selected gear item not found." }, { status: 400 });
    }
  }

  // Pull user weight & HR profile bounds for MET calories and HR zones
  const { data: profile } = await supabase
    .from("profiles")
    .select("weight_kg, max_heart_rate, resting_heart_rate")
    .eq("id", user.id)
    .maybeSingle();

  // Pull ALL stored GPS points using .range() pagination to avoid PostgREST's 1,000-row cap
  const { rows: pointRows, error: pointsError } = await fetchAllActivityPointRows(
    supabase,
    activityId,
    { userId: user.id }
  );

  if (pointsError) {
    return NextResponse.json(
      { error: "Failed to retrieve stored GPS points." },
      { status: 500 }
    );
  }

  const points: GpsPoint[] = pointRows.map((r) => ({
    clientPointId: String(r.client_point_id),
    sessionId: input.sessionId,
    seq: Number(r.seq),
    segmentIndex: Number(r.segment_index ?? 0),
    recordedAt: String(r.recorded_at),
    timestampMs: Date.parse(String(r.recorded_at)),
    lat: Number(r.lat),
    lng: Number(r.lng),
    altitudeM: r.altitude_m !== null ? Number(r.altitude_m) : null,
    accuracyM: r.accuracy_m !== null ? Number(r.accuracy_m) : null,
    altitudeAccuracyM: r.altitude_accuracy_m !== null ? Number(r.altitude_accuracy_m) : null,
    speedMps: r.speed_mps !== null ? Number(r.speed_mps) : null,
    headingDeg: r.heading_deg !== null ? Number(r.heading_deg) : null,
    heartRate: r.heart_rate !== null ? Number(r.heart_rate) : null,
    cadence: r.cadence !== null ? Number(r.cadence) : null,
    isFilteredOut: Boolean(r.is_filtered_out),
    filterReason: r.filter_reason ? String(r.filter_reason) : null,
  }));

  const metrics = computeActivityMetrics(points, input.sportType, {
    userWeightKg: profile?.weight_kg ? Number(profile.weight_kg) : null,
    pausedTimeSec: input.pausedTimeSec,
    wasInterrupted: input.wasInterrupted,
  });

  const endedAt =
    input.endedAt ||
    (points.length > 0 ? points[points.length - 1].recordedAt : new Date().toISOString());

  // Compute sports-science enrichments
  const gapSecPerKm = computeGradeAdjustedPace(points);
  const hrMetrics = computeHeartRateMetrics(points, {
    maxHr: profile?.max_heart_rate ? Number(profile.max_heart_rate) : undefined,
    restingHr: profile?.resting_heart_rate ? Number(profile.resting_heart_rate) : undefined,
  });

  // Run weather (using authoritative DB started_at), OSRM snap-to-road, and DEM elevation in parallel
  const firstAccepted = points.find((p) => !p.isFilteredOut);
  const [weather, mapMatch, demElevation] = await Promise.all([
    firstAccepted
      ? fetchActivityWeather(firstAccepted.lat, firstAccepted.lng, storedStartedAt)
      : Promise.resolve(null),
    snapRouteToRoads(points, input.sportType, metrics.distanceMeters),
    fetchDemElevationCorrection(points),
  ]);

  const finalElevationGainM = demElevation ? demElevation.elevationGainM : metrics.elevationGainM;
  const finalElevationLossM = demElevation ? demElevation.elevationLossM : metrics.elevationLossM;
  const finalMinAltitudeM = demElevation ? demElevation.minAltitudeM : metrics.minAltitudeM;
  const finalMaxAltitudeM = demElevation ? demElevation.maxAltitudeM : metrics.maxAltitudeM;
  const finalSummaryPolyline = mapMatch ? mapMatch.matchedPolyline : metrics.summaryPolyline;

  const baseDebrief = buildDeterministicDebrief({
    sportType: input.sportType,
    distanceMeters: metrics.distanceMeters,
    movingTimeSec: metrics.movingTimeSec,
    avgPaceSecPerKm: metrics.avgPaceSecPerKm,
    splits: metrics.splits,
    elevationGainM: finalElevationGainM,
    avgHeartRate: metrics.avgHeartRate,
    cardiacDriftPct: hrMetrics?.cardiacDriftPct ?? null,
    rpe: input.rpe ?? null,
    weather,
    missingDataNotes: metrics.missingDataNotes,
  });

  // Preserve journalPhotos and voiceNotes across re-finalizations
  const debrief = {
    ...existingDebrief,
    ...baseDebrief,
    gpsEnrichment: {
      rawDistanceMeters: metrics.distanceMeters,
      mapMatchedDistanceMeters: mapMatch?.matchedDistanceMeters ?? null,
      mapMatchedProvider: mapMatch?.provider ?? null,
      mapMatchedConfidence: mapMatch?.confidence ?? null,
      rawElevationGainM: metrics.elevationGainM,
      rawElevationLossM: metrics.elevationLossM,
      demElevationGainM: demElevation?.elevationGainM ?? null,
      demElevationLossM: demElevation?.elevationLossM ?? null,
      demMinAltitudeM: demElevation?.minAltitudeM ?? null,
      demMaxAltitudeM: demElevation?.maxAltitudeM ?? null,
      demProvider: demElevation?.provider ?? null,
      gapBreakCount: countGpsGapBreaks(points),
    },
  };

  const { data: updated, error: updateError } = await supabase
    .from("activities")
    .update({
      title: input.title,
      description: input.description ?? null,
      sport_type: input.sportType,
      status: "completed",
      visibility: input.visibility,
      ended_at: endedAt,
      elapsed_time_sec: metrics.elapsedTimeSec,
      moving_time_sec: metrics.movingTimeSec,
      paused_time_sec: metrics.pausedTimeSec,
      distance_meters: metrics.distanceMeters,
      elevation_gain_m: finalElevationGainM,
      elevation_loss_m: finalElevationLossM,
      min_altitude_m: finalMinAltitudeM,
      max_altitude_m: finalMaxAltitudeM,
      avg_speed_mps: metrics.avgSpeedMps,
      max_speed_mps: metrics.maxSpeedMps,
      avg_pace_sec_per_km: metrics.avgPaceSecPerKm,
      best_pace_sec_per_km: metrics.bestPaceSecPerKm,
      avg_heart_rate: metrics.avgHeartRate,
      max_heart_rate: metrics.maxHeartRate,
      estimated_calories: metrics.estimatedCalories,
      summary_polyline: finalSummaryPolyline,
      point_count: metrics.pointCount,
      filtered_point_count: metrics.filteredPointCount,
      gps_quality_score: metrics.gpsQualityScore,
      missing_data_notes: metrics.missingDataNotes,
      rpe: input.rpe ?? null,
      gear_id: input.gearId ?? null,
      weather_data: weather,
      ai_debrief: debrief,
      grade_adjusted_pace_sec_per_km: gapSecPerKm,
      trimp_load: hrMetrics?.trimpLoad ?? null,
      hr_zone_seconds: hrMetrics?.zones ?? null,
      aerobic_efficiency: hrMetrics?.aerobicEfficiency ?? null,
      cardiac_drift_pct: hrMetrics?.cardiacDriftPct ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", activityId)
    .eq("user_id", user.id)
    .select("*")
    .single();

  if (updateError || !updated) {
    return NextResponse.json(
      { error: updateError?.message || "Failed to finalize activity." },
      { status: 500 }
    );
  }

  // Deactivate any active live safety beacon only AFTER finalize update succeeds
  const { error: beaconErr } = await supabase
    .from("live_beacons")
    .update({ is_active: false, last_updated_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("session_id", input.sessionId);
  if (beaconErr) {
    console.error("[finalize] beacon deactivate failed:", beaconErr.message);
  }

  // Idempotent gear mileage reconciliation (handles retries and gear switches)
  const newGearId = input.gearId ?? null;
  const adjustGearDistance = async (gearId: string, deltaMeters: number) => {
    if (Math.abs(deltaMeters) < 0.01) return;
    const { data: gear, error: gErr } = await supabase
      .from("gear_items")
      .select("total_distance_meters")
      .eq("id", gearId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (gErr || !gear) return;
    const nextMeters = Math.max(0, Number(gear.total_distance_meters ?? 0) + deltaMeters);
    const { error: uErr } = await supabase
      .from("gear_items")
      .update({ total_distance_meters: nextMeters })
      .eq("id", gearId)
      .eq("user_id", user.id);
    if (uErr) console.error("[finalize] gear update failed:", uErr.message);
  };

  if (!wasCompleted) {
    if (newGearId && metrics.distanceMeters > 0) {
      await adjustGearDistance(newGearId, metrics.distanceMeters);
    }
  } else if (prevGearId === newGearId) {
    if (newGearId) {
      await adjustGearDistance(newGearId, metrics.distanceMeters - prevDistanceMeters);
    }
  } else {
    if (prevGearId && prevDistanceMeters > 0) {
      await adjustGearDistance(prevGearId, -prevDistanceMeters);
    }
    if (newGearId && metrics.distanceMeters > 0) {
      await adjustGearDistance(newGearId, metrics.distanceMeters);
    }
  }

  // Replace splits safely: backup existing rows and restore on insert failure
  const { data: previousSplits } = await supabase
    .from("activity_splits")
    .select("*")
    .eq("activity_id", activityId)
    .eq("user_id", user.id);

  const { error: deleteSplitsErr } = await supabase
    .from("activity_splits")
    .delete()
    .eq("activity_id", activityId)
    .eq("user_id", user.id);
  if (deleteSplitsErr) {
    return NextResponse.json(
      { error: `Failed to replace activity splits: ${deleteSplitsErr.message}` },
      { status: 500 }
    );
  }

  if (metrics.splits.length > 0) {
    const { error: insertSplitsErr } = await supabase.from("activity_splits").insert(
      metrics.splits.map((s) => ({
        activity_id: activityId,
        user_id: user.id,
        split_number: s.splitNumber,
        distance_meters: s.distanceMeters,
        elapsed_time_sec: s.elapsedTimeSec,
        moving_time_sec: s.movingTimeSec,
        avg_pace_sec_per_km: s.avgPaceSecPerKm,
        avg_speed_mps: s.avgSpeedMps,
        elevation_delta_m: s.elevationDeltaM,
        avg_heart_rate: s.avgHeartRate,
        start_seq: s.startSeq,
        end_seq: s.endSeq,
      }))
    );
    if (insertSplitsErr) {
      // Best-effort restore of previous splits so no split data is silently lost
      if (previousSplits && previousSplits.length > 0) {
        await supabase.from("activity_splits").insert(
          previousSplits.map((row) => {
            const rest = { ...(row as Record<string, unknown>) };
            delete rest.id;
            return rest;
          })
        );
      }
      return NextResponse.json(
        { error: `Failed to store activity splits: ${insertSplitsErr.message}` },
        { status: 500 }
      );
    }
  }

  // Update PRs (recompute from scratch on re-finalize or sport change so stale PRs clear)
  if (wasCompleted) {
    await recomputePersonalRecordsForSport(user.id, input.sportType);
    if (prevSportType !== input.sportType) {
      await recomputePersonalRecordsForSport(user.id, prevSportType);
    }
  } else {
    await updatePersonalRecordsForActivity(user.id, {
      id: activityId,
      sportType: input.sportType,
      distanceMeters: metrics.distanceMeters,
      movingTimeSec: metrics.movingTimeSec,
      elevationGainM: finalElevationGainM,
      avgPaceSecPerKm: metrics.avgPaceSecPerKm,
      startedAt: String(updated.started_at),
      points,
    });
  }

  // Idempotent challenge progress reconciliation (uses delta on re-finalize)
  const { data: participations } = await supabase
    .from("challenge_participants")
    .select(
      "challenge_id, progress_value, completed_at, challenges(sport_type, challenge_type, target_value, starts_at, ends_at)"
    )
    .eq("user_id", user.id);

  const actTime = Date.parse(String(updated.started_at));
  const valueForChallenge = (
    type: unknown,
    dist: number,
    moving: number,
    elev: number
  ): number => {
    if (type === "distance") return dist / 1000;
    if (type === "duration") return moving / 60;
    if (type === "activities") return 1;
    if (type === "elevation") return elev;
    return 0;
  };

  for (const p of participations ?? []) {
    const ch = p.challenges as unknown as Record<string, unknown> | null;
    if (!ch) continue;
    const chStart = Date.parse(String(ch.starts_at));
    const chEnd = Date.parse(String(ch.ends_at));
    if (actTime < chStart || actTime > chEnd) continue;

    const prevMatches = wasCompleted && (!ch.sport_type || ch.sport_type === prevSportType);
    const nextMatches = !ch.sport_type || ch.sport_type === input.sportType;

    const prevContribution = prevMatches
      ? valueForChallenge(ch.challenge_type, prevDistanceMeters, prevMovingTimeSec, prevElevationGainM)
      : 0;
    const nextContribution = nextMatches
      ? valueForChallenge(ch.challenge_type, metrics.distanceMeters, metrics.movingTimeSec, finalElevationGainM)
      : 0;
    const delta = nextContribution - prevContribution;

    if (Math.abs(delta) >= 0.001) {
      const nextProgress = Math.max(0, Number(p.progress_value ?? 0) + delta);
      const target = Number(ch.target_value ?? Infinity);
      const completed = nextProgress >= target;
      const { error: chErr } = await supabase
        .from("challenge_participants")
        .update({
          progress_value: Number(nextProgress.toFixed(2)),
          completed_at: completed ? (p.completed_at ?? new Date().toISOString()) : null,
        })
        .eq("challenge_id", p.challenge_id)
        .eq("user_id", user.id);
      if (chErr) console.error("[finalize] challenge progress update failed:", chErr.message);
    }
  }

  return NextResponse.json({
    ok: true,
    activity: updated,
    splits: metrics.splits,
    missingDataNotes: metrics.missingDataNotes,
  });
}
