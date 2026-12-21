import {
  computeActivityMetrics,
  decodePolyline,
  encodePolyline,
  trimRouteForPrivacy,
} from "@/features/gps/engine";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  ActivityDetail,
  ActivitySplit,
  ActivityStatus,
  ActivitySummary,
  GpsPoint,
  MissingDataNote,
  PersonalRecord,
  SportType,
  VisibilityLevel,
} from "@/types/domain";

function mapActivityRow(row: Record<string, unknown>): ActivitySummary {
  const profileRaw = row.profiles as Record<string, unknown> | null | undefined;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    clientSessionId: String(row.client_session_id),
    title: String(row.title),
    description: row.description ? String(row.description) : null,
    sportType: row.sport_type as SportType,
    status: row.status as ActivityStatus,
    visibility: row.visibility as VisibilityLevel,
    source: row.source as ActivitySummary["source"],
    startedAt: String(row.started_at),
    endedAt: row.ended_at ? String(row.ended_at) : null,
    elapsedTimeSec: Number(row.elapsed_time_sec ?? 0),
    movingTimeSec: Number(row.moving_time_sec ?? 0),
    pausedTimeSec: Number(row.paused_time_sec ?? 0),
    distanceMeters: Number(row.distance_meters ?? 0),
    elevationGainM: Number(row.elevation_gain_m ?? 0),
    elevationLossM: Number(row.elevation_loss_m ?? 0),
    minAltitudeM: row.min_altitude_m !== null && row.min_altitude_m !== undefined ? Number(row.min_altitude_m) : null,
    maxAltitudeM: row.max_altitude_m !== null && row.max_altitude_m !== undefined ? Number(row.max_altitude_m) : null,
    avgSpeedMps: Number(row.avg_speed_mps ?? 0),
    maxSpeedMps: Number(row.max_speed_mps ?? 0),
    avgPaceSecPerKm: row.avg_pace_sec_per_km !== null && row.avg_pace_sec_per_km !== undefined ? Number(row.avg_pace_sec_per_km) : null,
    bestPaceSecPerKm: row.best_pace_sec_per_km !== null && row.best_pace_sec_per_km !== undefined ? Number(row.best_pace_sec_per_km) : null,
    avgHeartRate: row.avg_heart_rate !== null && row.avg_heart_rate !== undefined ? Number(row.avg_heart_rate) : null,
    maxHeartRate: row.max_heart_rate !== null && row.max_heart_rate !== undefined ? Number(row.max_heart_rate) : null,
    estimatedCalories: row.estimated_calories !== null && row.estimated_calories !== undefined ? Number(row.estimated_calories) : null,
    summaryPolyline: row.summary_polyline ? String(row.summary_polyline) : null,
    pointCount: Number(row.point_count ?? 0),
    filteredPointCount: Number(row.filtered_point_count ?? 0),
    gpsQualityScore: row.gps_quality_score !== null && row.gps_quality_score !== undefined ? Number(row.gps_quality_score) : null,
    missingDataNotes: Array.isArray(row.missing_data_notes)
      ? (row.missing_data_notes as MissingDataNote[])
      : [],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    rpe: row.rpe !== null && row.rpe !== undefined ? Number(row.rpe) : null,
    gearId: row.gear_id ? String(row.gear_id) : null,
    weatherData: (row.weather_data as ActivitySummary["weatherData"]) ?? null,
    aiDebrief: (row.ai_debrief as ActivitySummary["aiDebrief"]) ?? null,
    gradeAdjustedPaceSecPerKm:
      row.grade_adjusted_pace_sec_per_km !== null &&
      row.grade_adjusted_pace_sec_per_km !== undefined
        ? Number(row.grade_adjusted_pace_sec_per_km)
        : null,
    trimpLoad:
      row.trimp_load !== null && row.trimp_load !== undefined
        ? Number(row.trimp_load)
        : null,
    hrZoneSeconds: (row.hr_zone_seconds as ActivitySummary["hrZoneSeconds"]) ?? null,
    aerobicEfficiency:
      row.aerobic_efficiency !== null && row.aerobic_efficiency !== undefined
        ? Number(row.aerobic_efficiency)
        : null,
    cardiacDriftPct:
      row.cardiac_drift_pct !== null && row.cardiac_drift_pct !== undefined
        ? Number(row.cardiac_drift_pct)
        : null,
    author: profileRaw
      ? {
          id: String(profileRaw.id),
          username: String(profileRaw.username),
          displayName: String(profileRaw.display_name),
          avatarUrl: profileRaw.avatar_url ? String(profileRaw.avatar_url) : null,
        }
      : undefined,
  };
}

