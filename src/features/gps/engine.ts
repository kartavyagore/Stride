import type {
  ActivitySplit,
  GpsPoint,
  MissingDataNote,
  SportType,
} from "@/types/domain";

const EARTH_RADIUS_M = 6_371_008.8;
export const GPS_GAP_THRESHOLD_SEC = 25;
export const DEFAULT_MAX_ACCURACY_METERS = 25;

/**
 * Sport-specific realistic upper-bound speed limits (m/s) used to detect GPS teleports.
 */
export const MAX_REALISTIC_SPEED_MPS: Record<SportType, number> = {
  walking: 5.5, // ~19.8 km/h
  hiking: 6.0, // ~21.6 km/h
  running: 12.0, // ~43.2 km/h (world-record sprint peak is ~12.4 m/s)
  cycling: 32.0, // ~115 km/h (fast descent)
};

/**
 * Minimum movement threshold (m/s) to count an interval toward moving time.
 */
export const MOVING_SPEED_THRESHOLD_MPS: Record<SportType, number> = {
  walking: 0.35,
  hiking: 0.3,
  running: 0.6,
  cycling: 0.9,
};

/**
 * Rough MET values for calorie *estimation* (always labeled as estimated).
 */
const SPORT_MET: Record<SportType, number> = {
  walking: 3.5,
  hiking: 6.0,
  running: 9.8,
  cycling: 7.5,
};

export interface GpsFilterOptions {
  maxAccuracyMeters?: number;
  minDisplacementMeters?: number;
  maxTimeJumpWithoutDistanceWarningSec?: number;
}

export interface GpsFilterDecision {
  accepted: boolean;
  reason: string | null;
  distanceFromPrevMeters: number;
  impliedSpeedMps: number | null;
  isGap: boolean;
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Geodesic Haversine distance in meters between two WGS84 coordinates.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const clampedA = Math.min(1, Math.max(0, a));
  const c = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
  return EARTH_RADIUS_M * c;
}

/**
 * Validates and filters a single candidate GPS point against the previous accepted point.
 * Never mutates or fabricates sensor readings; always reports why a point was rejected.
 */
export function evaluateGpsPoint(
  candidate: {
    lat: number;
    lng: number;
    timestampMs: number;
    accuracyM: number | null;
    segmentIndex: number;
  },
  prevAccepted: {
    lat: number;
    lng: number;
    timestampMs: number;
    accuracyM: number | null;
    segmentIndex: number;
  } | null,
  sportType: SportType,
  options: GpsFilterOptions = {}
): GpsFilterDecision {
  const maxAccuracy = options.maxAccuracyMeters ?? DEFAULT_MAX_ACCURACY_METERS;
  const minDisplacement = options.minDisplacementMeters ?? 2.0;

  // Validate numeric bounds
  if (
    !Number.isFinite(candidate.lat) ||
    !Number.isFinite(candidate.lng) ||
    candidate.lat < -90 ||
    candidate.lat > 90 ||
    candidate.lng < -180 ||
    candidate.lng > 180
  ) {
    return {
      accepted: false,
      reason: "invalid_coordinates",
      distanceFromPrevMeters: 0,
      impliedSpeedMps: null,
      isGap: false,
    };
  }

  // Reject (0, 0) null-island glitches
  if (Math.abs(candidate.lat) < 0.0001 && Math.abs(candidate.lng) < 0.0001) {
    return {
      accepted: false,
      reason: "null_island_fix",
      distanceFromPrevMeters: 0,
      impliedSpeedMps: null,
      isGap: false,
    };
  }

  // Reject unacceptably poor horizontal accuracy
  if (candidate.accuracyM !== null && candidate.accuracyM > maxAccuracy) {
    return {
      accepted: false,
      reason: `poor_accuracy_${Math.round(candidate.accuracyM)}m`,
      distanceFromPrevMeters: 0,
      impliedSpeedMps: null,
      isGap: false,
    };
  }

  if (!prevAccepted) {
    return {
      accepted: true,
      reason: null,
      distanceFromPrevMeters: 0,
      impliedSpeedMps: null,
      isGap: false,
    };
  }

  const dtSec = (candidate.timestampMs - prevAccepted.timestampMs) / 1000;
  if (dtSec <= 0) {
    return {
      accepted: false,
      reason: "non_monotonic_timestamp",
      distanceFromPrevMeters: 0,
      impliedSpeedMps: null,
      isGap: false,
    };
  }

  // Starting a new segment after pause/resume does not compute distance across the pause
  if (candidate.segmentIndex !== prevAccepted.segmentIndex) {
    return {
      accepted: true,
      reason: null,
      distanceFromPrevMeters: 0,
      impliedSpeedMps: null,
      isGap: false,
    };
  }

  const dist = haversineDistanceMeters(
    prevAccepted.lat,
    prevAccepted.lng,
    candidate.lat,
    candidate.lng
  );
  const maxAllowedSpeed = MAX_REALISTIC_SPEED_MPS[sportType];
  const gapThreshold = options.maxTimeJumpWithoutDistanceWarningSec ?? GPS_GAP_THRESHOLD_SEC;
  const isGap = dtSec > gapThreshold;

  // Do NOT bridge straight-line distance across long GPS gaps (>25s, tunnels/OS locks)
  if (isGap) {
    return {
      accepted: true,
      reason: null,
      distanceFromPrevMeters: 0,
      impliedSpeedMps: null,
      isGap: true,
    };
  }

  const impliedSpeed = dist / dtSec;

  if (impliedSpeed > maxAllowedSpeed && dist > 15) {
    return {
      accepted: false,
      reason: `speed_spike_${impliedSpeed.toFixed(1)}mps`,
      distanceFromPrevMeters: dist,
      impliedSpeedMps: impliedSpeed,
      isGap,
    };
  }

  // Jitter suppression: only inflate displacement floor when accuracy is explicitly reported
  // so GPX/TCX/FIT imports (accuracyM === null) keep dense 1 Hz walking/hiking points.
  const adaptiveMinDisp =
    candidate.accuracyM !== null
      ? Math.max(minDisplacement, Math.min(candidate.accuracyM * 0.4, 8))
      : minDisplacement;
  if (dist < adaptiveMinDisp && dtSec < 12) {
    return {
      accepted: false,
      reason: "stationary_jitter",
      distanceFromPrevMeters: dist,
      impliedSpeedMps: impliedSpeed,
      isGap: false,
    };
  }

  return {
    accepted: true,
    reason: null,
    distanceFromPrevMeters: dist,
    impliedSpeedMps: impliedSpeed,
    isGap,
  };
}

