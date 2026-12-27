import { buildDeterministicDebrief } from "@/features/ai-coach/debrief";
import {
  computeGradeAdjustedPace,
  computeHeartRateMetrics,
} from "@/features/analytics/sports-science";
import {
  computeActivityMetrics,
  decodePolyline,
  encodePolyline,
  haversineDistanceMeters,
  trimRouteForPrivacy,
} from "@/features/gps/engine";
import { fetchAllActivityPointRows } from "@/features/gps/pagination";
import { fetchActivityWeather } from "@/features/weather/open-meteo";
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

// Explicit column lists exclude heavy PostGIS binary blobs (route_geom, start_point, end_point)
// and omit large JSONB columns (ai_debrief, weather_data) on list/overview pages by default.
const ACTIVITY_LIST_COLUMNS = [
  "id",
  "user_id",
  "client_session_id",
  "title",
  "description",
  "sport_type",
  "status",
  "visibility",
  "source",
  "started_at",
  "ended_at",
  "elapsed_time_sec",
  "moving_time_sec",
  "paused_time_sec",
  "distance_meters",
  "elevation_gain_m",
  "elevation_loss_m",
  "min_altitude_m",
  "max_altitude_m",
  "avg_speed_mps",
  "max_speed_mps",
  "avg_pace_sec_per_km",
  "best_pace_sec_per_km",
  "avg_heart_rate",
  "max_heart_rate",
  "estimated_calories",
  "summary_polyline",
  "point_count",
  "filtered_point_count",
  "gps_quality_score",
  "created_at",
  "updated_at",
  "rpe",
  "gear_id",
  "grade_adjusted_pace_sec_per_km",
  "trimp_load",
  "aerobic_efficiency",
  "cardiac_drift_pct",
].join(",");

const ACTIVITY_DETAIL_COLUMNS = [
  ACTIVITY_LIST_COLUMNS,
  "missing_data_notes",
  "weather_data",
  "ai_debrief",
  "hr_zone_seconds",
].join(",");

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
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
    includeDebrief?: boolean;
  } = {}
): Promise<ActivitySummary[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  const safeLimit =
    options.limit !== undefined && Number.isFinite(options.limit)
      ? Math.min(1000, Math.max(1, Math.floor(options.limit)))
      : 50;
  const safeOffset =
    options.offset !== undefined && Number.isFinite(options.offset)
      ? Math.max(0, Math.floor(options.offset))
      : 0;

  const columns = options.includeDebrief
    ? `${ACTIVITY_LIST_COLUMNS},ai_debrief`
    : ACTIVITY_LIST_COLUMNS;

  let query = supabase
    .from("activities")
    .select(columns)
    .eq("user_id", userId)
    .neq("status", "discarded")
    .order("started_at", { ascending: false })
    .range(safeOffset, safeOffset + safeLimit - 1);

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
    query = query.ilike("title", `%${escapeLikePattern(options.search)}%`);
  }

  const { data, error } = await query;
  if (error) {
    console.error("[listUserActivities] query failed:", error.message);
    return [];
  }
  if (!data) return [];
  return data.map((row) => mapActivityRow(row as unknown as Record<string, unknown>));
}

/**
 * Paginates through ALL non-discarded activities matching optional filters so
 * analytics, goals, and AI Coach tools never silently truncate at 200-300 rows.
 */