function mapPointRow(row: Record<string, unknown>, sessionId: string): GpsPoint {
  const recordedAt = String(row.recorded_at);
  return {
    clientPointId: String(row.client_point_id),
    sessionId,
    seq: Number(row.seq),
    segmentIndex: Number(row.segment_index ?? 0),
    recordedAt,
    timestampMs: Date.parse(recordedAt),
    lat: Number(row.lat),
    lng: Number(row.lng),
    altitudeM: row.altitude_m !== null && row.altitude_m !== undefined ? Number(row.altitude_m) : null,
    accuracyM: row.accuracy_m !== null && row.accuracy_m !== undefined ? Number(row.accuracy_m) : null,
    altitudeAccuracyM:
      row.altitude_accuracy_m !== null && row.altitude_accuracy_m !== undefined
        ? Number(row.altitude_accuracy_m)
        : null,
    speedMps: row.speed_mps !== null && row.speed_mps !== undefined ? Number(row.speed_mps) : null,
    headingDeg: row.heading_deg !== null && row.heading_deg !== undefined ? Number(row.heading_deg) : null,
    heartRate: row.heart_rate !== null && row.heart_rate !== undefined ? Number(row.heart_rate) : null,
    cadence: row.cadence !== null && row.cadence !== undefined ? Number(row.cadence) : null,
    isFilteredOut: Boolean(row.is_filtered_out),
    filterReason: row.filter_reason ? String(row.filter_reason) : null,
    synced: true,
  };
}

function mapSplitRow(row: Record<string, unknown>): ActivitySplit {
  return {
    splitNumber: Number(row.split_number),
    distanceMeters: Number(row.distance_meters),
    elapsedTimeSec: Number(row.elapsed_time_sec),
    movingTimeSec: Number(row.moving_time_sec),
    avgPaceSecPerKm: row.avg_pace_sec_per_km !== null ? Number(row.avg_pace_sec_per_km) : null,
    avgSpeedMps: row.avg_speed_mps !== null ? Number(row.avg_speed_mps) : null,
    elevationDeltaM: Number(row.elevation_delta_m ?? 0),
    avgHeartRate: row.avg_heart_rate !== null ? Number(row.avg_heart_rate) : null,
    startSeq: Number(row.start_seq ?? 0),
    endSeq: Number(row.end_seq ?? 0),
  };
}

export async function listUserActivities(
  userId: string,
  options: {
    sportType?: SportType;
    fromIso?: string;
    toIso?: string;
    search?: string;
    limit?: number;
    offset?: number;
  } = {}
): Promise<ActivitySummary[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  let query = supabase
    .from("activities")
    .select("*")
    .eq("user_id", userId)
    .neq("status", "discarded")
    .order("started_at", { ascending: false })
    .range(options.offset ?? 0, (options.offset ?? 0) + (options.limit ?? 50) - 1);

  if (options.sportType) {
    query = query.eq("sport_type", options.sportType);
  }
  if (options.fromIso) {
    query = query.gte("started_at", options.fromIso);
  }
  if (options.toIso) {
    query = query.lte("started_at", options.toIso);
  }
  if (options.search) {
    query = query.ilike("title", `%${options.search}%`);
  }

  const { data, error } = await query;
  if (error || !data) return [];
  return data.map((row) => mapActivityRow(row as Record<string, unknown>));
}