/**
 * Computes elevation gain/loss with hysteresis dead-band to avoid GPS altitude noise inflation.
 * Returns null min/max when no altitude values were recorded by the device.
 */
export function computeElevationMetrics(
  points: GpsPoint[],
  hysteresisMeters = 3.0
): {
  gainM: number;
  lossM: number;
  minAltitudeM: number | null;
  maxAltitudeM: number | null;
  coverageRatio: number;
} {
  const accepted = points.filter((p) => !p.isFilteredOut);
  const withAlt = accepted.filter(
    (p): p is GpsPoint & { altitudeM: number } =>
      p.altitudeM !== null && Number.isFinite(p.altitudeM)
  );

  if (accepted.length === 0 || withAlt.length === 0) {
    return {
      gainM: 0,
      lossM: 0,
      minAltitudeM: null,
      maxAltitudeM: null,
      coverageRatio: 0,
    };
  }

  let gain = 0;
  let loss = 0;
  let minAlt = withAlt[0].altitudeM;
  let maxAlt = withAlt[0].altitudeM;
  let anchorAlt = withAlt[0].altitudeM;
  let prevSegment = withAlt[0].segmentIndex;

  for (let i = 1; i < withAlt.length; i++) {
    const pt = withAlt[i];
    if (pt.altitudeM < minAlt) minAlt = pt.altitudeM;
    if (pt.altitudeM > maxAlt) maxAlt = pt.altitudeM;

    if (pt.segmentIndex !== prevSegment) {
      anchorAlt = pt.altitudeM;
      prevSegment = pt.segmentIndex;
      continue;
    }

    const delta = pt.altitudeM - anchorAlt;
    if (delta >= hysteresisMeters) {
      gain += delta;
      anchorAlt = pt.altitudeM;
    } else if (delta <= -hysteresisMeters) {
      loss += Math.abs(delta);
      anchorAlt = pt.altitudeM;
    }
  }

  return {
    gainM: Number(gain.toFixed(1)),
    lossM: Number(loss.toFixed(1)),
    minAltitudeM: Number(minAlt.toFixed(1)),
    maxAltitudeM: Number(maxAlt.toFixed(1)),
    coverageRatio: withAlt.length / accepted.length,
  };
}

