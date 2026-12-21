import { decodePolyline, encodePolyline, trimRouteForPrivacy } from "@/features/gps/engine";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ActivitySummary, Challenge, SportType, VisibilityLevel } from "@/types/domain";

export async function getSocialFeed(
  viewerUserId: string,
  limit = 25
): Promise<ActivitySummary[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from("activities")
    .select(
      "*, profiles(id, username, display_name, avatar_url, privacy_zone_meters)"
    )
    .eq("status", "completed")
    .order("started_at", { ascending: false })
    .limit(limit);

  if (error || !data) return [];

  const ids = data.map((r) => String(r.id));
  const [{ data: likes }, { data: comments }] = await Promise.all([
    ids.length
      ? supabase.from("activity_likes").select("activity_id, user_id").in("activity_id", ids)
      : Promise.resolve({ data: [] }),
    ids.length
      ? supabase.from("activity_comments").select("activity_id").in("activity_id", ids)
      : Promise.resolve({ data: [] }),
  ]);

  const likeCounts = new Map<string, number>();
  const likedByMe = new Set<string>();
  for (const l of likes ?? []) {
    const aid = String(l.activity_id);
    likeCounts.set(aid, (likeCounts.get(aid) ?? 0) + 1);
    if (String(l.user_id) === viewerUserId) likedByMe.add(aid);
  }

  const commentCounts = new Map<string, number>();
  for (const c of comments ?? []) {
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
      const trimmed = trimRouteForPrivacy(decodePolyline(summaryPolyline), privacyZone);
      summaryPolyline = trimmed.coords.length >= 2 ? encodePolyline(trimmed.coords) : null;
      privacyTrimmed = trimmed.trimmed;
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
      minAltitudeM: r.min_altitude_m !== null ? Number(r.min_altitude_m) : null,
      maxAltitudeM: r.max_altitude_m !== null ? Number(r.max_altitude_m) : null,
      avgSpeedMps: Number(r.avg_speed_mps ?? 0),
      maxSpeedMps: Number(r.max_speed_mps ?? 0),
      avgPaceSecPerKm: r.avg_pace_sec_per_km !== null ? Number(r.avg_pace_sec_per_km) : null,
      bestPaceSecPerKm: r.best_pace_sec_per_km !== null ? Number(r.best_pace_sec_per_km) : null,
      avgHeartRate: r.avg_heart_rate !== null ? Number(r.avg_heart_rate) : null,
      maxHeartRate: r.max_heart_rate !== null ? Number(r.max_heart_rate) : null,
      estimatedCalories: r.estimated_calories !== null ? Number(r.estimated_calories) : null,
      summaryPolyline,
      pointCount: Number(r.point_count ?? 0),
      filteredPointCount: Number(r.filtered_point_count ?? 0),
      gpsQualityScore: r.gps_quality_score !== null ? Number(r.gps_quality_score) : null,
      missingDataNotes: [],
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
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

  if (error || !challenges) return [];

  const ids = challenges.map((c) => String(c.id));
  const { data: parts } = ids.length
    ? await supabase
        .from("challenge_participants")
        .select("challenge_id, user_id, progress_value")
        .in("challenge_id", ids)
    : { data: [] };

  const countMap = new Map<string, number>();
  const myProgressMap = new Map<string, number>();
  for (const p of parts ?? []) {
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
