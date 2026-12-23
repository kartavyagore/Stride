import {
  computeElevationMetrics,
  encodePolyline,
  GPS_GAP_THRESHOLD_SEC,
  haversineDistanceMeters,
} from "@/features/gps/engine";
import type { GpsPoint, SportType } from "@/types/domain";

export interface MapMatchResult {
  matchedDistanceMeters: number;
  matchedPolyline: string;
  confidence: number | null;
  provider: "osrm";
}

export interface DemElevationResult {
  elevationGainM: number;
  elevationLossM: number;
  minAltitudeM: number;
  maxAltitudeM: number;
  sampledPoints: number;
  provider: "open-meteo";
}

export interface GpsEnrichmentSummary {
  rawDistanceMeters: number;
  mapMatchedDistanceMeters: number | null;
  mapMatchedProvider: "osrm" | null;
  mapMatchedConfidence: number | null;
  rawElevationGainM: number;
  rawElevationLossM: number;
  demElevationGainM: number | null;
  demElevationLossM: number | null;
  demMinAltitudeM: number | null;
  demMaxAltitudeM: number | null;
  demProvider: "open-meteo" | null;
  gapBreakCount: number;
}

const OSRM_BASE = "https://router.project-osrm.org";
const OPEN_METEO_ELEVATION_URL = "https://api.open-meteo.com/v1/elevation";

function sampleEvenly<T>(items: T[], maxItems: number): T[] {
  if (items.length <= maxItems) return items;
  const out: T[] = [];
  const step = (items.length - 1) / (maxItems - 1);
  for (let i = 0; i < maxItems; i++) {
    out.push(items[Math.round(i * step)]);
  }
  return out;
}

function osrmProfile(sportType: SportType): "foot" | "bike" {
  return sportType === "cycling" ? "bike" : "foot";
}

function computeLineDistanceMeters(coordsLngLat: Array<[number, number]>): number {
  let dist = 0;
  for (let i = 1; i < coordsLngLat.length; i++) {
    dist += haversineDistanceMeters(
      coordsLngLat[i - 1][1],
      coordsLngLat[i - 1][0],
      coordsLngLat[i][1],
      coordsLngLat[i][0]
    );
  }
  return dist;
}

/**
 * Counts how many GPS gaps (>25s) occurred within the same segment.
 */
export function countGpsGapBreaks(points: GpsPoint[]): number {
  const accepted = points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
  let gaps = 0;
  for (let i = 1; i < accepted.length; i++) {
    const prev = accepted[i - 1];
    const curr = accepted[i];
    if (curr.segmentIndex !== prev.segmentIndex) continue;
    const dtSec = (curr.timestampMs - prev.timestampMs) / 1000;
    if (dtSec > GPS_GAP_THRESHOLD_SEC) {
      gaps += 1;
    }
  }
  return gaps;
}

/**
 * Best-effort snap-to-road map matching via OSRM `/match/v1/{profile}`.
 * Rejects implausible matches (ratio outside 0.7x–1.35x of raw GPS distance)
 * so road-network quirks never corrupt real distance.
 */
export async function snapRouteToRoads(
  points: GpsPoint[],
  sportType: SportType,
  rawDistanceMeters: number
): Promise<MapMatchResult | null> {
  const accepted = points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
  if (accepted.length < 4 || rawDistanceMeters < 100) return null;

  // Keep request well within public OSRM coordinate limits (<= 70 points)
  const sampled = sampleEvenly(accepted, 70);
  const coordsParam = sampled
    .map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`)
    .join(";");
  const radiusParam = sampled
    .map((p) => {
      const r = p.accuracyM !== null ? Math.min(35, Math.max(10, Math.round(p.accuracyM))) : 20;
      return String(r);
    })
    .join(";");

  const profile = osrmProfile(sportType);
  const url = `${OSRM_BASE}/match/v1/${profile}/${coordsParam}?overview=full&geometries=geojson&tidy=true&radiuses=${radiusParam}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      code?: string;
      matchings?: Array<{
        confidence?: number;
        distance?: number;
        geometry?: { coordinates?: Array<[number, number]> };
      }>;
    };

    if (data.code !== "Ok" || !Array.isArray(data.matchings) || data.matchings.length === 0) {
      return null;
    }

    const mergedCoords: Array<[number, number]> = [];
    let totalMatchedDist = 0;
    let confSum = 0;
    let confCount = 0;

    for (const m of data.matchings) {
      const ring = m.geometry?.coordinates;
      if (!Array.isArray(ring) || ring.length < 2) continue;
      for (const c of ring) {
        if (
          Array.isArray(c) &&
          c.length >= 2 &&
          Number.isFinite(c[0]) &&
          Number.isFinite(c[1])
        ) {
          mergedCoords.push([c[0], c[1]]);
        }
      }
      totalMatchedDist += Number.isFinite(m.distance)
        ? Number(m.distance)
        : computeLineDistanceMeters(ring);
      if (Number.isFinite(m.confidence)) {
        confSum += Number(m.confidence);
        confCount += 1;
      }
    }

    if (mergedCoords.length < 2 || totalMatchedDist <= 0) return null;

    // Sanity guard against wild detours
    const ratio = totalMatchedDist / rawDistanceMeters;
    if (ratio < 0.7 || ratio > 1.35) {
      return null;
    }

    const polyDownsampled = sampleEvenly(mergedCoords, 180).map(
      ([lng, lat]) => [lat, lng] as [number, number]
    );

    return {
      matchedDistanceMeters: Number(totalMatchedDist.toFixed(1)),
      matchedPolyline: encodePolyline(polyDownsampled),
      confidence: confCount > 0 ? Number((confSum / confCount).toFixed(2)) : null,
      provider: "osrm",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Replaces noisy phone GPS altitude (±15–30m drift) with free Open-Meteo DEM
 * terrain elevations sampled cleanly along the route (single batched HTTP call).
 */
export async function fetchDemElevationCorrection(
  points: GpsPoint[]
): Promise<DemElevationResult | null> {
  const accepted = points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
  if (accepted.length < 2) return null;

  // Open-Meteo supports up to 100 coordinates per query
  const sampled = sampleEvenly(accepted, 100);
  const lats = sampled.map((p) => p.lat.toFixed(5)).join(",");
  const lngs = sampled.map((p) => p.lng.toFixed(5)).join(",");
  const url = `${OPEN_METEO_ELEVATION_URL}?latitude=${lats}&longitude=${lngs}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;

    const data = (await res.json()) as { elevation?: Array<number | null> };
    if (!Array.isArray(data.elevation) || data.elevation.length !== sampled.length) {
      return null;
    }

    const demPoints: GpsPoint[] = sampled.map((p, idx) => ({
      ...p,
      altitudeM:
        typeof data.elevation![idx] === "number" && Number.isFinite(data.elevation![idx])
          ? Number(data.elevation![idx])
          : null,
    }));

    const elev = computeElevationMetrics(demPoints, 3.0);
    if (elev.minAltitudeM === null || elev.maxAltitudeM === null) {
      return null;
    }

    return {
      elevationGainM: elev.gainM,
      elevationLossM: elev.lossM,
      minAltitudeM: elev.minAltitudeM,
      maxAltitudeM: elev.maxAltitudeM,
      sampledPoints: sampled.length,
      provider: "open-meteo",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