/**
 * Computes per-kilometer (or custom splitLengthMeters) splits across accepted GPS points.
 */
export function computeSplits(
  points: GpsPoint[],
  sportType: SportType,
  splitLengthMeters = 1000
): ActivitySplit[] {
  const accepted = points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
  if (accepted.length < 2) return [];

  const movingThreshold = MOVING_SPEED_THRESHOLD_MPS[sportType];
  const splits: ActivitySplit[] = [];

  let splitNumber = 1;
  let splitDist = 0;
  let splitElapsed = 0;
  let splitMoving = 0;
  let splitElevDelta = 0;
  let hrSum = 0;
  let hrCount = 0;
  let startSeq = accepted[0].seq;

  const pushSplit = (endSeq: number) => {
    if (splitDist < 10) return;
    const avgSpeed = splitMoving > 0 ? splitDist / splitMoving : splitElapsed > 0 ? splitDist / splitElapsed : 0;
    const avgPace = avgSpeed > 0.1 ? 1000 / avgSpeed : null;
    splits.push({
      splitNumber,
      distanceMeters: Number(splitDist.toFixed(1)),
      elapsedTimeSec: Number(splitElapsed.toFixed(1)),
      movingTimeSec: Number(splitMoving.toFixed(1)),
      avgPaceSecPerKm: avgPace ? Number(avgPace.toFixed(1)) : null,
      avgSpeedMps: avgSpeed ? Number(avgSpeed.toFixed(2)) : null,
      elevationDeltaM: Number(splitElevDelta.toFixed(1)),
      avgHeartRate: hrCount > 0 ? Math.round(hrSum / hrCount) : null,
      startSeq,
      endSeq,
    });
    splitNumber += 1;
    splitDist = 0;
    splitElapsed = 0;
    splitMoving = 0;
    splitElevDelta = 0;
    hrSum = 0;
    hrCount = 0;
    startSeq = endSeq;
  };

  for (let i = 1; i < accepted.length; i++) {
    const prev = accepted[i - 1];
    const curr = accepted[i];
    if (curr.segmentIndex !== prev.segmentIndex) {
      continue;
    }

    const dtSec = Math.max(0, (curr.timestampMs - prev.timestampMs) / 1000);
    if (dtSec > GPS_GAP_THRESHOLD_SEC) {
      continue;
    }
    const segDist = haversineDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng);
    const segSpeed = dtSec > 0 ? segDist / dtSec : 0;
    const segMoving = segSpeed >= movingThreshold && dtSec <= 60 ? dtSec : 0;
    const segElev =
      prev.altitudeM !== null && curr.altitudeM !== null
        ? curr.altitudeM - prev.altitudeM
        : 0;

    if (curr.heartRate !== null && Number.isFinite(curr.heartRate) && curr.heartRate >= 30 && curr.heartRate <= 240) {
      hrSum += curr.heartRate;
      hrCount += 1;
    }

    if (splitDist + segDist >= splitLengthMeters && segDist > 0) {
      let remainingDist = segDist;
      let remainingDt = dtSec;
      let remainingMoving = segMoving;
      let remainingElev = segElev;

      while (splitDist + remainingDist >= splitLengthMeters && remainingDist > 0) {
        const needed = splitLengthMeters - splitDist;
        const ratio = needed / remainingDist;
        splitDist += needed;
        splitElapsed += remainingDt * ratio;
        splitMoving += remainingMoving * ratio;
        splitElevDelta += remainingElev * ratio;
        pushSplit(curr.seq);

        remainingDist -= needed;
        remainingDt *= 1 - ratio;
        remainingMoving *= 1 - ratio;
        remainingElev *= 1 - ratio;
      }

      if (remainingDist > 0) {
        splitDist = remainingDist;
        splitElapsed = remainingDt;
        splitMoving = remainingMoving;
        splitElevDelta = remainingElev;
        startSeq = curr.seq;
      }
    } else {
      splitDist += segDist;
      splitElapsed += dtSec;
      splitMoving += segMoving;
      splitElevDelta += segElev;
    }
  }

  if (splitDist >= 25) {
    pushSplit(accepted[accepted.length - 1].seq);
  }

  return splits;
}