export async function listAllUserActivities(
  userId: string,
  options: {
    sportType?: SportType;
    fromIso?: string;
    toIso?: string;
    includeRecording?: boolean;
    includeDebrief?: boolean;
    maxRows?: number;
  } = {}
): Promise<ActivitySummary[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  const pageSize = 1000;
  const maxRows = options.maxRows ?? 10_000;
  const all: ActivitySummary[] = [];
  const columns = options.includeDebrief
    ? `${ACTIVITY_LIST_COLUMNS},ai_debrief`
    : ACTIVITY_LIST_COLUMNS;

  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const end = Math.min(offset + pageSize - 1, maxRows - 1);
    let query = supabase
      .from("activities")
      .select(columns)
      .eq("user_id", userId)
      .neq("status", "discarded");

    if (!options.includeRecording) {
      query = query.neq("status", "recording");
    }
    if (options.sportType) {
      query = query.eq("sport_type", options.sportType);
    }
    if (options.fromIso) {
      query = query.gte("started_at", options.fromIso);
    }
    if (options.toIso) {
      query = query.lte("started_at", options.toIso);
    }

    const { data, error } = await query
      .order("started_at", { ascending: false })
      .range(offset, end);

    if (error) {
      console.error("[listAllUserActivities] query failed:", error.message);
      break;
    }
    if (!data || data.length === 0) break;
    all.push(...data.map((row) => mapActivityRow(row as unknown as Record<string, unknown>)));
    if (data.length < pageSize) break;
  }

  return all;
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

  // Round-trip 1: Fetch activity row alone (explicit columns, no PostGIS blobs)
  // so an embedded join/FK cache mismatch can NEVER cause a false 404.
  const { data: row, error } = await supabase
    .from("activities")
    .select(ACTIVITY_DETAIL_COLUMNS)
    .eq("id", activityId)
    .maybeSingle();

  if (error) {
    console.error("[getActivityDetail] activities query failed:", error.message, activityId);
    return null;
  }
  if (!row) return null;

  const summary = mapActivityRow(row as unknown as Record<string, unknown>);
  const isOwner = summary.userId === viewerUserId;

  // Round-trip 2: Fetch profile, splits, GPS points (owner only), likes, and comments ALL IN PARALLEL
  const [profileRes, splitsRes, pointsRes, likesCountRes, myLikeRes, commentsRes] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url, privacy_zone_meters, weight_kg")
        .eq("id", summary.userId)
        .maybeSingle(),
      supabase
        .from("activity_splits")
        .select("*")
        .eq("activity_id", activityId)
        .order("split_number", { ascending: true }),
      isOwner
        ? fetchAllActivityPointRows(supabase, activityId, { userId: viewerUserId })
        : Promise.resolve({ rows: [] as Array<Record<string, unknown>>, error: null }),
      supabase
        .from("activity_likes")
        .select("activity_id", { count: "exact", head: true })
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

  let privacyZoneMeters = 200;
  let ownerProfileLoaded = false;
  let ownerWeightKg: number | null = null;

  if (profileRes.error) {
    console.error("[getActivityDetail] profile query failed:", profileRes.error.message);
  } else if (profileRes.data) {
    const profileRow = profileRes.data;
    ownerProfileLoaded = true;
    privacyZoneMeters = Number(profileRow.privacy_zone_meters ?? 200);
    ownerWeightKg =
      profileRow.weight_kg !== null && profileRow.weight_kg !== undefined
        ? Number(profileRow.weight_kg)
        : null;
    summary.author = {
      id: String(profileRow.id),
      username: String(profileRow.username),
      displayName: String(profileRow.display_name),
      avatarUrl: profileRow.avatar_url ? String(profileRow.avatar_url) : null,
    };
  }

  let splits = (splitsRes.data ?? []).map((r) => mapSplitRow(r as Record<string, unknown>));

  let points: GpsPoint[] = [];
  let privacyTrimmed = false;

  if (isOwner) {
    if (pointsRes.error) {
      console.error("[getActivityDetail] points query failed:", pointsRes.error.message, activityId);
    }
    points = pointsRes.rows.map((r) => mapPointRow(r, summary.clientSessionId));

    // If an activity was left in "recording" / uncomputed state with real GPS points,
    // compute accurate preview metrics on the fly so zero real data is hidden.
    if (
      points.length > 0 &&
      (summary.status === "recording" || summary.status === "interrupted" || summary.pointCount === 0)
    ) {
      const liveMetrics = computeActivityMetrics(points, summary.sportType, {
        userWeightKg: ownerWeightKg,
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
    // Non-owner views fail-closed: hide route geometry if owner privacy zone couldn't be loaded
    if (!ownerProfileLoaded) {
      summary.summaryPolyline = null;
      privacyTrimmed = true;
    } else {
      const decoded = decodePolyline(summary.summaryPolyline);
      const trimmed = trimRouteForPrivacy(decoded, privacyZoneMeters);
      privacyTrimmed = trimmed.trimmed;
      summary.summaryPolyline =
        trimmed.coords.length >= 2 ? encodePolyline(trimmed.coords) : null;
    }
  }

  const likeCount = likesCountRes.count ?? 0;
  const likedByMe = Boolean(myLikeRes.data);
  let comments: ActivityDetail["comments"] = [];

  const commentRows = commentsRes.data;
  if (commentRows && commentRows.length > 0) {
    const profileMap = new Map<string, { id: string; username: string; displayName: string; avatarUrl: string | null }>();
    if (summary.author) {
      profileMap.set(summary.author.id, summary.author);
    }

    const missingAuthorIds = Array.from(
      new Set(
        commentRows
          .map((c) => String(c.user_id))
          .filter((uid) => !profileMap.has(uid))
      )
    );

    if (missingAuthorIds.length > 0) {
      const { data: authorProfiles } = await supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .in("id", missingAuthorIds);
      for (const ap of authorProfiles ?? []) {
        profileMap.set(String(ap.id), {
          id: String(ap.id),
          username: String(ap.username),
          displayName: String(ap.display_name),
          avatarUrl: ap.avatar_url ? String(ap.avatar_url) : null,
        });
      }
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
          id: p?.id ?? String(c.user_id),
          username: p?.username ?? "athlete",
          displayName: p?.displayName ?? "Athlete",
          avatarUrl: p?.avatarUrl ?? null,
        },
      };
    });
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
 * Computes the true fastest elapsed time (seconds) for a contiguous rolling
 * segment of `targetMeters` from accepted GPS points, respecting pauses
 * (`segmentIndex`) and >25s GPS gaps. Returns null if no contiguous run covers `targetMeters`.
 */
export function computeFastestSegmentTimeSec(
  points: GpsPoint[],
  targetMeters: number
): number | null {
  if (!Number.isFinite(targetMeters) || targetMeters <= 0) return null;
  const accepted = points
    .filter((p) => !p.isFilteredOut)
    .sort((a, b) => a.seq - b.seq);
  if (accepted.length < 2) return null;

  // Build contiguous sub-tracks broken by segmentIndex or >25s gaps
  const tracks: Array<Array<{ cumDist: number; cumTime: number }>> = [];
  let cur: Array<{ cumDist: number; cumTime: number }> = [{ cumDist: 0, cumTime: 0 }];

  for (let i = 1; i < accepted.length; i++) {
    const prev = accepted[i - 1];
    const curr = accepted[i];
    const dtSec = (curr.timestampMs - prev.timestampMs) / 1000;
    if (curr.segmentIndex !== prev.segmentIndex || dtSec <= 0 || dtSec > 25) {
      if (cur.length >= 2) tracks.push(cur);
      cur = [{ cumDist: 0, cumTime: 0 }];
      continue;
    }
    const d = haversineDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng);
    const last = cur[cur.length - 1];
    cur.push({ cumDist: last.cumDist + d, cumTime: last.cumTime + dtSec });
  }
  if (cur.length >= 2) tracks.push(cur);

  let bestSec: number | null = null;
  for (const track of tracks) {
    if (track[track.length - 1].cumDist < targetMeters) continue;

    // Two-pointer scan with linear interpolation at segment end distance
    let j = 1;
    for (let i = 0; i < track.length - 1; i++) {
      const start = track[i];
      const goalDist = start.cumDist + targetMeters;
      while (j < track.length && track[j].cumDist < goalDist) {
        j += 1;
      }
      if (j >= track.length) break;
      const p0 = track[j - 1];
      const p1 = track[j];
      const span = p1.cumDist - p0.cumDist;
      const frac = span > 0 ? (goalDist - p0.cumDist) / span : 0;
      const endTime = p0.cumTime + frac * (p1.cumTime - p0.cumTime);
      const elapsed = endTime - start.cumTime;
      if (elapsed > 0 && (bestSec === null || elapsed < bestSec)) {
        bestSec = elapsed;
      }
    }
  }

  return bestSec !== null ? Number(bestSec.toFixed(1)) : null;
}

