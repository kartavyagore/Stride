import { decodePolyline, encodePolyline, trimRouteForPrivacy } from "@/features/gps/engine";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  ActivitySummary,
  Challenge,
  MissingDataNote,
  SportType,
  VisibilityLevel,
} from "@/types/domain";

const PAGE_SIZE = 1000;

async function fetchAllRows<T>(
  buildPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; offset < 50_000; offset += PAGE_SIZE) {
    const { data, error } = await buildPage(offset, offset + PAGE_SIZE - 1);
    if (error) {
      console.error("[social] paginated query failed:", error.message);
      break;
    }
    if (!data || data.length === 0) break;
    out.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  return out;
}

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

const SOCIAL_ACTIVITY_SELECT =
  "id,user_id,client_session_id,title,description,sport_type,status,visibility,source,started_at,ended_at,elapsed_time_sec,moving_time_sec,paused_time_sec,distance_meters,elevation_gain_m,elevation_loss_m,min_altitude_m,max_altitude_m,avg_speed_mps,max_speed_mps,avg_pace_sec_per_km,best_pace_sec_per_km,avg_heart_rate,max_heart_rate,estimated_calories,summary_polyline,point_count,filtered_point_count,gps_quality_score,missing_data_notes,created_at,updated_at,rpe,gear_id,weather_data,grade_adjusted_pace_sec_per_km,trimp_load,hr_zone_seconds,aerobic_efficiency,cardiac_drift_pct,profiles(id,username,display_name,avatar_url,privacy_zone_meters)" as const;

export async function getSocialFeed(
  viewerUserId: string,
  limit = 25
): Promise<ActivitySummary[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  const safeLimit = Number.isFinite(limit) ? Math.min(100, Math.max(1, Math.floor(limit))) : 25;

  const { data, error } = await supabase
    .from("activities")
    .select(SOCIAL_ACTIVITY_SELECT)
    .eq("status", "completed")
    .order("started_at", { ascending: false })
    .limit(safeLimit);

  if (error || !data) {
    if (error) console.error("[getSocialFeed] query failed:", error.message);
    return [];
  }

  const ids = data.map((r) => String(r.id));
  const [likes, comments] = ids.length
    ? await Promise.all([
        fetchAllRows<{ activity_id: string; user_id: string }>((from, to) =>
          supabase
            .from("activity_likes")
            .select("activity_id, user_id")
            .in("activity_id", ids)
            .range(from, to)
        ),
        fetchAllRows<{ activity_id: string }>((from, to) =>
          supabase
            .from("activity_comments")
            .select("activity_id")
            .in("activity_id", ids)
            .range(from, to)
        ),
      ])
    : [[], []];

  const likeCounts = new Map<string, number>();
  const likedByMe = new Set<string>();
  for (const l of likes) {
    const aid = String(l.activity_id);
    likeCounts.set(aid, (likeCounts.get(aid) ?? 0) + 1);
    if (String(l.user_id) === viewerUserId) likedByMe.add(aid);
  }

  const commentCounts = new Map<string, number>();
  for (const c of comments) {
    const aid = String(c.activity_id);
    commentCounts.set(aid, (commentCounts.get(aid) ?? 0) + 1);
  }

  return data.map((row) => {
    const r = row as Record<string, unknown>;
    const p = r.profiles as Record<string, unknown> | null;
    const isOwner = String(r.user_id) === viewerUserId;
    const privacyZone = Number(p?.privacy_zone_meters ?? 200);
    let summaryPolyline = r.summary_polyline ? String(r.summary_polyline) : null;
    let privacyTrimmed = false;

    if (!isOwner && summaryPolyline) {
      if (!p) {
        // Fail-closed: hide route geometry if owner profile/privacy settings failed to join
        summaryPolyline = null;
        privacyTrimmed = true;
      } else {
        const trimmed = trimRouteForPrivacy(decodePolyline(summaryPolyline), privacyZone);
        summaryPolyline = trimmed.coords.length >= 2 ? encodePolyline(trimmed.coords) : null;
        privacyTrimmed = trimmed.trimmed;
      }
    }

    const id = String(r.id);
    return {
      id,
      userId: String(r.user_id),
      clientSessionId: String(r.client_session_id),
      title: String(r.title),
      description: r.description ? String(r.description) : null,
      sportType: r.sport_type as SportType,
      status: r.status as ActivitySummary["status"],
      visibility: r.visibility as VisibilityLevel,
      source: r.source as ActivitySummary["source"],
      startedAt: String(r.started_at),
      endedAt: r.ended_at ? String(r.ended_at) : null,
      elapsedTimeSec: Number(r.elapsed_time_sec ?? 0),
      movingTimeSec: Number(r.moving_time_sec ?? 0),
      pausedTimeSec: Number(r.paused_time_sec ?? 0),
      distanceMeters: Number(r.distance_meters ?? 0),
      elevationGainM: Number(r.elevation_gain_m ?? 0),
      elevationLossM: Number(r.elevation_loss_m ?? 0),
      minAltitudeM: toNullableNumber(r.min_altitude_m),
      maxAltitudeM: toNullableNumber(r.max_altitude_m),
      avgSpeedMps: Number(r.avg_speed_mps ?? 0),
      maxSpeedMps: Number(r.max_speed_mps ?? 0),
      avgPaceSecPerKm: toNullableNumber(r.avg_pace_sec_per_km),
      bestPaceSecPerKm: toNullableNumber(r.best_pace_sec_per_km),
      avgHeartRate: toNullableNumber(r.avg_heart_rate),
      maxHeartRate: toNullableNumber(r.max_heart_rate),
      estimatedCalories: toNullableNumber(r.estimated_calories),
      summaryPolyline,
      pointCount: Number(r.point_count ?? 0),
      filteredPointCount: Number(r.filtered_point_count ?? 0),
      gpsQualityScore: toNullableNumber(r.gps_quality_score),
      missingDataNotes: Array.isArray(r.missing_data_notes)
        ? (r.missing_data_notes as MissingDataNote[])
        : [],
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      rpe: toNullableNumber(r.rpe),
      gearId: r.gear_id ? String(r.gear_id) : null,
      weatherData: (r.weather_data as ActivitySummary["weatherData"]) ?? null,
      aiDebrief: isOwner ? ((r.ai_debrief as ActivitySummary["aiDebrief"]) ?? null) : null,
      gradeAdjustedPaceSecPerKm: toNullableNumber(r.grade_adjusted_pace_sec_per_km),
      trimpLoad: toNullableNumber(r.trimp_load),
      hrZoneSeconds: (r.hr_zone_seconds as ActivitySummary["hrZoneSeconds"]) ?? null,
      aerobicEfficiency: toNullableNumber(r.aerobic_efficiency),
      cardiacDriftPct: toNullableNumber(r.cardiac_drift_pct),
      author: p
        ? {
            id: String(p.id),
            username: String(p.username),
            displayName: String(p.display_name),
            avatarUrl: p.avatar_url ? String(p.avatar_url) : null,
          }
        : undefined,
      likeCount: likeCounts.get(id) ?? 0,
      commentCount: commentCounts.get(id) ?? 0,
      likedByMe: likedByMe.has(id),
      privacyTrimmed,
    };
  });
}

