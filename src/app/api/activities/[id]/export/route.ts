import { NextResponse } from "next/server";
import { fetchAllActivityPointRows } from "@/features/gps/pagination";
import { exportToGpx } from "@/features/gps/parsers";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import type { GpsPoint, SportType } from "@/types/domain";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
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

  // Lean lookup (skip splits/likes/comments/profile) + full paginated GPS points
  const [{ data: activity, error: actErr }, { rows: pointRows, error: pointsErr }] =
    await Promise.all([
      supabase
        .from("activities")
        .select("id, user_id, client_session_id, title, sport_type, started_at")
        .eq("id", id)
        .maybeSingle(),
      fetchAllActivityPointRows(supabase, id, { userId: user.id }),
    ]);

  if (actErr) {
    return NextResponse.json({ error: actErr.message }, { status: 500 });
  }
  if (!activity) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }

  // Strictly only allow GPX export of owner's full raw route
  if (String(activity.user_id) !== user.id) {
    return NextResponse.json(
      { error: "Only the activity owner can export raw GPX data." },
      { status: 403 }
    );
  }

  if (pointsErr) {
    return NextResponse.json(
      { error: "Failed to load GPS trackpoints for export." },
      { status: 500 }
    );
  }

  const sessionId = String(activity.client_session_id);
  const points: GpsPoint[] = pointRows.map((row) => {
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
    };
  });

  const gpx = exportToGpx({
    title: String(activity.title),
    sportType: activity.sport_type as SportType,
    startedAt: String(activity.started_at),
    points,
  });

  const safeSlug = String(activity.title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

  return new NextResponse(gpx, {
    status: 200,
    headers: {
      "Content-Type": "application/gpx+xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeSlug || "stride-activity"}.gpx"`,
      "Cache-Control": "no-store",
    },
  });
}
