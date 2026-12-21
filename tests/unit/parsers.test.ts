import { describe, expect, it } from "vitest";
import { exportToGpx, hasValidFitSignature, parseGpx, parseTcx } from "@/features/gps/parsers";

const SAMPLE_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="UnitTest">
  <trk>
    <name>Morning River Loop</name>
    <type>running</type>
    <trkseg>
      <trkpt lat="37.77490" lon="-122.41940"><ele>12.0</ele><time>2026-01-12T06:00:00Z</time><extensions><gpxtpx:hr>142</gpxtpx:hr></extensions></trkpt>
      <trkpt lat="37.77550" lon="-122.41940"><ele>14.5</ele><time>2026-01-12T06:00:20Z</time><extensions><gpxtpx:hr>148</gpxtpx:hr></extensions></trkpt>
      <trkpt lat="37.77610" lon="-122.41940"><ele>16.0</ele><time>2026-01-12T06:00:40Z</time><extensions><gpxtpx:hr>152</gpxtpx:hr></extensions></trkpt>
    </trkseg>
  </trk>
</gpx>`;

const SAMPLE_TCX = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase>
  <Activities>
    <Activity Sport="Walking">
      <Id>2026-01-14T08:00:00Z</Id>
      <Lap>
        <Track>
          <Trackpoint>
            <Time>2026-01-14T08:00:00Z</Time>
            <Position><LatitudeDegrees>37.7749</LatitudeDegrees><LongitudeDegrees>-122.4194</LongitudeDegrees></Position>
            <AltitudeMeters>10</AltitudeMeters>
            <HeartRateBpm><Value>105</Value></HeartRateBpm>
          </Trackpoint>
          <Trackpoint>
            <Time>2026-01-14T08:00:30Z</Time>
            <Position><LatitudeDegrees>37.7752</LatitudeDegrees><LongitudeDegrees>-122.4194</LongitudeDegrees></Position>
            <AltitudeMeters>11</AltitudeMeters>
            <HeartRateBpm><Value>108</Value></HeartRateBpm>
          </Trackpoint>
        </Track>
      </Lap>
    </Activity>
  </Activities>
</TrainingCenterDatabase>`;

describe("Route File Parsers", () => {
  it("parses GPX 1.1 with elevation, timestamps, and heart rate extensions", () => {
    const parsed = parseGpx(SAMPLE_GPX);
    expect(parsed.title).toBe("Morning River Loop");
    expect(parsed.sportType).toBe("running");
    expect(parsed.points.length).toBe(3);
    expect(parsed.points[0].heartRate).toBe(142);
    expect(parsed.points[2].altitudeM).toBe(16);
  });

  it("exports valid GPX 1.1 XML that round-trips cleanly", () => {
    const parsed = parseGpx(SAMPLE_GPX);
    const exported = exportToGpx({
      title: parsed.title,
      sportType: parsed.sportType,
      startedAt: parsed.startedAt,
      points: parsed.points,
    });
    const reParsed = parseGpx(exported);
    expect(reParsed.points.length).toBe(3);
    expect(reParsed.title).toBe("Morning River Loop");
  });

  it("parses TCX XML correctly", () => {
    const parsed = parseTcx(SAMPLE_TCX);
    expect(parsed.sportType).toBe("walking");
    expect(parsed.source).toBe("tcx_import");
    expect(parsed.points.length).toBe(2);
    expect(parsed.points[1].heartRate).toBe(108);
  });

  it("validates binary FIT header signatures accurately", () => {
    const valid = new Uint8Array([14, 0x10, 0, 0, 0, 0, 0, 0, 0x2e, 0x46, 0x49, 0x54, 0, 0]);
    const invalid = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 0, 0]);
    expect(hasValidFitSignature(valid)).toBe(true);
    expect(hasValidFitSignature(invalid)).toBe(false);
  });
});