const DISTANCE_PR_MILESTONES: Array<{ dist: number; key: PersonalRecord["recordType"] }> = [
  { dist: 1000, key: "fastest_1km" },
  { dist: 5000, key: "fastest_5km" },
  { dist: 10000, key: "fastest_10km" },
  { dist: 21097.5, key: "fastest_half_marathon" },
  { dist: 42195, key: "fastest_marathon" },
];

/**
 * Recomputes and upserts personal records when an activity is completed or imported.
 * Distance milestones strictly use real contiguous rolling GPS segments when points are provided.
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
    points?: GpsPoint[];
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
  ];

  if (Number.isFinite(activity.movingTimeSec) && activity.movingTimeSec > 0) {
    candidates.push({
      recordType: "longest_duration",
      value: activity.movingTimeSec,
      unit: "s",
      lowerIsBetter: false,
    });
  }

  if (Number.isFinite(activity.elevationGainM) && activity.elevationGainM > 0) {
    candidates.push({
      recordType: "highest_elevation_gain",
      value: activity.elevationGainM,
      unit: "m",
      lowerIsBetter: false,
    });
  }

  if (
    activity.avgPaceSecPerKm !== null &&
    Number.isFinite(activity.avgPaceSecPerKm) &&
    activity.avgPaceSecPerKm > 0 &&
    activity.distanceMeters >= 1000
  ) {
    candidates.push({
      recordType: "fastest_avg_pace",
      value: activity.avgPaceSecPerKm,
      unit: "sec/km",
      lowerIsBetter: true,
    });
  }

  // True fastest contiguous rolling segment PRs when GPS points are available
  if (activity.points && activity.points.length >= 2) {
    for (const m of DISTANCE_PR_MILESTONES) {
      if (activity.distanceMeters >= m.dist) {
        const fastest = computeFastestSegmentTimeSec(activity.points, m.dist);
        if (fastest !== null && fastest > 0) {
          candidates.push({
            recordType: m.key,
            value: fastest,
            unit: "s",
            lowerIsBetter: true,
          });
        }
      }
    }
  }

  const { data: existing, error: existErr } = await supabase
    .from("personal_records")
    .select("record_type, value_numeric")
    .eq("user_id", userId)
    .eq("sport_type", activity.sportType);

  if (existErr) {
    console.error("[updatePersonalRecordsForActivity] fetch failed:", existErr.message);
    return;
  }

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
    const { error: upsertErr } = await supabase
      .from("personal_records")
      .upsert(upserts, { onConflict: "user_id,sport_type,record_type" });
    if (upsertErr) {
      console.error("[updatePersonalRecordsForActivity] upsert failed:", upsertErr.message);
    }
  }
}

/**
 * Recomputes all personal records for a user+sport from scratch across all
 * remaining completed activities. Called when an activity is deleted or its
 * sport_type is edited so stale/bogus PRs are cleared.
 */
