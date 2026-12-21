import type { GpsPoint, SportType } from "@/types/domain";
import { evaluateGpsPoint } from "./engine";

export interface ParsedRouteImport {
  title: string;
  sportType: SportType;
  startedAt: string;
  source: "gpx_import" | "tcx_import";
  points: GpsPoint[];
}

function detectSportType(raw: string | null | undefined): SportType {
  if (!raw) return "running";
  const lower = raw.toLowerCase();
  if (lower.includes("walk")) return "walking";
  if (lower.includes("hik") || lower.includes("trail")) return "hiking";
  if (lower.includes("cycl") || lower.includes("bike") || lower.includes("ride")) {
    return "cycling";
  }
  return "running";
}

function extractTag(block: string, tag: string): string | null {
  const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i");
  const match = block.match(regex);
  return match ? match[1].trim() : null;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Parses a GPX 1.1 XML string (works cleanly in both Node.js Route Handlers and browsers).
 */
export function parseGpx(xml: string, fallbackSessionId = "gpx-import"): ParsedRouteImport {
  if (!xml.includes("<gpx") || !xml.includes("<trkpt")) {
    throw new Error("Invalid GPX file: missing <gpx> or <trkpt> elements.");
  }

  const name = extractTag(xml, "name") || "Imported GPX Activity";
  const typeRaw = extractTag(xml, "type");
  const sportType = detectSportType(typeRaw);

  const trksegRegex = /<trkseg[^>]*>([\s\S]*?)<\/trkseg>/gi;
  const segments: string[] = [];
  let segMatch: RegExpExecArray | null;
  while ((segMatch = trksegRegex.exec(xml)) !== null) {
    segments.push(segMatch[1]);
  }
  if (segments.length === 0) {
    segments.push(xml);
  }

  const points: GpsPoint[] = [];
  let seq = 0;
  let prevAccepted: {
    lat: number;
    lng: number;
    timestampMs: number;
    accuracyM: number | null;
    segmentIndex: number;
  } | null = null;
  const baseTimeMs = Date.now();

  segments.forEach((segXml, segmentIndex) => {
    const trkptRegex = /<trkpt\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/trkpt>)/gi;
    let match: RegExpExecArray | null;
    while ((match = trkptRegex.exec(segXml)) !== null) {
      const attrs = match[1];
      const body = match[2] ?? "";
      const latMatch = attrs.match(/lat=["']([^"']+)["']/i);
      const lonMatch = attrs.match(/lon=["']([^"']+)["']/i);
      if (!latMatch || !lonMatch) continue;

      const lat = Number.parseFloat(latMatch[1]);
      const lng = Number.parseFloat(lonMatch[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const eleStr = extractTag(body, "ele");
      const timeStr = extractTag(body, "time");
      const hrMatch = body.match(/<(?:gpxtpx:hr|hr)[^>]*>(\d+)<\/(?:gpxtpx:hr|hr)>/i);
      const cadMatch = body.match(/<(?:gpxtpx:cad|cad)[^>]*>(\d+)<\/(?:gpxtpx:cad|cad)>/i);

      const parsedTime = timeStr ? Date.parse(timeStr) : NaN;
      const timestampMs = Number.isFinite(parsedTime) ? parsedTime : baseTimeMs + seq * 1000;
      const altitudeM = eleStr !== null && Number.isFinite(Number(eleStr)) ? Number(eleStr) : null;
      const heartRate = hrMatch ? Number.parseInt(hrMatch[1], 10) : null;
      const cadence = cadMatch ? Number.parseInt(cadMatch[1], 10) : null;

      const decision = evaluateGpsPoint(
        { lat, lng, timestampMs, accuracyM: null, segmentIndex },
        prevAccepted,
        sportType,
        { minDisplacementMeters: 0.5 }
      );

      const point: GpsPoint = {
        clientPointId: `${fallbackSessionId}-pt-${seq}`,
        sessionId: fallbackSessionId,
        seq,
        segmentIndex,
        recordedAt: new Date(timestampMs).toISOString(),
        timestampMs,
        lat,
        lng,
        altitudeM,
        accuracyM: null,
        altitudeAccuracyM: null,
        speedMps: decision.impliedSpeedMps,
        headingDeg: null,
        heartRate,
        cadence,
        isFilteredOut: !decision.accepted,
        filterReason: decision.reason,
      };
      points.push(point);

      if (decision.accepted) {
        prevAccepted = { lat, lng, timestampMs, accuracyM: null, segmentIndex };
      }
      seq += 1;
    }
  });

  if (points.length === 0) {
    throw new Error("GPX file contained no valid track points.");
  }

  return {
    title: name.slice(0, 140),
    sportType,
    startedAt: points[0].recordedAt,
    source: "gpx_import",
    points,
  };
}

/**
 * Parses a Garmin TCX XML string into normalized GPS points.
 */
export function parseTcx(xml: string, fallbackSessionId = "tcx-import"): ParsedRouteImport {
  if (!xml.includes("TrainingCenterDatabase") || !xml.includes("<Trackpoint")) {
    throw new Error("Invalid TCX file: missing TrainingCenterDatabase or Trackpoint elements.");
  }

  const sportMatch = xml.match(/<Activity\s+Sport=["']([^"']+)["']/i);
  const sportType = detectSportType(sportMatch?.[1]);
  const idStr = extractTag(xml, "Id");

  const tpRegex = /<Trackpoint[^>]*>([\s\S]*?)<\/Trackpoint>/gi;
  const points: GpsPoint[] = [];
  let seq = 0;
  let prevAccepted: {
    lat: number;
    lng: number;
    timestampMs: number;
    accuracyM: number | null;
    segmentIndex: number;
  } | null = null;

  let match: RegExpExecArray | null;
  while ((match = tpRegex.exec(xml)) !== null) {
    const body = match[1];
    const latStr = extractTag(body, "LatitudeDegrees");
    const lngStr = extractTag(body, "LongitudeDegrees");
    if (!latStr || !lngStr) continue;

    const lat = Number.parseFloat(latStr);
    const lng = Number.parseFloat(lngStr);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const timeStr = extractTag(body, "Time");
    const altStr = extractTag(body, "AltitudeMeters");
    const hrBlock = extractTag(body, "HeartRateBpm");
    const hrStr = hrBlock ? extractTag(hrBlock, "Value") : null;
    const cadStr = extractTag(body, "Cadence");

    const parsedTime = timeStr ? Date.parse(timeStr) : NaN;
    if (!Number.isFinite(parsedTime)) continue;

    const altitudeM = altStr !== null && Number.isFinite(Number(altStr)) ? Number(altStr) : null;
    const heartRate = hrStr !== null && Number.isFinite(Number(hrStr)) ? Number.parseInt(hrStr, 10) : null;
    const cadence = cadStr !== null && Number.isFinite(Number(cadStr)) ? Number.parseInt(cadStr, 10) : null;

    const decision = evaluateGpsPoint(
      { lat, lng, timestampMs: parsedTime, accuracyM: null, segmentIndex: 0 },
      prevAccepted,
      sportType,
      { minDisplacementMeters: 0.5 }
    );

    points.push({
      clientPointId: `${fallbackSessionId}-pt-${seq}`,
      sessionId: fallbackSessionId,
      seq,
      segmentIndex: 0,
      recordedAt: new Date(parsedTime).toISOString(),
      timestampMs: parsedTime,
      lat,
      lng,
      altitudeM,
      accuracyM: null,
      altitudeAccuracyM: null,
      speedMps: decision.impliedSpeedMps,
      headingDeg: null,
      heartRate,
      cadence,
      isFilteredOut: !decision.accepted,
      filterReason: decision.reason,
    });

    if (decision.accepted) {
      prevAccepted = { lat, lng, timestampMs: parsedTime, accuracyM: null, segmentIndex: 0 };
    }
    seq += 1;
  }

  if (points.length === 0) {
    throw new Error("TCX file contained no valid GPS track points.");
  }

  const label = sportType.charAt(0).toUpperCase() + sportType.slice(1);
  return {
    title: idStr ? `Imported ${label} (${idStr.slice(0, 10)})` : `Imported ${label}`,
    sportType,
    startedAt: points[0].recordedAt,
    source: "tcx_import",
    points,
  };
}

/**
 * Generates a valid GPX 1.1 XML string from an activity and its GPS points.
 */
export function exportToGpx(activity: {
  title: string;
  sportType: SportType;
  startedAt: string;
  points: GpsPoint[];
}): string {
  const accepted = activity.points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
  const segments = new Map<number, GpsPoint[]>();
  for (const pt of accepted) {
    const list = segments.get(pt.segmentIndex) ?? [];
    list.push(pt);
    segments.set(pt.segmentIndex, list);
  }

  const trksegXml = Array.from(segments.values())
    .map((pts) => {
      const trkpts = pts
        .map((p) => {
          const ele = p.altitudeM !== null ? `<ele>${p.altitudeM.toFixed(1)}</ele>` : "";
          const time = `<time>${p.recordedAt}</time>`;
          const hr =
            p.heartRate !== null
              ? `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${p.heartRate}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>`
              : "";
          return `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lng.toFixed(7)}">${ele}${time}${hr}</trkpt>`;
        })
        .join("\n");
      return `    <trkseg>\n${trkpts}\n    </trkseg>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="STRIDE AI" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <metadata>
    <name>${escapeXml(activity.title)}</name>
    <time>${activity.startedAt}</time>
  </metadata>
  <trk>
    <name>${escapeXml(activity.title)}</name>
    <type>${activity.sportType}</type>
${trksegXml}
  </trk>
</gpx>`;
}

/**
 * Checks whether an uploaded binary buffer begins with a valid Garmin FIT header signature (.FIT).
 */
export function hasValidFitSignature(buffer: Uint8Array): boolean {
  if (buffer.byteLength < 14) return false;
  // Bytes 8..11 of FIT header are ASCII ".FIT"
  return (
    buffer[8] === 0x2e &&
    buffer[9] === 0x46 &&
    buffer[10] === 0x49 &&
    buffer[11] === 0x54
  );
}
