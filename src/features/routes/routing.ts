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

  const profile = sportType === "cycling" ? "cycling" : "foot";
  const coordsParam = waypoints.map((w) => `${w.lng.toFixed(6)},${w.lat.toFixed(6)}`).join(";");
  const url = `https://router.project-osrm.org/route/v1/${profile}/${coordsParam}?overview=full&geometries=geojson&steps=true`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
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
    sampled.push([last[1], last[0]]);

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

  // Loop: 4-corner polygon scaled so road-snapped perimeter roughly matches targetDistanceKm
  const radiusKm = Math.max(0.2, (targetDistanceKm / (2 * Math.PI)) * 0.85);
  return [
    { lat: startLat, lng: startLng, label: "Start" },
    offset(radiusKm * 1.15, baseBearing),
    offset(radiusKm * 1.35, baseBearing + Math.PI / 3),
    offset(radiusKm * 1.0, baseBearing + (2 * Math.PI) / 3),
    { lat: startLat, lng: startLng, label: "Finish" },
  ];
}

/**
 * Computes minimum distance (meters) from a live GPS point to a guided route polyline
 * plus approximate remaining distance along the route.
 */
export function computeRouteGuidance(
  currentLat: number,
  currentLng: number,
  geometry: Array<[number, number]> // [lng, lat]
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

  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < geometry.length; i++) {
    const d = haversineDistanceMeters(currentLat, currentLng, geometry[i][1], geometry[i][0]);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }

  let remaining = 0;
  for (let i = bestIdx; i < geometry.length - 1; i++) {
    remaining += haversineDistanceMeters(
      geometry[i][1],
      geometry[i][0],
      geometry[i + 1][1],
      geometry[i + 1][0]
    );
  }

  return {
    distanceOffRouteMeters: Math.round(bestDist),
    remainingDistanceMeters: Math.round(remaining),
    nearestIndex: bestIdx,
    isOffRoute: bestDist > 45,
  };
}