export async function recomputePersonalRecordsForSport(
  userId: string,
  sportType: SportType
) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return;

  // Delete existing records for this sport first, then rebuild from completed activities
  const { data: activities, error } = await supabase
    .from("activities")
    .select(
      "id, client_session_id, distance_meters, moving_time_sec, elevation_gain_m, avg_pace_sec_per_km, started_at"
    )
    .eq("user_id", userId)
    .eq("sport_type", sportType)
    .eq("status", "completed")
    .gte("distance_meters", 100);

  if (error) {
    console.error("[recomputePersonalRecordsForSport] query failed:", error.message);
    return;
  }

  const best = new Map<
    PersonalRecord["recordType"],
    { value: number; unit: string; activityId: string; achievedAt: string }
  >();

  const consider = (
    key: PersonalRecord["recordType"],
    value: number,
    unit: string,
    lowerIsBetter: boolean,
    activityId: string,
    achievedAt: string
  ) => {
    if (!Number.isFinite(value) || value <= 0) return;
    const prev = best.get(key);
    if (!prev || (lowerIsBetter ? value < prev.value : value > prev.value)) {
      best.set(key, { value, unit, activityId, achievedAt });
    }
  };

  for (const row of activities ?? []) {
    const id = String(row.id);
    const dist = Number(row.distance_meters ?? 0);
    const moving = Number(row.moving_time_sec ?? 0);
    const elev = Number(row.elevation_gain_m ?? 0);
    const pace =
      row.avg_pace_sec_per_km !== null && row.avg_pace_sec_per_km !== undefined
        ? Number(row.avg_pace_sec_per_km)
        : null;
    const startedAt = String(row.started_at);

    consider("longest_distance", dist, "m", false, id, startedAt);
    consider("longest_duration", moving, "s", false, id, startedAt);
    consider("highest_elevation_gain", elev, "m", false, id, startedAt);
    if (pace !== null && dist >= 1000) {
      consider("fastest_avg_pace", pace, "sec/km", true, id, startedAt);
    }

    if (dist >= 1000) {
      const { rows: pointRows } = await fetchAllActivityPointRows(supabase, id, { userId });
      const pts = pointRows.map((r) => mapPointRow(r, String(row.client_session_id)));
      for (const m of DISTANCE_PR_MILESTONES) {
        if (dist >= m.dist) {
          const fastest = computeFastestSegmentTimeSec(pts, m.dist);
          if (fastest !== null) {
            consider(m.key, fastest, "s", true, id, startedAt);
          }
        }
      }
    }
  }

  await supabase
    .from("personal_records")
    .delete()
    .eq("user_id", userId)
    .eq("sport_type", sportType);

  if (best.size > 0) {
    const rows = Array.from(best.entries()).map(([recordType, info]) => ({
      user_id: userId,
      activity_id: info.activityId,
      sport_type: sportType,
      record_type: recordType,
      value_numeric: info.value,
      unit: info.unit,
      achieved_at: info.achievedAt,
      updated_at: new Date().toISOString(),
    }));
    await supabase
      .from("personal_records")
      .upsert(rows, { onConflict: "user_id,sport_type,record_type" });
  }
}

