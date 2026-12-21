import { decodePolyline, haversineDistanceMeters } from "@/features/gps/engine";
import type { ActivitySummary, SportType } from "@/types/domain";

export interface MatchedSegment {
  id: string;
  name: string;
  sportType: SportType;
  distanceMeters: number;
  summaryPolyline: string;
  effortCount: number;
  bestActivityId: string;
  bestPaceSecPerKm: number | null;
  bestMovingTimeSec: number;
  avgPaceSecPerKm: number | null;
  latestActivityId: string;
  latestStartedAt: string;
  improvementPct: number | null; // Positive = got faster from first to latest effort
  efforts: Array<{
    activityId: string;
    title: string;
    startedAt: string;
    distanceMeters: number;
    movingTimeSec: number;
    avgPaceSecPerKm: number | null;
    avgHeartRate: number | null;
    isPr: boolean;
  }>;
}

function sampleCoords(coords: Array<[number, number]>, count = 24): Array<[number, number]> {
  if (coords.length <= count) return coords;
  const out: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.round((i / (count - 1)) * (coords.length - 1));
    out.push(coords[idx]);
  }
  return out;
}

/**
 * Bidirectional average nearest-neighbor distance (meters) between two sampled routes.
 * Robust to slight GPS drift and reverse out-and-back traversal.
 */
export function routeSimilarityMeters(
  routeA: Array<[number, number]>,
  routeB: Array<[number, number]>
): number {
  const a = sampleCoords(routeA, 20);
  const b = sampleCoords(routeB, 20);
  if (a.length < 2 || b.length < 2) return Infinity;

  const avgMinDist = (src: Array<[number, number]>, dst: Array<[number, number]>) => {
    let sum = 0;
    for (const [lat1, lng1] of src) {
      let min = Infinity;
      for (const [lat2, lng2] of dst) {
        const d = haversineDistanceMeters(lat1, lng1, lat2, lng2);
        if (d < min) min = d;
      }
      sum += min;
    }
    return sum / src.length;
  };

  return (avgMinDist(a, b) + avgMinDist(b, a)) / 2;
}

/**
 * Automatically groups repeated activities covering the same course into Personal Segments.
 * (Uses polyline overlap + sport type + distance ratio tolerance.)
 */