export async function getActivityDetail(
  activityId: string,
  viewerUserId: string
): Promise<ActivityDetail | null> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;

  // Validate UUID syntax before querying Postgres
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(activityId)) {
    return null;
  }

  // Fetch activity row alone first so an embedded join/FK cache mismatch can NEVER cause a false 404
  const { data: row, error } = await supabase
    .from("activities")
    .select("*")
    .eq("id", activityId)
    .maybeSingle();

  if (error) {
    console.error("[getActivityDetail] activities query failed:", error.message, activityId);
    return null;
  }
  if (!row) return null;

  const summary = mapActivityRow(row as Record<string, unknown>);
  const isOwner = summary.userId === viewerUserId;

  // Fetch owner profile independently (with safe fallback)
  let privacyZoneMeters = 200;
  try {
    const { data: profileRow } = await supabase
      .from("profiles")
      .select("id, username, display_name, avatar_url, privacy_zone_meters")
      .eq("id", summary.userId)
      .maybeSingle();

    if (profileRow) {
      privacyZoneMeters = Number(profileRow.privacy_zone_meters ?? 200);
      summary.author = {
        id: String(profileRow.id),
        username: String(profileRow.username),
        displayName: String(profileRow.display_name),
        avatarUrl: profileRow.avatar_url ? String(profileRow.avatar_url) : null,
      };
    }
  } catch {
    // Non-fatal fallback
  }

  const { data: splitRows } = await supabase
    .from("activity_splits")
    .select("*")
    .eq("activity_id", activityId)
    .order("split_number", { ascending: true });

  let splits = (splitRows ?? []).map((r) => mapSplitRow(r as Record<string, unknown>));

  let points: GpsPoint[] = [];
  let privacyTrimmed = false;

  if (isOwner) {
    const { data: pointRows } = await supabase
      .from("activity_points")
      .select("*")
      .eq("activity_id", activityId)
      .order("seq", { ascending: true })
      .limit(15000);
    points = (pointRows ?? []).map((r) =>
      mapPointRow(r as Record<string, unknown>, summary.clientSessionId)
    );

    // If an activity was left in "recording" / uncomputed state with real GPS points,
    // compute accurate preview metrics on the fly so zero real data is hidden.
    if (
      points.length > 0 &&
      (summary.status === "recording" || summary.status === "interrupted" || summary.pointCount === 0)
    ) {
      const liveMetrics = computeActivityMetrics(points, summary.sportType, {
        pausedTimeSec: summary.pausedTimeSec,
        wasInterrupted: summary.status === "interrupted",
      });
      summary.distanceMeters = liveMetrics.distanceMeters;
      summary.elapsedTimeSec = liveMetrics.elapsedTimeSec;
      summary.movingTimeSec = liveMetrics.movingTimeSec;
      summary.elevationGainM = liveMetrics.elevationGainM;
      summary.elevationLossM = liveMetrics.elevationLossM;
      summary.minAltitudeM = liveMetrics.minAltitudeM;
      summary.maxAltitudeM = liveMetrics.maxAltitudeM;
      summary.avgSpeedMps = liveMetrics.avgSpeedMps;
      summary.maxSpeedMps = liveMetrics.maxSpeedMps;
      summary.avgPaceSecPerKm = liveMetrics.avgPaceSecPerKm;
      summary.bestPaceSecPerKm = liveMetrics.bestPaceSecPerKm;
      summary.avgHeartRate = liveMetrics.avgHeartRate;
      summary.maxHeartRate = liveMetrics.maxHeartRate;
      summary.estimatedCalories = liveMetrics.estimatedCalories;
      summary.summaryPolyline = liveMetrics.summaryPolyline;
      summary.pointCount = liveMetrics.pointCount;
      summary.filteredPointCount = liveMetrics.filteredPointCount;
      summary.gpsQualityScore = liveMetrics.gpsQualityScore;
      summary.missingDataNotes = liveMetrics.missingDataNotes;
      if (splits.length === 0) {
        splits = liveMetrics.splits;
      }
    }
  } else if (summary.summaryPolyline) {
    // Non-owner views ALWAYS receive privacy-trimmed route geometry (never raw owner points)
    const decoded = decodePolyline(summary.summaryPolyline);
    const trimmed = trimRouteForPrivacy(decoded, privacyZoneMeters);
    privacyTrimmed = trimmed.trimmed;
    summary.summaryPolyline =
      trimmed.coords.length >= 2 ? encodePolyline(trimmed.coords) : null;
  }

  // Load likes and comments independently so a failure never hides the activity
  let likeCount = 0;
  let likedByMe = false;
  let comments: ActivityDetail["comments"] = [];

  try {
    const [{ count }, { data: myLike }, { data: commentRows }] = await Promise.all([
      supabase
        .from("activity_likes")
        .select("*", { count: "exact", head: true })
        .eq("activity_id", activityId),
      supabase
        .from("activity_likes")
        .select("activity_id")
        .eq("activity_id", activityId)
        .eq("user_id", viewerUserId)
        .maybeSingle(),
      supabase
        .from("activity_comments")
        .select("id, activity_id, user_id, content, created_at")
        .eq("activity_id", activityId)
        .order("created_at", { ascending: true }),
    ]);

    likeCount = count ?? 0;
    likedByMe = Boolean(myLike);

    if (commentRows && commentRows.length > 0) {
      const authorIds = Array.from(new Set(commentRows.map((c) => String(c.user_id))));
      const { data: authorProfiles } = await supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .in("id", authorIds);
      const profileMap = new Map<string, Record<string, unknown>>();
      for (const ap of authorProfiles ?? []) {
        profileMap.set(String(ap.id), ap as Record<string, unknown>);
      }

      comments = commentRows.map((c) => {
        const p = profileMap.get(String(c.user_id));
        return {
          id: String(c.id),
          activityId: String(c.activity_id),
          userId: String(c.user_id),
          content: String(c.content),
          createdAt: String(c.created_at),
          author: {
            id: String(p?.id ?? c.user_id),
            username: String(p?.username ?? "athlete"),
            displayName: String(p?.display_name ?? "Athlete"),
            avatarUrl: p?.avatar_url ? String(p.avatar_url) : null,
          },
        };
      });
    }
  } catch {
    // Non-fatal fallback
  }

  return {
    ...summary,
    points,
    splits,
    privacyTrimmed,
    likeCount,
    likedByMe,
    comments,
  };
}

