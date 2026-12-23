import { Decoder, Stream } from "@garmin/fitsdk";
import type { GpsPoint, SportType } from "@/types/domain";
import { evaluateGpsPoint } from "./engine";
import type { ParsedRouteImport } from "./parsers";

// FIT semicircle to WGS84 degrees conversion constant
const SEMICIRCLE_TO_DEG = 180 / Math.pow(2, 31);

function mapFitSport(raw: unknown): SportType {
  const s = String(raw ?? "").toLowerCase();
  if (s.includes("walk")) return "walking";
  if (s.includes("hik")) return "hiking";
  if (s.includes("cycl") || s.includes("bik") || s.includes("rid")) return "cycling";
  return "running";
}

/**
 * Decodes a binary Garmin/Coros/Wahoo/Amazfit .FIT file into normalized GPS points
 * using @garmin/fitsdk. Never fabricates missing sensors.
 */
export function parseFitBuffer(
  bytes: Uint8Array,
  fallbackSessionId = "fit-import"
): Omit<ParsedRouteImport, "source"> & { source: "fit_import" } {
  const stream = Stream.fromByteArray(Array.from(bytes));
  if (!Decoder.isFIT(stream)) {
    throw new Error("Invalid binary FIT file header.");
  }

  const decoder = new Decoder(stream);
  const { messages, errors } = decoder.read({
    applyScaleAndOffset: true,
    expandSubFields: true,
    convertTypesToStrings: true,
    convertDateTimesToDates: true,
  });

  if (errors.length > 0 && (!messages.recordMesgs || messages.recordMesgs.length === 0)) {
    throw new Error(`FIT decoding failed: ${String(errors[0])}`);
  }

  const sessionMesg = (messages.sessionMesgs?.[0] ?? {}) as Record<string, unknown>;
  const sportType = mapFitSport(sessionMesg.sport ?? sessionMesg.subSport);
  const rawRecords = (messages.recordMesgs ?? []) as Array<Record<string, unknown>>;

  // Collect timer pause/stop timestamps from FIT eventMesgs so pauses bump segmentIndex
  const rawEvents = (messages.eventMesgs ?? []) as Array<Record<string, unknown>>;
  const pauseEventTimes: number[] = [];
  for (const ev of rawEvents) {
    const evName = String(ev.event ?? "").toLowerCase();
    const evType = String(ev.eventType ?? "").toLowerCase();
    if (evName === "timer" && (evType === "stop" || evType === "stopall" || evType === "stop_all")) {
      const t = ev.timestamp;
      const ms =
        t instanceof Date ? t.getTime() : typeof t === "string" || typeof t === "number" ? Date.parse(String(t)) : NaN;
      if (Number.isFinite(ms)) pauseEventTimes.push(ms);
    }
  }
  pauseEventTimes.sort((a, b) => a - b);
  let pauseCursor = 0;
  let segmentIndex = 0;

  const points: GpsPoint[] = [];
  let seq = 0;
  let prevAccepted: {
    lat: number;
    lng: number;
    timestampMs: number;
    accuracyM: number | null;
    segmentIndex: number;
  } | null = null;

  for (const rec of rawRecords) {
    const posLat = rec.positionLat;
    const posLng = rec.positionLong;
    if (
      typeof posLat !== "number" ||
      typeof posLng !== "number" ||
      !Number.isFinite(posLat) ||
      !Number.isFinite(posLng)
    ) {
      continue;
    }

    // @garmin/fitsdk always returns positionLat/positionLong as sint32 semicircles
    const lat = posLat * SEMICIRCLE_TO_DEG;
    const lng = posLng * SEMICIRCLE_TO_DEG;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      continue;
    }

    const rawTime = rec.timestamp;
    const timestampMs =
      rawTime instanceof Date
        ? rawTime.getTime()
        : typeof rawTime === "string" || typeof rawTime === "number"
          ? Date.parse(String(rawTime))
          : NaN;
    if (!Number.isFinite(timestampMs)) continue;

    // Advance segmentIndex whenever a timer stop event occurred between previous and current record
    let crossedPause = false;
    while (pauseCursor < pauseEventTimes.length && pauseEventTimes[pauseCursor] <= timestampMs) {
      if (prevAccepted && pauseEventTimes[pauseCursor] >= prevAccepted.timestampMs) {
        crossedPause = true;
      }
      pauseCursor += 1;
    }
    if (crossedPause) {
      segmentIndex += 1;
    }

    const alt =
      typeof rec.enhancedAltitude === "number" && Number.isFinite(rec.enhancedAltitude)
        ? rec.enhancedAltitude
        : typeof rec.altitude === "number" && Number.isFinite(rec.altitude)
          ? rec.altitude
          : null;
    const speed =
      typeof rec.enhancedSpeed === "number" && Number.isFinite(rec.enhancedSpeed)
        ? rec.enhancedSpeed
        : typeof rec.speed === "number" && Number.isFinite(rec.speed)
          ? rec.speed
          : null;
    const hr =
      typeof rec.heartRate === "number" &&
      Number.isFinite(rec.heartRate) &&
      rec.heartRate >= 30 &&
      rec.heartRate <= 240
        ? Math.round(rec.heartRate)
        : null;
    const cadence =
      typeof rec.cadence === "number" &&
      Number.isFinite(rec.cadence) &&
      rec.cadence >= 0 &&
      rec.cadence <= 300
        ? Math.round(rec.cadence)
        : null;

    const decision = evaluateGpsPoint(
      { lat, lng, timestampMs, accuracyM: null, segmentIndex },
      prevAccepted,
      sportType,
      { minDisplacementMeters: 0.5 }
    );

    points.push({
      clientPointId: `${fallbackSessionId}-pt-${seq}`,
      sessionId: fallbackSessionId,
      seq,
      segmentIndex,
      recordedAt: new Date(timestampMs).toISOString(),
      timestampMs,
      lat,
      lng,
      altitudeM: alt !== null ? Number(alt.toFixed(1)) : null,
      accuracyM: null,
      altitudeAccuracyM: null,
      speedMps: speed !== null && speed >= 0 ? Number(speed.toFixed(2)) : decision.impliedSpeedMps,
      headingDeg: null,
      heartRate: hr,
      cadence,
      isFilteredOut: !decision.accepted,
      filterReason: decision.reason,
    });

    if (decision.accepted) {
      prevAccepted = { lat, lng, timestampMs, accuracyM: null, segmentIndex };
    }
    seq += 1;
  }

  if (points.length === 0) {
    throw new Error("FIT file decoded successfully, but contained no GPS track records.");
  }

  const firstAccepted = points.find((p) => !p.isFilteredOut) ?? points[0];
  const label = sportType.charAt(0).toUpperCase() + sportType.slice(1);
  return {
    title: `Imported ${label} (${firstAccepted.recordedAt.slice(0, 10)})`,
    sportType,
    startedAt: firstAccepted.recordedAt,
    source: "fit_import",
    points,
  };
}