export async function listChallengesForUser(viewerUserId: string): Promise<Challenge[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  const { data: challenges, error } = await supabase
    .from("challenges")
    .select("*")
    .order("ends_at", { ascending: true });

  if (error || !challenges) {
    if (error) console.error("[listChallengesForUser] query failed:", error.message);
    return [];
  }

  const ids = challenges.map((c) => String(c.id));
  const parts = ids.length
    ? await fetchAllRows<{ challenge_id: string; user_id: string; progress_value: number | null }>(
        (from, to) =>
          supabase
            .from("challenge_participants")
            .select("challenge_id, user_id, progress_value")
            .in("challenge_id", ids)
            .range(from, to)
      )
    : [];

  const countMap = new Map<string, number>();
  const myProgressMap = new Map<string, number>();
  for (const p of parts) {
    const cid = String(p.challenge_id);
    countMap.set(cid, (countMap.get(cid) ?? 0) + 1);
    if (String(p.user_id) === viewerUserId) {
      myProgressMap.set(cid, Number(p.progress_value ?? 0));
    }
  }

  return challenges.map((c) => {
    const id = String(c.id);
    return {
      id,
      creatorId: String(c.creator_id),
      title: String(c.title),
      description: String(c.description ?? ""),
      sportType: (c.sport_type as SportType | null) ?? null,
      challengeType: c.challenge_type as Challenge["challengeType"],
      targetValue: Number(c.target_value),
      unit: String(c.unit),
      startsAt: String(c.starts_at),
      endsAt: String(c.ends_at),
      isPublic: Boolean(c.is_public),
      participantCount: countMap.get(id) ?? 0,
      myProgress: myProgressMap.has(id) ? myProgressMap.get(id)! : null,
      joined: myProgressMap.has(id),
    };
  });
}
