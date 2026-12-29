import { GPS_GAP_THRESHOLD_SEC, haversineDistanceMeters } from "@/features/gps/engine";
import type { GpsPoint } from "@/types/domain";

export interface ReplayVertex {
  lng: number;
  lat: number;
  cumDistM: number;
  elapsedSec: number;
  speedMps: number;
  paceSecPerKm: number | null;
  altitudeM: number | null;
  heartRate: number | null;
  bearingDeg: number;
  isGapBreak: boolean;
}

export interface SmoothReplayTrack {
  vertices: ReplayVertex[];
  totalDistanceM: number;
  totalDurationSec: number;
  /** Raw full display coordinates matching the smoothed geometry ([lng, lat]). */
  coords: Array<[number, number]>;
}

export interface ReplaySample {
  lng: number;
  lat: number;
  cumDistM: number;
  progress: number; // 0..1
  elapsedSec: number;
  speedMps: number;
  paceSecPerKm: number | null;
  altitudeM: number | null;
  heartRate: number | null;
  bearingDeg: number;
  /** Exact smoothed polyline ending cleanly at the interpolated tip [lng, lat]. */
  trailCoords: Array<[number, number]>;
}

export function computeBearingDeg(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLng = toRad(lng2 - lng1);
  const y = Math.sin(dLng) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function lerpAngleDeg(fromDeg: number, toDeg: number, t: number): number {
  const diff = ((toDeg - fromDeg + 540) % 360) - 180;
  return (fromDeg + diff * t + 360) % 360;
}

/** Frame-rate-independent exponential scalar damping. */
export function damp(current: number, target: number, lambda: number, dtSec: number): number {
  const alpha = 1 - Math.exp(-lambda * Math.max(0, dtSec));
  return current + (target - current) * alpha;
}

/** Frame-rate-independent shortest-arc angular damping. */
export function dampAngleDeg(
  currentDeg: number,
  targetDeg: number,
  lambda: number,
  dtSec: number
): number {
  const alpha = 1 - Math.exp(-lambda * Math.max(0, dtSec));
  return lerpAngleDeg(currentDeg, targetDeg, alpha);
}

interface RawNode {
  lng: number;
  lat: number;
  ts: number;
  seg: number;
  alt: number | null;
  spd: number | null;
  hr: number | null;
}

/**
 * Chaikin corner-cutting smoothing for a single contiguous GPS segment.
 * Preserves exact start & end points while rounding sharp sidewalk GPS zig-zags.
 */
function smoothSegmentChaikin(nodes: RawNode[], iterations = 2): RawNode[] {
  if (nodes.length < 3) return nodes;
  let current = nodes;

  for (let pass = 0; pass < iterations; pass++) {
    const next: RawNode[] = [current[0]];
    for (let i = 0; i < current.length - 1; i++) {
      const a = current[i];
      const b = current[i + 1];

      const blendOpt = (va: number | null, vb: number | null, w: number) => {
        if (va !== null && vb !== null) return va + (vb - va) * w;
        return w < 0.5 ? va ?? vb : vb ?? va;
      };

      next.push({
        lng: a.lng * 0.75 + b.lng * 0.25,
        lat: a.lat * 0.75 + b.lat * 0.25,
        ts: a.ts + (b.ts - a.ts) * 0.25,
        seg: a.seg,
        alt: blendOpt(a.alt, b.alt, 0.25),
        spd: blendOpt(a.spd, b.spd, 0.25),
        hr: blendOpt(a.hr, b.hr, 0.25),
      });
      next.push({
        lng: a.lng * 0.25 + b.lng * 0.75,
        lat: a.lat * 0.25 + b.lat * 0.75,
        ts: a.ts + (b.ts - a.ts) * 0.75,
        seg: a.seg,
        alt: blendOpt(a.alt, b.alt, 0.75),
        spd: blendOpt(a.spd, b.spd, 0.75),
        hr: blendOpt(a.hr, b.hr, 0.75),
      });
    }
    next.push(current[current.length - 1]);
    current = next;
  }

  return current;
}

/**
 * Circular moving-average smoothing over angles to eliminate camera heading whip.
 */
function smoothBearings(bearings: number[], windowRadius = 6): number[] {
  if (bearings.length < 3) return bearings;
  const out = new Array<number>(bearings.length);
  for (let i = 0; i < bearings.length; i++) {
    let sinSum = 0;
    let cosSum = 0;
    const start = Math.max(0, i - windowRadius);
    const end = Math.min(bearings.length - 1, i + windowRadius);
    for (let j = start; j <= end; j++) {
      // Gentle triangular weight favors center without snapping
      const weight = windowRadius + 1 - Math.abs(j - i);
      const rad = (bearings[j] * Math.PI) / 180;
      sinSum += Math.sin(rad) * weight;
      cosSum += Math.cos(rad) * weight;
    }
    out[i] = ((Math.atan2(sinSum, cosSum) * 180) / Math.PI + 360) % 360;
  }
  return out;
}

/**
 * Builds a smooth, distance-indexed replay track suitable for buttery 60 FPS
 * 2D playback and heavily stabilized 3D drone flyovers.
 */
export function buildSmoothReplayTrack(
  points: GpsPoint[],
  fallbackCoords: Array<[number, number]>,
  options: { smoothingIterations?: number; bearingLookAheadMeters?: number } = {}
): SmoothReplayTrack {
  const accepted = points
    .filter(
      (p) =>
        !p.isFilteredOut &&
        Number.isFinite(p.lng) &&
        Number.isFinite(p.lat) &&
        Number.isFinite(p.timestampMs)
    )
    .sort((a, b) => a.seq - b.seq);
  const raw: RawNode[] =
    accepted.length >= 2
      ? accepted.map((p) => ({
          lng: p.lng,
          lat: p.lat,
          ts: p.timestampMs,
          seg: p.segmentIndex,
          alt: p.altitudeM,
          spd: p.speedMps,
          hr: p.heartRate,
        }))
      : fallbackCoords
          .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat))
          .map(([lng, lat], i) => ({
            lng,
            lat,
            ts: i * 1000,
            seg: 0,
            alt: null,
            spd: null,
            hr: null,
          }));

  if (raw.length < 2) {
    return { vertices: [], totalDistanceM: 0, totalDurationSec: 0, coords: [] };
  }

  // Split into contiguous segments at segmentIndex changes or >25s GPS gaps
  const segments: RawNode[][] = [];
  let activeSeg: RawNode[] = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = raw[i - 1];
    const curr = raw[i];
    const dtSec = (curr.ts - prev.ts) / 1000;
    if (curr.seg !== prev.seg || dtSec > GPS_GAP_THRESHOLD_SEC) {
      if (activeSeg.length >= 1) segments.push(activeSeg);
      activeSeg = [curr];
    } else {
      activeSeg.push(curr);
    }
  }
  if (activeSeg.length >= 1) segments.push(activeSeg);

  // Light pre-downsample on very dense tracks (> 500 pts) before Chaikin keeps vertex counts crisp
  const smoothingPasses = options.smoothingIterations ?? 2;
  const smoothedSegments = segments.map((seg) => {
    if (seg.length <= 2) return seg;
    const maxRawPerSeg = Math.max(20, Math.round((seg.length / raw.length) * 280));
    const step = Math.max(1, Math.ceil(seg.length / maxRawPerSeg));
    const decimated = seg.filter((_, idx) => idx % step === 0 || idx === seg.length - 1);
    return smoothSegmentChaikin(decimated, smoothingPasses);
  });

  const vertices: ReplayVertex[] = [];
  let cumDist = 0;
  const startTs = raw[0].ts;

  for (let sIdx = 0; sIdx < smoothedSegments.length; sIdx++) {
    const seg = smoothedSegments[sIdx];
    for (let i = 0; i < seg.length; i++) {
      const curr = seg[i];
      const isGapBreak = sIdx > 0 && i === 0;
      const prev = vertices.length > 0 ? vertices[vertices.length - 1] : null;
      const segDist =
        prev && !isGapBreak
          ? haversineDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng)
          : 0;
      if (prev && !isGapBreak && segDist < 0.05 && i < seg.length - 1) {
        continue; // skip duplicate zero-length vertex
      }
      cumDist += segDist;

      const elapsedRaw = Math.max(0, (curr.ts - startTs) / 1000);
      const rawDt = prev && !isGapBreak ? elapsedRaw - prev.elapsedSec : 0;
      const speedMps =
        curr.spd !== null && Number.isFinite(curr.spd) && curr.spd >= 0
          ? curr.spd
          : !isGapBreak && rawDt >= 0.1
            ? segDist / rawDt
            : prev?.speedMps ?? 0;
      const paceSecPerKm = speedMps > 0.25 ? 1000 / speedMps : null;

      vertices.push({
        lng: curr.lng,
        lat: curr.lat,
        cumDistM: cumDist,
        elapsedSec: prev ? Math.max(prev.elapsedSec, elapsedRaw) : elapsedRaw,
        speedMps,
        paceSecPerKm,
        altitudeM: curr.alt,
        heartRate: curr.hr,
        bearingDeg: 0,
        isGapBreak,
      });
    }
  }

  if (vertices.length < 2) {
    return { vertices: [], totalDistanceM: 0, totalDurationSec: 0, coords: [] };
  }

  // Distance-windowed look-ahead bearing (~75m ahead along the route anticipates corners cleanly!)
  const lookAheadM = options.bearingLookAheadMeters ?? Math.min(85, Math.max(30, cumDist * 0.04));
  const rawBearings = new Array<number>(vertices.length).fill(0);
  let lastValid = 0;

  for (let i = 0; i < vertices.length; i++) {
    const curr = vertices[i];
    const targetDist = curr.cumDistM + lookAheadM;
    let j = i + 1;
    while (j < vertices.length - 1 && vertices[j].cumDistM < targetDist && !vertices[j].isGapBreak) {
      j++;
    }
    const ahead = vertices[Math.min(vertices.length - 1, j)];
    if (ahead && (ahead.lat !== curr.lat || ahead.lng !== curr.lng) && !ahead.isGapBreak) {
      lastValid = computeBearingDeg(curr.lat, curr.lng, ahead.lat, ahead.lng);
    } else if (i > 0) {
      const prev = vertices[i - 1];
      if ((curr.lat !== prev.lat || curr.lng !== prev.lng) && !curr.isGapBreak) {
        lastValid = computeBearingDeg(prev.lat, prev.lng, curr.lat, curr.lng);
      }
    }
    rawBearings[i] = lastValid;
  }

  // Dual-pass circular smoothing yields cinema-drone camera turns with zero wobble
  const smoothOnce = smoothBearings(rawBearings, Math.min(8, Math.max(3, Math.floor(vertices.length / 40))));
  const smoothTwice = smoothBearings(smoothOnce, Math.min(6, Math.max(2, Math.floor(vertices.length / 60))));
  for (let i = 0; i < vertices.length; i++) {
    vertices[i].bearingDeg = smoothTwice[i];
  }

  return {
    vertices,
    totalDistanceM: cumDist,
    totalDurationSec: vertices[vertices.length - 1].elapsedSec,
    coords: vertices.map((v) => [v.lng, v.lat] as [number, number]),
  };
}

