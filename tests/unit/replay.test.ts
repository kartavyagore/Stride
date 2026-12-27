import { describe, expect, it } from "vitest";
import {
  buildSmoothReplayTrack,
  damp,
  dampAngleDeg,
  lerpAngleDeg,
  sampleReplayAtDistance,
} from "@/features/gps/replay";
import type { GpsPoint } from "@/types/domain";

function makePoint(seq: number, lat: number, lng: number, tsMs: number, seg = 0): GpsPoint {
  return {
    clientPointId: `pt-${seq}`,
    sessionId: "sess-replay",
    seq,
    segmentIndex: seg,
    recordedAt: new Date(tsMs).toISOString(),
    timestampMs: tsMs,
    lat,
    lng,
    altitudeM: 550 + seq,
    accuracyM: 5,
    altitudeAccuracyM: null,
    speedMps: 1.5,
    headingDeg: null,
    heartRate: 110 + seq,
    cadence: null,
    isFilteredOut: false,
    filterReason: null,
  };
}

describe("Smooth Replay Engine", () => {
  it("interpolates fractions smoothly along a route while preserving start/end points", () => {
    const start: [number, number] = [18.5074, 73.8077];
    const corner: [number, number] = [18.5094, 73.8077];
    const end: [number, number] = [18.5094, 73.8107];
    const pts = [
      makePoint(0, start[0], start[1], 0),
      makePoint(1, corner[0], corner[1], 10_000),
      makePoint(2, end[0], end[1], 20_000),
    ];

    const track = buildSmoothReplayTrack(pts, [], { smoothingIterations: 2 });
    expect(track.vertices.length).toBeGreaterThan(3); // Chaikin smoothed corners
    expect(track.totalDistanceM).toBeGreaterThan(400);

    // Exact start and end preserved
    const s0 = sampleReplayAtDistance(track, 0)!;
    expect(s0.lat).toBeCloseTo(start[0], 5);
    expect(s0.lng).toBeCloseTo(start[1], 5);

    const sEnd = sampleReplayAtDistance(track, track.totalDistanceM)!;
    expect(sEnd.lat).toBeCloseTo(end[0], 5);
    expect(sEnd.lng).toBeCloseTo(end[1], 5);

    // Mid-distance sample produces smooth monotonic progress and ends trail cleanly at tip
    const mid = sampleReplayAtDistance(track, track.totalDistanceM * 0.5)!;
    expect(mid.progress).toBeCloseTo(0.5, 4);
    const tip = mid.trailCoords[mid.trailCoords.length - 1];
    expect(tip[0]).toBeCloseTo(mid.lng, 7);
    expect(tip[1]).toBeCloseTo(mid.lat, 7);
  });

  it("does NOT bridge distance across segment breaks or >25s GPS gaps", () => {
    const pts = [
      makePoint(0, 18.5074, 73.8077, 0, 0),
      makePoint(1, 18.5084, 73.8077, 10_000, 0), // ~111m
      makePoint(2, 18.5184, 73.8077, 100_000, 1), // big gap + new segment (MUST NOT add ~1.1km!)
      makePoint(3, 18.5194, 73.8077, 110_000, 1), // ~111m
    ];

    const track = buildSmoothReplayTrack(pts, [], { smoothingIterations: 1 });
    expect(track.totalDistanceM).toBeGreaterThan(200);
    expect(track.totalDistanceM).toBeLessThan(260);
  });

  it("damps scalars and wraps angles across north (359° -> 1°) without spinning", () => {
    expect(lerpAngleDeg(359, 1, 0.5)).toBeCloseTo(0, 5);
    const dampedAngle = dampAngleDeg(350, 10, 5, 0.1);
    expect(dampedAngle > 350 || dampedAngle < 10).toBe(true);

    const v = damp(0, 100, 4, 0.25);
    expect(v).toBeGreaterThan(50);
    expect(v).toBeLessThan(100);
  });
});
