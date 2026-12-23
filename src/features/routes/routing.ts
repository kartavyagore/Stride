import { encodePolyline, haversineDistanceMeters } from "@/features/gps/engine";
import type { SportType } from "@/types/domain";

export interface RouteWaypoint {
  lat: number;
  lng: number;
  label?: string;
}

export interface RouteTurnNote {
  instruction: string;
  distanceMeters: number;
}

export interface ComputedRouteResult {
  distanceMeters: number;
  estimatedDurationSec: number;
  geometry: Array<[number, number]>; // GeoJSON [lng, lat]
  summaryPolyline: string | null;
  turnNotes: RouteTurnNote[];
  snappedToRoads: boolean;
}

/**
 * Typical conservative speeds (m/s) used purely for route duration *estimates*.
 */
export const ESTIMATED_SPORT_SPEED_MPS: Record<SportType, number> = {
  walking: 1.35, // ~12:20 / km
  hiking: 1.15, // ~14:30 / km
  running: 2.85, // ~5:50 / km
  cycling: 6.2, // ~22.3 km/h
};

/**
 * Generates straight-line fallback geometry & distance between waypoints when offline or OSRM fails.
 */
export function buildStraightLineRoute(
  waypoints: RouteWaypoint[],
  sportType: SportType
): ComputedRouteResult {
  const geometry: Array<[number, number]> = waypoints.map((w) => [w.lng, w.lat]);
  let dist = 0;
  for (let i = 1; i < waypoints.length; i++) {
    dist += haversineDistanceMeters(
      waypoints[i - 1].lat,
      waypoints[i - 1].lng,
      waypoints[i].lat,
      waypoints[i].lng
    );
  }
  const poly =
    waypoints.length >= 2
      ? encodePolyline(waypoints.map((w) => [w.lat, w.lng]))
      : null;

  return {
    distanceMeters: Number(dist.toFixed(1)),
    estimatedDurationSec: Math.round(dist / ESTIMATED_SPORT_SPEED_MPS[sportType]),
    geometry,
    summaryPolyline: poly,
    turnNotes:
      waypoints.length >= 2
        ? [{ instruction: "Follow straight-line guide between waypoints (offline/unsnapped).", distanceMeters: Math.round(dist) }]
        : [],
    snappedToRoads: false,
  };
}

/**
 * Snaps waypoints onto real streets/paths using the free public OSRM API (zero API key required).
 * Falls back cleanly to straight-line segments when offline or rate-limited.
 */
export async function snapWaypointsWithOsrm(
  waypoints: RouteWaypoint[],
  sportType: SportType
): Promise<ComputedRouteResult> {
  if (waypoints.length < 2) {
    return buildStraightLineRoute(waypoints, sportType);
  }

  const profile = sportType === "cycling" ? "bike" : "foot";
  const coordsParam = waypoints.map((w) => `${w.lng.toFixed(6)},${w.lat.toFixed(6)}`).join(";");
  const url = `https://router.project-osrm.org/route/v1/${profile}/${coordsParam}?overview=full&geometries=geojson&steps=true`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return buildStraightLineRoute(waypoints, sportType);

    const json = (await res.json()) as {
      code?: string;
      routes?: Array<{
        distance: number;
        geometry?: { coordinates: Array<[number, number]> };
        legs?: Array<{
          steps?: Array<{
            distance: number;
            name?: string;
            maneuver?: { type?: string; modifier?: string };
          }>;
        }>;
      }>;
    };

    const route = json.routes?.[0];
    const coords = route?.geometry?.coordinates;
    if (!route || !coords || coords.length < 2) {
      return buildStraightLineRoute(waypoints, sportType);
    }

    const turnNotes: RouteTurnNote[] = [];
    for (const leg of route.legs ?? []) {
      for (const step of leg.steps ?? []) {
        if (step.distance < 15) continue;
        const type = step.maneuver?.type ?? "continue";
        const mod = step.maneuver?.modifier ? ` ${step.maneuver.modifier}` : "";
        const street = step.name ? ` onto ${step.name}` : "";
        const label =
          type === "depart"
            ? `Head${mod}${street}`
            : type === "arrive"
              ? "Arrive at destination"
              : `${type.charAt(0).toUpperCase() + type.slice(1)}${mod}${street}`;
        turnNotes.push({
          instruction: label,
          distanceMeters: Math.round(step.distance),
        });
      }
    }

    // Downsample polyline for compact feed thumbnails (max ~180 pts)
    const stepSize = Math.max(1, Math.floor(coords.length / 180));
    const sampled: Array<[number, number]> = [];
    for (let i = 0; i < coords.length; i += stepSize) {
      sampled.push([coords[i][1], coords[i][0]]);
    }
    const last = coords[coords.length - 1];
    if (
      sampled.length === 0 ||
      sampled[sampled.length - 1][0] !== last[1] ||
      sampled[sampled.length - 1][1] !== last[0]
    ) {
      sampled.push([last[1], last[0]]);
    }

    return {
      distanceMeters: Number(route.distance.toFixed(1)),
      estimatedDurationSec: Math.round(route.distance / ESTIMATED_SPORT_SPEED_MPS[sportType]),
      geometry: coords,
      summaryPolyline: encodePolyline(sampled),
      turnNotes: turnNotes.slice(0, 40),
      snappedToRoads: true,
    };
  } catch {
    return buildStraightLineRoute(waypoints, sportType);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Generates candidate loop or out-and-back waypoints around a start point for AI Route discovery.
 */
export function generateRouteWaypoints(params: {
  startLat: number;
  startLng: number;
  targetDistanceKm: number;
  shape: "loop" | "out_and_back";
  bearingDeg?: number;
}): RouteWaypoint[] {
  const { startLat, startLng, targetDistanceKm, shape } = params;
  const baseBearing = ((params.bearingDeg ?? Math.random() * 360) * Math.PI) / 180;
  const latDegPerKm = 1 / 111.195;
  const lngDegPerKm = 1 / (111.195 * Math.max(0.2, Math.cos((startLat * Math.PI) / 180)));

  const offset = (distKm: number, bearingRad: number): RouteWaypoint => ({
    lat: Number((startLat + Math.cos(bearingRad) * distKm * latDegPerKm).toFixed(6)),
    lng: Number((startLng + Math.sin(bearingRad) * distKm * lngDegPerKm).toFixed(6)),
  });

  if (shape === "out_and_back") {
    // Factor 0.78 accounts for real road winding vs straight-line distance
    const legKm = Math.max(0.25, (targetDistanceKm / 2) * 0.78);
    const turnaround = offset(legKm, baseBearing);
    return [
      { lat: startLat, lng: startLng, label: "Start" },
      { ...turnaround, label: "Turnaround" },
      { lat: startLat, lng: startLng, label: "Finish" },
    ];
  }

  // Loop: 4-corner polygon with straight-line unit perimeter ~4.6254*r;
  // ~1.18 road-winding factor gives road perimeter ~5.46*r.
  const radiusKm = Math.max(0.2, targetDistanceKm / 5.46);
  return [
    { lat: startLat, lng: startLng, label: "Start" },
    offset(radiusKm * 1.15, baseBearing),
    offset(radiusKm * 1.35, baseBearing + Math.PI / 3),
    offset(radiusKm * 1.0, baseBearing + (2 * Math.PI) / 3),
    { lat: startLat, lng: startLng, label: "Finish" },
  ];
}

/**
 * Shortest distance (meters) from point P to segment AB in a local tangent-plane projection.
 */
function pointToSegmentDistanceMeters(
  pLat: number,
  pLng: number,
  aLng: number,
  aLat: number,
  bLng: number,
  bLat: number
): { distanceMeters: number; t: number } {
  const cosLat = Math.max(0.01, Math.cos((pLat * Math.PI) / 180));
  const mPerDegLat = 111_194.9266;
  const mPerDegLng = mPerDegLat * cosLat;

  const ax = (aLng - pLng) * mPerDegLng;
  const ay = (aLat - pLat) * mPerDegLat;
  const bx = (bLng - pLng) * mPerDegLng;
  const by = (bLat - pLat) * mPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    return { distanceMeters: Math.hypot(ax, ay), t: 0 };
  }
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  return { distanceMeters: Math.hypot(ax + t * dx, ay + t * dy), t };
}