export interface ComputedActivityMetrics {
  distanceMeters: number;
  elapsedTimeSec: number;
  movingTimeSec: number;
  pausedTimeSec: number;
  elevationGainM: number;
  elevationLossM: number;
  minAltitudeM: number | null;
  maxAltitudeM: number | null;
  avgSpeedMps: number;
  maxSpeedMps: number;
  avgPaceSecPerKm: number | null;
  bestPaceSecPerKm: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  estimatedCalories: number | null;
  summaryPolyline: string | null;
  pointCount: number;
  filteredPointCount: number;
  gpsQualityScore: number | null;
  missingDataNotes: MissingDataNote[];
  splits: ActivitySplit[];
}

/**
 * Full deterministic activity computation pipeline from raw+filtered GPS points.
 * Distinguishes measured values (HR, altitude), calculated values (distance, pace, splits),
 * and estimated values (calories).
 */
export function computeActivityMetrics(
  points: GpsPoint[],
  sportType: SportType,
  options: {
    userWeightKg?: number | null;
    pausedTimeSec?: number;
    wasInterrupted?: boolean;
    splitLengthMeters?: number;
  } = {}
): ComputedActivityMetrics {
  const sorted = [...points].sort((a, b) => a.seq - b.seq);
  const accepted = sorted.filter((p) => !p.isFilteredOut);
  const filteredCount = sorted.length - accepted.length;
  const movingThreshold = MOVING_SPEED_THRESHOLD_MPS[sportType];
  const notes: MissingDataNote[] = [];

  if (accepted.length === 0) {
    return {
      distanceMeters: 0,
      elapsedTimeSec: 0,
      movingTimeSec: 0,
      pausedTimeSec: Math.round(options.pausedTimeSec ?? 0),
      elevationGainM: 0,
      elevationLossM: 0,
      minAltitudeM: null,
      maxAltitudeM: null,
      avgSpeedMps: 0,
      maxSpeedMps: 0,
      avgPaceSecPerKm: null,
      bestPaceSecPerKm: null,
      avgHeartRate: null,
      maxHeartRate: null,
      estimatedCalories: null,
      summaryPolyline: null,
      pointCount: sorted.length,
      filteredPointCount: filteredCount,
      gpsQualityScore: 0,
      missingDataNotes: [
        {
          code: "short_activity",
          severity: "warning",
          message: "No valid GPS points were accepted for this activity.",
        },
      ],
      splits: [],
    };
  }

  let totalDist = 0;
  let movingSec = 0;
  let maxSpeed = 0;
  let bestPace: number | null = null;
  let gpsGapCount = 0;

  // Rolling window for smoothed best pace (~150m minimum)
  const windowPts: Array<{ t: number; d: number }> = [{ t: accepted[0].timestampMs, d: 0 }];

  for (let i = 1; i < accepted.length; i++) {
    const prev = accepted[i - 1];
    const curr = accepted[i];

    if (curr.segmentIndex !== prev.segmentIndex) {
      windowPts.length = 0;
      windowPts.push({ t: curr.timestampMs, d: totalDist });
      continue;
    }

    const dtSec = Math.max(0, (curr.timestampMs - prev.timestampMs) / 1000);
    if (dtSec > GPS_GAP_THRESHOLD_SEC) {
      // Treat long GPS gaps as a segment break — never bridge straight-line distance
      gpsGapCount += 1;
      windowPts.length = 0;
      windowPts.push({ t: curr.timestampMs, d: totalDist });
      continue;
    }

    const segDist = haversineDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng);
    totalDist += segDist;

    const speed = dtSec > 0 ? segDist / dtSec : 0;
    if (speed >= movingThreshold && dtSec <= 60) {
      movingSec += dtSec;
    }

    if (speed <= MAX_REALISTIC_SPEED_MPS[sportType] && dtSec >= 1) {
      if (curr.speedMps !== null && curr.speedMps <= MAX_REALISTIC_SPEED_MPS[sportType]) {
        maxSpeed = Math.max(maxSpeed, curr.speedMps);
      } else {
        maxSpeed = Math.max(maxSpeed, speed);
      }
    }

    windowPts.push({ t: curr.timestampMs, d: totalDist });
    while (windowPts.length > 2 && totalDist - windowPts[0].d >= 200) {
      const oldest = windowPts[0];
      const wDist = totalDist - oldest.d;
      const wTime = (curr.timestampMs - oldest.t) / 1000;
      if (wTime > 5 && wDist >= 150) {
        const wSpeed = wDist / wTime;
        if (wSpeed > 0.3 && wSpeed <= MAX_REALISTIC_SPEED_MPS[sportType]) {
          const pace = 1000 / wSpeed;
          if (bestPace === null || pace < bestPace) {
            bestPace = pace;
          }
        }
      }
      windowPts.shift();
    }
  }

  const firstTs = accepted[0].timestampMs;
  const lastTs = accepted[accepted.length - 1].timestampMs;
  const rawElapsedSec = Math.max(0, (lastTs - firstTs) / 1000);
  const pausedSec = Math.max(0, Math.round(options.pausedTimeSec ?? 0));
  const elapsedSec = Math.round(Math.max(rawElapsedSec, movingSec + pausedSec));
  const roundedMovingSec = Math.round(movingSec > 0 ? movingSec : Math.max(0, rawElapsedSec - pausedSec));

  const avgSpeed = roundedMovingSec > 0 ? totalDist / roundedMovingSec : 0;
  const avgPace = avgSpeed > 0.15 ? 1000 / avgSpeed : null;

  const elevation = computeElevationMetrics(accepted);

  // Heart rate aggregation (only from measured device values)
  const hrValues = accepted
    .map((p) => p.heartRate)
    .filter((v): v is number => v !== null && Number.isFinite(v) && v >= 30 && v <= 240);
  const avgHr =
    hrValues.length > 0
      ? Math.round(hrValues.reduce((s, v) => s + v, 0) / hrValues.length)
      : null;
  const maxHr = hrValues.length > 0 ? Math.max(...hrValues) : null;

  // Calories are strictly ESTIMATED using MET formula
  const weightKg = options.userWeightKg ?? 70;
  const estimatedCalories =
    roundedMovingSec >= 60
      ? Math.round(SPORT_MET[sportType] * weightKg * (roundedMovingSec / 3600))
      : null;

  // GPS quality score (0-100)
  const accuracies = accepted
    .map((p) => p.accuracyM)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgAccuracy =
    accuracies.length > 0
      ? accuracies.reduce((s, v) => s + v, 0) / accuracies.length
      : null;
  const filterRatio = sorted.length > 0 ? filteredCount / sorted.length : 0;

  let quality = 100;
  if (avgAccuracy !== null) {
    if (avgAccuracy > 25) quality -= 30;
    else if (avgAccuracy > 15) quality -= 15;
    else if (avgAccuracy > 10) quality -= 5;
  }
  if (filterRatio > 0.35) quality -= 25;
  else if (filterRatio > 0.15) quality -= 10;
  if (gpsGapCount > 0) quality -= Math.min(25, gpsGapCount * 8);
  quality = Math.max(0, Math.min(100, Math.round(quality)));

  // Missing-data transparency notes
  if (elevation.coverageRatio === 0) {
    notes.push({
      code: "no_altitude",
      severity: "info",
      message: "Device did not report altitude readings for this activity.",
    });
  } else if (elevation.coverageRatio < 0.7) {
    notes.push({
      code: "partial_altitude",
      severity: "info",
      message: `Altitude reported on ${Math.round(elevation.coverageRatio * 100)}% of GPS points.`,
    });
  }

  if (hrValues.length === 0) {
    notes.push({
      code: "no_heart_rate",
      severity: "info",
      message: "No heart rate sensor data was recorded.",
    });
  }

  if (gpsGapCount > 0) {
    notes.push({
      code: "gps_gaps",
      severity: "warning",
      message: `${gpsGapCount} GPS gap${gpsGapCount === 1 ? "" : "s"} (>${GPS_GAP_THRESHOLD_SEC}s between points) detected and NOT bridged with straight-line distance.`,
    });
  }

  if (filterRatio > 0.25 && sorted.length >= 10) {
    notes.push({
      code: "high_filter_ratio",
      severity: "warning",
      message: `${Math.round(filterRatio * 100)}% of raw points were filtered out due to jitter or low accuracy.`,
    });
  }

  if (avgAccuracy !== null && avgAccuracy > 20) {
    notes.push({
      code: "poor_accuracy",
      severity: "warning",
      message: `Average horizontal GPS accuracy was ±${Math.round(avgAccuracy)}m.`,
    });
  }

  if (options.wasInterrupted) {
    notes.push({
      code: "interrupted_session",
      severity: "warning",
      message: "Session experienced an interruption and was recovered from local storage.",
    });
  }

  if (estimatedCalories !== null) {
    notes.push({
      code: "estimated_calories",
      severity: "info",
      message: `Calories are estimated using MET (${SPORT_MET[sportType]}) and ${options.userWeightKg ? `${options.userWeightKg} kg profile weight` : "70 kg default weight"}.`,
    });
  }

  // Downsample for summary polyline (max ~150 points for fast feed thumbnails)
  const step = Math.max(1, Math.floor(accepted.length / 150));
  const polyCoords: Array<[number, number]> = [];
  for (let i = 0; i < accepted.length; i += step) {
    polyCoords.push([accepted[i].lat, accepted[i].lng]);
  }
  const last = accepted[accepted.length - 1];
  if (
    polyCoords.length === 0 ||
    polyCoords[polyCoords.length - 1][0] !== last.lat ||
    polyCoords[polyCoords.length - 1][1] !== last.lng
  ) {
    polyCoords.push([last.lat, last.lng]);
  }

  return {
    distanceMeters: Number(totalDist.toFixed(1)),
    elapsedTimeSec: elapsedSec,
    movingTimeSec: roundedMovingSec,
    pausedTimeSec: pausedSec,
    elevationGainM: elevation.gainM,
    elevationLossM: elevation.lossM,
    minAltitudeM: elevation.minAltitudeM,
    maxAltitudeM: elevation.maxAltitudeM,
    avgSpeedMps: Number(avgSpeed.toFixed(2)),
    maxSpeedMps: Number(maxSpeed.toFixed(2)),
    avgPaceSecPerKm: avgPace ? Number(avgPace.toFixed(1)) : null,
    bestPaceSecPerKm: bestPace ? Number(bestPace.toFixed(1)) : null,
    avgHeartRate: avgHr,
    maxHeartRate: maxHr,
    estimatedCalories,
    summaryPolyline: polyCoords.length >= 2 ? encodePolyline(polyCoords) : null,
    pointCount: sorted.length,
    filteredPointCount: filteredCount,
    gpsQualityScore: quality,
    missingDataNotes: notes,
    splits: computeSplits(accepted, sportType, options.splitLengthMeters ?? 1000),
  };
}

