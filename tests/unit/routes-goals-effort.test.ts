import { describe, expect, it } from "vitest";
import {
  buildTrainingHeatmap,
  computeFitnessScoreSeries,
  computePacingConsistency,
  computeRelativeEffort,
} from "@/features/analytics/effort-score";
import {
  buildStraightLineRoute,
  computeRouteGuidance,
  generateRouteWaypoints,
} from "@/features/routes/routing";
import type { ActivitySummary } from "@/types/domain";

function mockAct(overrides: Partial<ActivitySummary>): ActivitySummary {
  return {
    id: "a1",
    userId: "u1",
    clientSessionId: "s1",
    title: "Evening Walk",
    description: null,
    sportType: "walking",
    status: "completed",
    visibility: "followers",
    source: "web_gps",
    startedAt: "2026-12-20T12:00:00Z",
    endedAt: "2026-12-20T12:40:00Z",
    elapsedTimeSec: 2400,
    movingTimeSec: 2400,
    pausedTimeSec: 0,
    distanceMeters: 2800,
    elevationGainM: 26,
    elevationLossM: 26,
    minAltitudeM: 550,
    maxAltitudeM: 576,
    avgSpeedMps: 1.17,
    maxSpeedMps: 1.5,
    avgPaceSecPerKm: 857,
    bestPaceSecPerKm: 780,
    avgHeartRate: null,
    maxHeartRate: null,
    estimatedCalories: 160,
    summaryPolyline: null,
    pointCount: 400,
    filteredPointCount: 10,
    gpsQualityScore: 95,
    missingDataNotes: [],
    createdAt: "2026-12-20T12:40:00Z",
    updatedAt: "2026-12-20T12:40:00Z",
    ...overrides,
  };
}

describe("Routes, Guidance, Effort & Fitness Score", () => {
  it("generates loop and out-and-back waypoints anchored at start", () => {
    const loop = generateRouteWaypoints({
      startLat: 18.5204,
      startLng: 73.8567,
      targetDistanceKm: 5,
      shape: "loop",
      bearingDeg: 45,
    });
    expect(loop.length).toBe(5);
    expect(loop[0].lat).toBe(loop[loop.length - 1].lat);

    const oab = generateRouteWaypoints({
      startLat: 18.5204,
      startLng: 73.8567,
      targetDistanceKm: 4,
      shape: "out_and_back",
      bearingDeg: 0,
    });
    expect(oab.length).toBe(3);
    expect(oab[1].label).toBe("Turnaround");
  });

  it("computes straight-line route distance and polyline offline fallback", () => {
    const res = buildStraightLineRoute(
      [
        { lat: 18.52, lng: 73.85 },
        { lat: 18.53, lng: 73.85 },
      ],
      "walking"
    );
    expect(res.snappedToRoads).toBe(false);
    expect(res.distanceMeters).toBeGreaterThan(1050);
    expect(res.summaryPolyline).not.toBeNull();
  });

  it("detects on-route vs off-route (>45m) and remaining distance accurately", () => {
    const geom: Array<[number, number]> = [
      [73.85, 18.52],
      [73.85, 18.525],
      [73.85, 18.53],
    ];
    const onRoute = computeRouteGuidance(18.525, 73.85, geom);
    expect(onRoute.isOffRoute).toBe(false);
    expect(onRoute.remainingDistanceMeters).toBeGreaterThan(500);

    const offRoute = computeRouteGuidance(18.525, 73.852, geom);
    expect(offRoute.isOffRoute).toBe(true);
    expect(offRoute.distanceOffRouteMeters).toBeGreaterThan(150);
  });

  it("calculates Relative Effort consistently across TRIMP, RPE, and proxy methods", () => {
    const trimp = computeRelativeEffort({
      movingTimeSec: 2700,
      distanceMeters: 7000,
      elevationGainM: 40,
      sportType: "running",
      trimpLoad: 60,
    });
    expect(trimp.method).toBe("TRIMP");
    expect(trimp.score).toBeGreaterThan(45);

    const rpe = computeRelativeEffort({
      movingTimeSec: 2400,
      distanceMeters: 2800,
      elevationGainM: 26,
      sportType: "walking",
      rpe: 5,
    });
    expect(rpe.method).toBe("RPE");
    expect(rpe.score).toBeGreaterThan(20);
  });

  it("builds Fitness Score curve, 12-week heatmap, and pacing consistency", () => {
    const now = new Date("2026-12-21T12:00:00Z");
    const acts = [
      mockAct({ startedAt: "2026-12-20T12:00:00Z" }),
      mockAct({ id: "a2", startedAt: "2026-12-18T12:00:00Z", sportType: "running", distanceMeters: 5000, movingTimeSec: 1800 }),
    ];

    const fitness = computeFitnessScoreSeries(acts, 42, now);
    expect(fitness.series.length).toBe(42);
    expect(fitness.currentScore).toBeGreaterThan(0);

    const heat = buildTrainingHeatmap(acts, 12, now);
    expect(heat.length).toBe(84);
    expect(heat.filter((c) => c.count > 0).length).toBe(2);

    const consistency = computePacingConsistency([
      { splitNumber: 1, distanceMeters: 1000, elapsedTimeSec: 300, movingTimeSec: 300, avgPaceSecPerKm: 300, avgSpeedMps: 3.33, elevationDeltaM: 0, avgHeartRate: null, startSeq: 0, endSeq: 10 },
      { splitNumber: 2, distanceMeters: 1000, elapsedTimeSec: 305, movingTimeSec: 305, avgPaceSecPerKm: 305, avgSpeedMps: 3.28, elevationDeltaM: 0, avgHeartRate: null, startSeq: 10, endSeq: 20 },
    ]);
    expect(consistency).toBeGreaterThan(90);
  });
});
