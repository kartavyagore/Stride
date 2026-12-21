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
    if (typeof posLat !== "number" || typeof posLng !== "number") continue;

    // Some FIT decoders return semicircles; detect and convert to degrees
    const lat = Math.abs(posLat) > 90 ? posLat * SEMICIRCLE_TO_DEG : posLat;
    const lng = Math.abs(posLng) > 180 ? posLng * SEMICIRCLE_TO_DEG : posLng;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const rawTime = rec.timestamp;
    const timestampMs =
      rawTime instanceof Date
        ? rawTime.getTime()
        : typeof rawTime === "string" || typeof rawTime === "number"
          ? Date.parse(String(rawTime))
          : NaN;
    if (!Number.isFinite(timestampMs)) continue;

    const alt =
      typeof rec.enhancedAltitude === "number"
        ? rec.enhancedAltitude
        : typeof rec.altitude === "number"
          ? rec.altitude
          : null;
    const speed =
      typeof rec.enhancedSpeed === "number"
        ? rec.enhancedSpeed
        : typeof rec.speed === "number"
          ? rec.speed
          : null;
    const hr =
      typeof rec.heartRate === "number" && rec.heartRate >= 30 && rec.heartRate <= 240
        ? Math.round(rec.heartRate)
        : null;
    const cadence =
      typeof rec.cadence === "number" && rec.cadence >= 0 && rec.cadence <= 300
        ? Math.round(rec.cadence)
        : null;

    const decision = evaluateGpsPoint(
      { lat, lng, timestampMs, accuracyM: null, segmentIndex: 0 },
      prevAccepted,
      sportType,
      { minDisplacementMeters: 0.5 }
    );

    points.push({
      clientPointId: `${fallbackSessionId}-pt-${seq}`,
      sessionId: fallbackSessionId,
      seq,
      segmentIndex: 0,
      recordedAt: new Date(timestampMs).toISOString(),
      timestampMs,
      lat,
      lng,
      altitudeM: alt !== null && Number.isFinite(alt) ? Number(alt.toFixed(1)) : null,
      accuracyM: null,
      altitudeAccuracyM: null,
      speedMps: speed !== null && Number.isFinite(speed) ? Number(speed.toFixed(2)) : decision.impliedSpeedMps,
      headingDeg: null,
      heartRate: hr,
      cadence,
      isFilteredOut: !decision.accepted,
      filterReason: decision.reason,
    });

    if (decision.accepted) {
      prevAccepted = { lat, lng, timestampMs, accuracyM: null, segmentIndex: 0 };
    }
    seq += 1;
  }

  if (points.length === 0) {
    throw new Error("FIT file decoded successfully, but contained no GPS track records.");
  }

  const label = sportType.charAt(0).toUpperCase() + sportType.slice(1);
  return {
    title: `Imported ${label} (${points[0].recordedAt.slice(0, 10)})`,
    sportType,
    startedAt: points[0].recordedAt,
    source: "fit_import",
    points,
  };
}