export function detectPersonalSegments(
  activities: ActivitySummary[],
  options: { maxAvgDeviationMeters?: number; minDistanceMeters?: number; minEfforts?: number } = {}
): MatchedSegment[] {
  const maxDev = options.maxAvgDeviationMeters ?? 110;
  const minDist = options.minDistanceMeters ?? 250;
  const minEfforts = options.minEfforts ?? 2;

  const candidates = activities
    .filter((a) => a.status !== "discarded" && a.distanceMeters >= minDist && Boolean(a.summaryPolyline))
    .map((a) => ({
      activity: a,
      coords: decodePolyline(a.summaryPolyline!),
    }))
    .filter((c) => c.coords.length >= 3);

  interface Cluster {
    sportType: SportType;
    anchor: ActivitySummary;
    anchorCoords: Array<[number, number]>;
    members: ActivitySummary[];
  }

  const clusters: Cluster[] = [];

  for (const item of candidates) {
    let matched: Cluster | null = null;
    for (const cluster of clusters) {
      if (cluster.sportType !== item.activity.sportType) continue;
      const ratio =
        Math.min(cluster.anchor.distanceMeters, item.activity.distanceMeters) /
        Math.max(cluster.anchor.distanceMeters, item.activity.distanceMeters);
      if (ratio < 0.72) continue;

      const dev = routeSimilarityMeters(cluster.anchorCoords, item.coords);
      if (dev <= maxDev) {
        matched = cluster;
        break;
      }
    }

    if (matched) {
      matched.members.push(item.activity);
    } else {
      clusters.push({
        sportType: item.activity.sportType,
        anchor: item.activity,
        anchorCoords: item.coords,
        members: [item.activity],
      });
    }
  }

  return clusters
    .filter((c) => c.members.length >= minEfforts)
    .map((c) => {
      const sortedByDate = [...c.members].sort(
        (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)
      );
      const validPaces = sortedByDate.filter((m) => m.avgPaceSecPerKm && m.avgPaceSecPerKm > 0);
      const best =
        validPaces.length > 0
          ? validPaces.reduce((min, cur) =>
              (cur.avgPaceSecPerKm ?? Infinity) < (min.avgPaceSecPerKm ?? Infinity) ? cur : min
            )
          : sortedByDate.reduce((min, cur) =>
              cur.movingTimeSec < min.movingTimeSec ? cur : min
            );

      const avgPace =
        validPaces.length > 0
          ? validPaces.reduce((s, m) => s + (m.avgPaceSecPerKm ?? 0), 0) / validPaces.length
          : null;

      const firstPace = sortedByDate[0].avgPaceSecPerKm;
      const latest = sortedByDate[sortedByDate.length - 1];
      const latestPace = latest.avgPaceSecPerKm;
      const improvementPct =
        firstPace && latestPace && firstPace > 0
          ? Number((((firstPace - latestPace) / firstPace) * 100).toFixed(1))
          : null;

      const avgDist =
        sortedByDate.reduce((s, m) => s + m.distanceMeters, 0) / sortedByDate.length;

      return {
        id: c.anchor.id,
        name: `${c.anchor.title} Course`,
        sportType: c.sportType,
        distanceMeters: Number(avgDist.toFixed(1)),
        summaryPolyline: c.anchor.summaryPolyline!,
        effortCount: sortedByDate.length,
        bestActivityId: best.id,
        bestPaceSecPerKm: best.avgPaceSecPerKm,
        bestMovingTimeSec: best.movingTimeSec,
        avgPaceSecPerKm: avgPace ? Number(avgPace.toFixed(1)) : null,
        latestActivityId: latest.id,
        latestStartedAt: latest.startedAt,
        improvementPct,
        efforts: sortedByDate.map((m) => ({
          activityId: m.id,
          title: m.title,
          startedAt: m.startedAt,
          distanceMeters: m.distanceMeters,
          movingTimeSec: m.movingTimeSec,
          avgPaceSecPerKm: m.avgPaceSecPerKm,
          avgHeartRate: m.avgHeartRate,
          isPr: m.id === best.id,
        })),
      };
    })
    .sort((a, b) => b.effortCount - a.effortCount);
}

/**
 * Interpolates where a **Live Ghost Pacer** should be right now given elapsed active seconds
 * along a previous route geometry ([lng, lat]).
 */
export function computeGhostPacerState(params: {
  activeTimeSec: number;
  currentDistanceMeters: number;
  ghostTotalDistanceMeters: number;
  ghostTotalMovingTimeSec: number;
  ghostGeometry: Array<[number, number]>; // [lng, lat]
}): {
  ghostPosition: [number, number] | null;
  ghostDistanceMeters: number;
  deltaMeters: number; // Positive = YOU are ahead of ghost!
  deltaSeconds: number; // Positive = YOU are faster/ahead of ghost!
  progressPct: number;
  finished: boolean;
} {
  const {
    activeTimeSec,
    currentDistanceMeters,
    ghostTotalDistanceMeters,
    ghostTotalMovingTimeSec,
    ghostGeometry,
  } = params;

  if (ghostTotalMovingTimeSec <= 0 || ghostTotalDistanceMeters <= 0 || ghostGeometry.length < 2) {
    return {
      ghostPosition: null,
      ghostDistanceMeters: 0,
      deltaMeters: 0,
      deltaSeconds: 0,
      progressPct: 0,
      finished: false,
    };
  }

  const ratio = Math.min(1, Math.max(0, activeTimeSec / ghostTotalMovingTimeSec));
  const ghostDistanceMeters = ghostTotalDistanceMeters * ratio;
  const idx = Math.min(
    ghostGeometry.length - 1,
    Math.round(ratio * (ghostGeometry.length - 1))
  );
  const deltaMeters = Math.round(currentDistanceMeters - ghostDistanceMeters);
  const avgGhostSpeed = ghostTotalDistanceMeters / ghostTotalMovingTimeSec;
  const deltaSeconds = avgGhostSpeed > 0.1 ? Math.round(deltaMeters / avgGhostSpeed) : 0;

  return {
    ghostPosition: ghostGeometry[idx],
    ghostDistanceMeters: Math.round(ghostDistanceMeters),
    deltaMeters,
    deltaSeconds,
    progressPct: Math.round(ratio * 100),
    finished: ratio >= 1,
  };
}