/**
 * Encodes an array of [lat, lng] coordinates into a Google Encoded Polyline string.
 */
export function encodePolyline(coords: Array<[number, number]>): string {
  let result = "";
  let prevLat = 0;
  let prevLng = 0;

  const encodeValue = (value: number): string => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    let out = "";
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
    return out;
  };

  for (const [lat, lng] of coords) {
    const latE5 = Math.round(lat * 1e5);
    const lngE5 = Math.round(lng * 1e5);
    result += encodeValue(latE5 - prevLat);
    result += encodeValue(lngE5 - prevLng);
    prevLat = latE5;
    prevLng = lngE5;
  }

  return result;
}

/**
 * Decodes a Google Encoded Polyline string into [lat, lng] pairs.
 */
export function decodePolyline(encoded: string): Array<[number, number]> {
  const coords: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let b = 0;
    let shift = 0;
    let result = 0;
    let incomplete = false;
    do {
      if (index >= encoded.length) {
        incomplete = true;
        break;
      }
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    if (incomplete) break;
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      if (index >= encoded.length) {
        incomplete = true;
        break;
      }
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    if (incomplete) break;
    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    coords.push([lat / 1e5, lng / 1e5]);
  }

  return coords;
}

/**
 * Applies GPS privacy zone trimming around the start and end of a route for non-owner views.
 * Never mutates the owner's stored points.
 */
export function trimRouteForPrivacy(
  coords: Array<[number, number]>,
  radiusMeters: number
): { coords: Array<[number, number]>; trimmed: boolean } {
  if (radiusMeters <= 0 || coords.length < 4) {
    return { coords, trimmed: false };
  }

  const start = coords[0];
  const end = coords[coords.length - 1];

  let startIdx = 0;
  while (
    startIdx < coords.length &&
    haversineDistanceMeters(start[0], start[1], coords[startIdx][0], coords[startIdx][1]) <
      radiusMeters
  ) {
    startIdx += 1;
  }

  let endIdx = coords.length - 1;
  while (
    endIdx >= 0 &&
    haversineDistanceMeters(end[0], end[1], coords[endIdx][0], coords[endIdx][1]) <
      radiusMeters
  ) {
    endIdx -= 1;
  }

  if (endIdx - startIdx < 1) {
    return { coords: [], trimmed: true };
  }

  return {
    coords: coords.slice(startIdx, endIdx + 1),
    trimmed: startIdx > 0 || endIdx < coords.length - 1,
  };
}
