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

function decodeXmlEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#[0-9]+|lt|gt|quot|apos|amp);/gi,
    (full, entity: string) => {
      const lower = entity.toLowerCase();
      if (lower === "lt") return "<";
      if (lower === "gt") return ">";
      if (lower === "quot") return '"';
      if (lower === "apos") return "'";
      if (lower === "amp") return "&";
      if (lower.startsWith("#x")) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : full;
      }
      if (lower.startsWith("#")) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : full;
      }
      return full;
    }
  );
}

function extractTag(block: string, tag: string): string | null {
  const regex = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i");
  const match = block.match(regex);
  return match ? decodeXmlEntities(match[1].trim()) : null;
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
  if (!/<\s*gpx\b/i.test(xml) || !/<\s*trkpt\b/i.test(xml)) {
    throw new Error("Invalid GPX file: missing <gpx> or <trkpt> elements.");
  }

  const trkBlock = extractTag(xml, "trk") ?? "";
  const metadataBlock = extractTag(xml, "metadata") ?? "";
  const name =
    (trkBlock ? extractTag(trkBlock, "name") : null) ||
    (metadataBlock ? extractTag(metadataBlock, "name") : null) ||
    "Imported GPX Activity";
  const typeRaw = (trkBlock ? extractTag(trkBlock, "type") : null) || extractTag(xml, "type");
  const sportType = detectSportType(typeRaw);

  const trksegRegex = /<trkseg(?:\s[^>]*)?>([\s\S]*?)<\/trkseg>/gi;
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

  segments.forEach((segXml, segmentIndex) => {
    const trkptRegex = /<trkpt\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/trkpt>)/gi;
    let match: RegExpExecArray | null;
    while ((match = trkptRegex.exec(segXml)) !== null) {
      const attrs = match[1];
      const body = match[2] ?? "";
      const latMatch = attrs.match(/\blat=["']([^"']+)["']/i);
      const lonMatch = attrs.match(/\blon=["']([^"']+)["']/i);
      if (!latMatch || !lonMatch) continue;

      const lat = Number.parseFloat(latMatch[1]);
      const lng = Number.parseFloat(lonMatch[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const eleStr = extractTag(body, "ele");
      const timeStr = extractTag(body, "time");
      const hrMatch = body.match(/<(?:[a-z0-9_]+:)?hr(?:\s[^>]*)?>\s*([0-9]+(?:\.[0-9]+)?)\s*<\/(?:[a-z0-9_]+:)?hr>/i);
      const cadMatch = body.match(/<(?:[a-z0-9_]+:)?cad(?:\s[^>]*)?>\s*([0-9]+(?:\.[0-9]+)?)\s*<\/(?:[a-z0-9_]+:)?cad>/i);

      // Do not fabricate timestamps when GPX <time> is absent
      const timestampMs = timeStr ? Date.parse(timeStr) : NaN;
      if (!Number.isFinite(timestampMs)) continue;

      const altitudeM = eleStr !== null && Number.isFinite(Number(eleStr)) ? Number(eleStr) : null;
      const hrVal = hrMatch ? Math.round(Number.parseFloat(hrMatch[1])) : NaN;
      const heartRate = Number.isFinite(hrVal) && hrVal >= 30 && hrVal <= 240 ? hrVal : null;
      const cadVal = cadMatch ? Math.round(Number.parseFloat(cadMatch[1])) : NaN;
      const cadence = Number.isFinite(cadVal) && cadVal >= 0 && cadVal <= 300 ? cadVal : null;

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
    throw new Error("GPX file contained no valid timestamped track points.");
  }

  const firstAccepted = points.find((p) => !p.isFilteredOut) ?? points[0];
  return {
    title: name.slice(0, 140),
    sportType,
    startedAt: firstAccepted.recordedAt,
    source: "gpx_import",
    points,
  };
}

/**
 * Parses a Garmin TCX XML string into normalized GPS points.
 */
export function parseTcx(xml: string, fallbackSessionId = "tcx-import"): ParsedRouteImport {
  if (!/TrainingCenterDatabase/i.test(xml) || !/<\s*Trackpoint\b/i.test(xml)) {
    throw new Error("Invalid TCX file: missing TrainingCenterDatabase or Trackpoint elements.");
  }

  const sportMatch = xml.match(/<Activity\s+[^>]*Sport=["']([^"']+)["']/i);
  const sportType = detectSportType(sportMatch?.[1]);
  const idStr = extractTag(xml, "Id");

  const trackRegex = /<Track(?:\s[^>]*)?>([\s\S]*?)<\/Track>/gi;
  const tracks: string[] = [];
  let trackMatch: RegExpExecArray | null;
  while ((trackMatch = trackRegex.exec(xml)) !== null) {
    tracks.push(trackMatch[1]);
  }
  if (tracks.length === 0) {
    tracks.push(xml);
  }

  const tpRegex = /<Trackpoint(?:\s[^>]*)?>([\s\S]*?)<\/Trackpoint>/gi;
  const points: GpsPoint[] = [];
  let seq = 0;
  let segmentIndex = 0;
  let prevAccepted: {
    lat: number;
    lng: number;
    timestampMs: number;
    accuracyM: number | null;
    segmentIndex: number;
  } | null = null;

  for (const trackXml of tracks) {
    const startCount = points.length;
    tpRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = tpRegex.exec(trackXml)) !== null) {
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
      const hrVal = hrStr !== null && Number.isFinite(Number(hrStr)) ? Math.round(Number(hrStr)) : NaN;
      const heartRate = Number.isFinite(hrVal) && hrVal >= 30 && hrVal <= 240 ? hrVal : null;
      const cadVal = cadStr !== null && Number.isFinite(Number(cadStr)) ? Math.round(Number(cadStr)) : NaN;
      const cadence = Number.isFinite(cadVal) && cadVal >= 0 && cadVal <= 300 ? cadVal : null;

      const decision = evaluateGpsPoint(
        { lat, lng, timestampMs: parsedTime, accuracyM: null, segmentIndex },
        prevAccepted,
        sportType,
        { minDisplacementMeters: 0.5 }
      );

      points.push({
        clientPointId: `${fallbackSessionId}-pt-${seq}`,
        sessionId: fallbackSessionId,
        seq,
        segmentIndex,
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
        prevAccepted = { lat, lng, timestampMs: parsedTime, accuracyM: null, segmentIndex };
      }
      seq += 1;
    }
    if (points.length > startCount) {
      segmentIndex += 1;
    }
  }

  if (points.length === 0) {
    throw new Error("TCX file contained no valid GPS track points.");
  }

  const firstAccepted = points.find((p) => !p.isFilteredOut) ?? points[0];
  const label = sportType.charAt(0).toUpperCase() + sportType.slice(1);
  return {
    title: idStr ? `Imported ${label} (${idStr.slice(0, 10)})` : `Imported ${label}`,
    sportType,
    startedAt: firstAccepted.recordedAt,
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