export async function listPersonalRecords(userId: string): Promise<PersonalRecord[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from("personal_records")
    .select("*")
    .eq("user_id", userId)
    .order("achieved_at", { ascending: false });

  if (error || !data) return [];

  return data.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    activityId: r.activity_id ? String(r.activity_id) : null,
    sportType: r.sport_type as SportType,
    recordType: r.record_type as PersonalRecord["recordType"],
    valueNumeric: Number(r.value_numeric),
    unit: String(r.unit),
    achievedAt: String(r.achieved_at),
  }));
}

/**
 * Recomputes and upserts personal records when an activity is completed or imported.
 */
export async function updatePersonalRecordsForActivity(
  userId: string,
  activity: {
    id: string;
    sportType: SportType;
    distanceMeters: number;
    movingTimeSec: number;
    elevationGainM: number;
    avgPaceSecPerKm: number | null;
    startedAt: string;
  }
) {
  const supabase = await createSupabaseServerClient();
  if (!supabase || activity.distanceMeters < 100) return;

  const candidates: Array<{
    recordType: PersonalRecord["recordType"];
    value: number;
    unit: string;
    lowerIsBetter: boolean;
  }> = [
    {
      recordType: "longest_distance",
      value: activity.distanceMeters,
      unit: "m",
      lowerIsBetter: false,
    },
    {
      recordType: "longest_duration",
      value: activity.movingTimeSec,
      unit: "s",
      lowerIsBetter: false,
    },
  ];

  if (activity.elevationGainM > 0) {
    candidates.push({
      recordType: "highest_elevation_gain",
      value: activity.elevationGainM,
      unit: "m",
      lowerIsBetter: false,
    });
  }

  if (activity.avgPaceSecPerKm && activity.distanceMeters >= 1000) {
    candidates.push({
      recordType: "fastest_avg_pace",
      value: activity.avgPaceSecPerKm,
      unit: "sec/km",
      lowerIsBetter: true,
    });
  }

  // Distance milestone PR estimates scaled only when athlete covered full target distance
  const milestones: Array<{ dist: number; key: PersonalRecord["recordType"] }> = [
    { dist: 1000, key: "fastest_1km" },
    { dist: 5000, key: "fastest_5km" },
    { dist: 10000, key: "fastest_10km" },
    { dist: 21097.5, key: "fastest_half_marathon" },
    { dist: 42195, key: "fastest_marathon" },
  ];

  for (const m of milestones) {
    if (activity.distanceMeters >= m.dist && activity.movingTimeSec > 0) {
      const scaledTime = activity.movingTimeSec * (m.dist / activity.distanceMeters);
      candidates.push({
        recordType: m.key,
        value: Number(scaledTime.toFixed(1)),
        unit: "s",
        lowerIsBetter: true,
      });
    }
  }

  const { data: existing } = await supabase
    .from("personal_records")
    .select("record_type, value_numeric")
    .eq("user_id", userId)
    .eq("sport_type", activity.sportType);

  const existingMap = new Map<string, number>();
  for (const row of existing ?? []) {
    existingMap.set(String(row.record_type), Number(row.value_numeric));
  }

  const upserts = [];
  for (const c of candidates) {
    const prev = existingMap.get(c.recordType);
    const isBetter =
      prev === undefined ||
      (c.lowerIsBetter ? c.value < prev : c.value > prev);
    if (isBetter) {
      upserts.push({
        user_id: userId,
        activity_id: activity.id,
        sport_type: activity.sportType,
        record_type: c.recordType,
        value_numeric: c.value,
        unit: c.unit,
        achieved_at: activity.startedAt,
        updated_at: new Date().toISOString(),
      });
    }
  }

  if (upserts.length > 0) {
    await supabase
      .from("personal_records")
      .upsert(upserts, { onConflict: "user_id,sport_type,record_type" });
  }
}