/**
 * Persists a freshly imported GPX/TCX/FIT activity with full computed metrics,
 * sports-science enrichments, weather, debrief, splits, and PRs.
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
  maxHeartRate?: number | null;
  restingHeartRate?: number | null;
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

  const gapSecPerKm = computeGradeAdjustedPace(params.points);
  const hrMetrics = computeHeartRateMetrics(params.points, {
    maxHr: params.maxHeartRate ?? undefined,
    restingHr: params.restingHeartRate ?? undefined,
  });
  const firstAccepted = params.points.find((p) => !p.isFilteredOut);
  const weather = firstAccepted
    ? await fetchActivityWeather(firstAccepted.lat, firstAccepted.lng, params.startedAt)
    : null;
  const debrief = buildDeterministicDebrief({
    sportType: params.sportType,
    distanceMeters: metrics.distanceMeters,
    movingTimeSec: metrics.movingTimeSec,
    avgPaceSecPerKm: metrics.avgPaceSecPerKm,
    splits: metrics.splits,
    elevationGainM: metrics.elevationGainM,
    avgHeartRate: metrics.avgHeartRate,
    cardiacDriftPct: hrMetrics?.cardiacDriftPct ?? null,
    rpe: null,
    weather,
    missingDataNotes: metrics.missingDataNotes,
  });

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
      weather_data: weather,
      ai_debrief: debrief,
      grade_adjusted_pace_sec_per_km: gapSecPerKm,
      trimp_load: hrMetrics?.trimpLoad ?? null,
      hr_zone_seconds: hrMetrics?.zones ?? null,
      aerobic_efficiency: hrMetrics?.aerobicEfficiency ?? null,
      cardiac_drift_pct: hrMetrics?.cardiacDriftPct ?? null,
    })
    .select("*")
    .single();

  if (error || !activity) {
    throw new Error(error?.message || "Failed to save imported activity.");
  }

  // Insert points in chunks of 500 and fail cleanly if any chunk errors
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
    const { error: chunkErr } = await supabase
      .from("activity_points")
      .upsert(slice, { onConflict: "activity_id,client_point_id", ignoreDuplicates: true });
    if (chunkErr) {
      await supabase.from("activities").delete().eq("id", activity.id).eq("user_id", params.userId);
      throw new Error(`Failed to store imported GPS points: ${chunkErr.message}`);
    }
  }

  if (metrics.splits.length > 0) {
    const { error: splitsErr } = await supabase.from("activity_splits").insert(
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
    if (splitsErr) {
      console.error("[saveImportedActivity] splits insert failed:", splitsErr.message);
    }
  }

  await updatePersonalRecordsForActivity(params.userId, {
    id: String(activity.id),
    sportType: params.sportType,
    distanceMeters: metrics.distanceMeters,
    movingTimeSec: metrics.movingTimeSec,
    elevationGainM: metrics.elevationGainM,
    avgPaceSecPerKm: metrics.avgPaceSecPerKm,
    startedAt: params.startedAt,
    points: params.points,
  });

  return mapActivityRow(activity as Record<string, unknown>);
}