/**
 * Computes minimum point-to-segment distance (meters) from a live GPS point to a guided
 * route polyline plus remaining distance along the route. Accepts an optional `previousIndex`
 * hint to search a forward progress window first so loops & out-and-backs do not jump
 * prematurely to the finish.
 */
export function computeRouteGuidance(
  currentLat: number,
  currentLng: number,
  geometry: Array<[number, number]>, // [lng, lat]
  options?: { previousIndex?: number }
): {
  distanceOffRouteMeters: number;
  remainingDistanceMeters: number;
  nearestIndex: number;
  isOffRoute: boolean;
} {
  if (geometry.length < 2) {
    return {
      distanceOffRouteMeters: 0,
      remainingDistanceMeters: 0,
      nearestIndex: 0,
      isOffRoute: false,
    };
  }

  const searchRange = (startSeg: number, endSeg: number) => {
    let bestSegIdx = startSeg;
    let bestDist = Infinity;
    let bestT = 0;
    for (let i = startSeg; i <= endSeg; i++) {
      const { distanceMeters, t } = pointToSegmentDistanceMeters(
        currentLat,
        currentLng,
        geometry[i][0],
        geometry[i][1],
        geometry[i + 1][0],
        geometry[i + 1][1]
      );
      if (distanceMeters < bestDist) {
        bestDist = distanceMeters;
        bestSegIdx = i;
        bestT = t;
      }
    }
    return { bestSegIdx, bestDist, bestT };
  };

  const maxSeg = geometry.length - 2;
  let match: { bestSegIdx: number; bestDist: number; bestT: number };

  if (
    options?.previousIndex !== undefined &&
    options.previousIndex >= 0 &&
    options.previousIndex <= maxSeg
  ) {
    // Prefer a local forward window around previous progress so loops stay anchored
    const winStart = Math.max(0, options.previousIndex - 3);
    const winEnd = Math.min(maxSeg, options.previousIndex + 30);
    const local = searchRange(winStart, winEnd);
    if (local.bestDist <= 90) {
      match = local;
    } else {
      match = searchRange(0, maxSeg);
    }
  } else {
    match = searchRange(0, maxSeg);
  }

  const segLen = haversineDistanceMeters(
    geometry[match.bestSegIdx][1],
    geometry[match.bestSegIdx][0],
    geometry[match.bestSegIdx + 1][1],
    geometry[match.bestSegIdx + 1][0]
  );
  let remaining = segLen * (1 - match.bestT);
  for (let i = match.bestSegIdx + 1; i < geometry.length - 1; i++) {
    remaining += haversineDistanceMeters(
      geometry[i][1],
      geometry[i][0],
      geometry[i + 1][1],
      geometry[i + 1][0]
    );
  }

  return {
    distanceOffRouteMeters: Math.round(match.bestDist),
    remainingDistanceMeters: Math.round(remaining),
    nearestIndex: match.bestSegIdx,
    isOffRoute: match.bestDist > 45,
  };
}