/**
 * Samples the exact fractional interpolated state at any distance along the track.
 * Guarantees smooth pixel-by-pixel motion with zero discrete GPS stepping.
 */
export function sampleReplayAtDistance(
  track: SmoothReplayTrack,
  targetDistM: number
): ReplaySample | null {
  const { vertices, totalDistanceM } = track;
  if (vertices.length < 2) return null;

  const clamped = Math.max(0, Math.min(totalDistanceM, targetDistM));
  const progress = totalDistanceM > 0 ? clamped / totalDistanceM : 0;

  // Binary search for segment [lo, hi] bracketing `clamped`
  let lo = 0;
  let hi = vertices.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (vertices[mid].cumDistM <= clamped) lo = mid;
    else hi = mid;
  }

  const a = vertices[lo];
  const b = vertices[hi];
  const span = b.cumDistM - a.cumDistM;
  const t = span > 1e-6 && !b.isGapBreak ? Math.max(0, Math.min(1, (clamped - a.cumDistM) / span)) : 0;

  const lng = a.lng + (b.lng - a.lng) * t;
  const lat = a.lat + (b.lat - a.lat) * t;
  const elapsedSec = a.elapsedSec + (b.elapsedSec - a.elapsedSec) * t;
  const speedMps = a.speedMps + (b.speedMps - a.speedMps) * t;
  const paceSecPerKm =
    speedMps > 0.25 ? 1000 / speedMps : a.paceSecPerKm ?? b.paceSecPerKm ?? null;
  const altitudeM =
    a.altitudeM !== null && b.altitudeM !== null
      ? a.altitudeM + (b.altitudeM - a.altitudeM) * t
      : a.altitudeM ?? b.altitudeM;
  const heartRate =
    a.heartRate !== null && b.heartRate !== null
      ? Math.round(a.heartRate + (b.heartRate - a.heartRate) * t)
      : a.heartRate ?? b.heartRate;
  const bearingDeg = lerpAngleDeg(a.bearingDeg, b.bearingDeg, t);

  const trailCoords: Array<[number, number]> = track.coords.slice(0, lo + 1);
  const lastTip = trailCoords[trailCoords.length - 1];
  if (!lastTip || lastTip[0] !== lng || lastTip[1] !== lat) {
    trailCoords.push([lng, lat]);
  }

  return {
    lng,
    lat,
    cumDistM: clamped,
    progress,
    elapsedSec,
    speedMps,
    paceSecPerKm,
    altitudeM,
    heartRate,
    bearingDeg,
    trailCoords,
  };
}