/**
 * Persists a freshly imported GPX/TCX activity with full computed metrics, splits, and PRs.
 */
export async function saveImportedActivity(params: {
  userId: string;
  title: string;
  sportType: SportType;
  source: "gpx_import" | "tcx_import" | "fit_import";
  visibility: VisibilityLevel;
  startedAt: string;
  points: GpsPoint[];
  sessionId: string;
  userWeightKg?: number | null;
}) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  const metrics = computeActivityMetrics(params.points, params.sportType, {
    userWeightKg: params.userWeightKg ?? null,
  });

  const endedAt =
    params.points.length > 0
      ? params.points[params.points.length - 1].recordedAt
      : params.startedAt;

  const { data: activity, error } = await supabase
    .from("activities")
    .insert({
      user_id: params.userId,
      client_session_id: params.sessionId,
      title: params.title,
      sport_type: params.sportType,
      status: "completed",
      visibility: params.visibility,
      source: params.source,
      started_at: params.startedAt,
      ended_at: endedAt,
      elapsed_time_sec: metrics.elapsedTimeSec,
      moving_time_sec: metrics.movingTimeSec,
      paused_time_sec: metrics.pausedTimeSec,
      distance_meters: metrics.distanceMeters,
      elevation_gain_m: metrics.elevationGainM,
      elevation_loss_m: metrics.elevationLossM,
      min_altitude_m: metrics.minAltitudeM,
      max_altitude_m: metrics.maxAltitudeM,
      avg_speed_mps: metrics.avgSpeedMps,
      max_speed_mps: metrics.maxSpeedMps,
      avg_pace_sec_per_km: metrics.avgPaceSecPerKm,
      best_pace_sec_per_km: metrics.bestPaceSecPerKm,
      avg_heart_rate: metrics.avgHeartRate,
      max_heart_rate: metrics.maxHeartRate,
      estimated_calories: metrics.estimatedCalories,
      summary_polyline: metrics.summaryPolyline,
      point_count: metrics.pointCount,
      filtered_point_count: metrics.filteredPointCount,
      gps_quality_score: metrics.gpsQualityScore,
      missing_data_notes: metrics.missingDataNotes,
    })
    .select("*")
    .single();

  if (error || !activity) {
    throw new Error(error?.message || "Failed to save imported activity.");
  }

  // Insert points in chunks of 500 to stay well within payload limits
  const CHUNK = 500;
  for (let i = 0; i < params.points.length; i += CHUNK) {
    const slice = params.points.slice(i, i + CHUNK).map((p) => ({
      activity_id: activity.id,
      user_id: params.userId,
      client_point_id: p.clientPointId,
      seq: p.seq,
      segment_index: p.segmentIndex,
      recorded_at: p.recordedAt,
      lat: p.lat,
      lng: p.lng,
      altitude_m: p.altitudeM,
      accuracy_m: p.accuracyM,
      altitude_accuracy_m: p.altitudeAccuracyM,
      speed_mps: p.speedMps,
      heading_deg: p.headingDeg,
      heart_rate: p.heartRate,
      cadence: p.cadence,
      is_filtered_out: p.isFilteredOut,
      filter_reason: p.filterReason,
    }));
    await supabase
      .from("activity_points")
      .upsert(slice, { onConflict: "activity_id,client_point_id", ignoreDuplicates: true });
  }

  if (metrics.splits.length > 0) {
    await supabase.from("activity_splits").insert(
      metrics.splits.map((s) => ({
        activity_id: activity.id,
        user_id: params.userId,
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
  }

  await updatePersonalRecordsForActivity(params.userId, {
    id: String(activity.id),
    sportType: params.sportType,
    distanceMeters: metrics.distanceMeters,
    movingTimeSec: metrics.movingTimeSec,
    elevationGainM: metrics.elevationGainM,
    avgPaceSecPerKm: metrics.avgPaceSecPerKm,
    startedAt: params.startedAt,
  });

  return mapActivityRow(activity as Record<string, unknown>);
}
