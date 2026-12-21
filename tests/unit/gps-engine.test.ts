import { describe, expect, it } from "vitest";
import {
  computeActivityMetrics,
  computeElevationMetrics,
  computeSplits,
  decodePolyline,
  encodePolyline,
  evaluateGpsPoint,
  haversineDistanceMeters,
  trimRouteForPrivacy,
} from "@/features/gps/engine";
import type { GpsPoint } from "@/types/domain";

function makePoint(overrides: Partial<GpsPoint> & { seq: number; lat: number; lng: number; timestampMs: number }): GpsPoint {
  return {
    clientPointId: `pt-${overrides.seq}`,
    sessionId: "sess-test",
    segmentIndex: 0,
    recordedAt: new Date(overrides.timestampMs).toISOString(),
    altitudeM: null,
    accuracyM: 6,
    altitudeAccuracyM: null,
    speedMps: null,
    headingDeg: null,
    heartRate: null,
    cadence: null,
    isFilteredOut: false,
    filterReason: null,
    ...overrides,
  };
}

describe("GPS Engine", () => {
  it("computes accurate Haversine distance (~111.19m per 0.001 deg latitude)", () => {
    const dist = haversineDistanceMeters(37.7749, -122.4194, 37.7759, -122.4194);
    expect(dist).toBeGreaterThan(110);
    expect(dist).toBeLessThan(113);
  });

  it("rejects null-island (0,0), invalid coordinates, and poor accuracy fixes", () => {
    expect(
      evaluateGpsPoint(
        { lat: 0, lng: 0, timestampMs: 1000, accuracyM: 5, segmentIndex: 0 },
        null,
        "running"
      ).accepted
    ).toBe(false);

    expect(
      evaluateGpsPoint(
        { lat: 95, lng: 0, timestampMs: 1000, accuracyM: 5, segmentIndex: 0 },
        null,
        "running"
      ).accepted
    ).toBe(false);

    const poor = evaluateGpsPoint(
      { lat: 37.775, lng: -122.419, timestampMs: 1000, accuracyM: 120, segmentIndex: 0 },
      null,
      "running"
    );
    expect(poor.accepted).toBe(false);
    expect(poor.reason).toContain("poor_accuracy");
  });

  it("rejects unrealistic teleport spikes for running while accepting realistic speed", () => {
    const prev = { lat: 37.7749, lng: -122.4194, timestampMs: 1000, accuracyM: 5, segmentIndex: 0 };
    const teleport = evaluateGpsPoint(
      { lat: 37.7849, lng: -122.4194, timestampMs: 3000, accuracyM: 5, segmentIndex: 0 },
      prev,
      "running"
    );
    expect(teleport.accepted).toBe(false);
    expect(teleport.reason).toContain("speed_spike");

    const normal = evaluateGpsPoint(
      { lat: 37.77505, lng: -122.4194, timestampMs: 6000, accuracyM: 5, segmentIndex: 0 },
      prev,
      "running"
    );
    expect(normal.accepted).toBe(true);
    expect(normal.distanceFromPrevMeters).toBeGreaterThan(15);
  });

  it("does not bridge distance across pause/resume segments", () => {
    const decision = evaluateGpsPoint(
      { lat: 37.8, lng: -122.4, timestampMs: 60_000, accuracyM: 5, segmentIndex: 1 },
      { lat: 37.7749, lng: -122.4194, timestampMs: 10_000, accuracyM: 5, segmentIndex: 0 },
      "running"
    );
    expect(decision.accepted).toBe(true);
    expect(decision.distanceFromPrevMeters).toBe(0);
  });

  it("computes hysteresis elevation gain and returns null when altitude missing", () => {
    const noAlt = [
      makePoint({ seq: 0, lat: 37.77, lng: -122.41, timestampMs: 0 }),
      makePoint({ seq: 1, lat: 37.771, lng: -122.41, timestampMs: 30_000 }),
    ];
    expect(computeElevationMetrics(noAlt).minAltitudeM).toBeNull();
    expect(computeElevationMetrics(noAlt).gainM).toBe(0);

    const withAlt = [
      makePoint({ seq: 0, lat: 37.77, lng: -122.41, timestampMs: 0, altitudeM: 10 }),
      makePoint({ seq: 1, lat: 37.7705, lng: -122.41, timestampMs: 10_000, altitudeM: 11.2 }), // noise < 3m
      makePoint({ seq: 2, lat: 37.771, lng: -122.41, timestampMs: 20_000, altitudeM: 18 }), // +8m climb
      makePoint({ seq: 3, lat: 37.7715, lng: -122.41, timestampMs: 30_000, altitudeM: 13 }), // -5m drop
    ];
    const elev = computeElevationMetrics(withAlt, 3.0);
    expect(elev.gainM).toBe(8);
    expect(elev.lossM).toBe(5);
    expect(elev.minAltitudeM).toBe(10);
    expect(elev.maxAltitudeM).toBe(18);
  });

  it("computes realistic splits and full activity summary with missing-data transparency", () => {
    const startMs = Date.parse("2026-01-10T07:00:00Z");
    const points: GpsPoint[] = [];
    // Simulate ~2.2 km run north at 3.33 m/s (5:00/km pace)
    for (let i = 0; i <= 66; i++) {
      const distMeters = i * 33.3;
      const lat = 37.7749 + distMeters / 111_195;
      points.push(
        makePoint({
          seq: i,
          lat,
          lng: -122.4194,
          timestampMs: startMs + i * 10_000,
          accuracyM: 6,
          altitudeM: null,
        })
      );
    }

    const metrics = computeActivityMetrics(points, "running", { userWeightKg: 70 });
    expect(metrics.distanceMeters).toBeGreaterThan(2150);
    expect(metrics.distanceMeters).toBeLessThan(2250);
    expect(metrics.avgPaceSecPerKm).toBeGreaterThan(285);
    expect(metrics.avgPaceSecPerKm).toBeLessThan(315);
    expect(metrics.splits.length).toBe(3); // 1km, 1km, ~0.2km
    expect(metrics.missingDataNotes.some((n) => n.code === "no_altitude")).toBe(true);
    expect(metrics.missingDataNotes.some((n) => n.code === "no_heart_rate")).toBe(true);
    expect(metrics.missingDataNotes.some((n) => n.code === "estimated_calories")).toBe(true);
    expect(metrics.gpsQualityScore).toBeGreaterThan(85);
  });

  it("round-trips Google encoded polylines accurately", () => {
    const orig: Array<[number, number]> = [
      [37.77493, -122.41942],
      [37.77912, -122.41488],
      [37.78344, -122.40901],
    ];
    const encoded = encodePolyline(orig);
    const decoded = decodePolyline(encoded);
    expect(decoded.length).toBe(orig.length);
    for (let i = 0; i < orig.length; i++) {
      expect(decoded[i][0]).toBeCloseTo(orig[i][0], 4);
      expect(decoded[i][1]).toBeCloseTo(orig[i][1], 4);
    }
  });

  it("trims start/end coordinates inside privacy zone radius", () => {
    const coords: Array<[number, number]> = [];
    for (let i = 0; i <= 20; i++) {
      // ~100m steps north -> 2km route
      coords.push([37.7749 + i * 0.0009, -122.4194]);
    }
    const result = trimRouteForPrivacy(coords, 250);
    expect(result.trimmed).toBe(true);
    expect(result.coords.length).toBeLessThan(coords.length);
    expect(result.coords.length).toBeGreaterThan(8);
  });

  it("handles empty split generation cleanly", () => {
    expect(computeSplits([], "running")).toEqual([]);
  });
});
