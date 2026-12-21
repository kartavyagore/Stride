import { describe, expect, it } from "vitest";
import { encodePolyline } from "@/features/gps/engine";
import {
  computeGhostPacerState,
  detectPersonalSegments,
  routeSimilarityMeters,
} from "@/features/routes/segments";
import type { ActivitySummary } from "@/types/domain";

function makeRouteActivity(
  id: string,
  title: string,
  startedAt: string,
  coords: Array<[number, number]>,
  distanceMeters: number,
  movingTimeSec: number
): ActivitySummary {
  return {
    id,
    userId: "u1",
    clientSessionId: `s-${id}`,
    title,
    description: null,
    sportType: "walking",
    status: "completed",
    visibility: "followers",
    source: "web_gps",
    startedAt,
    endedAt: startedAt,
    elapsedTimeSec: movingTimeSec,
    movingTimeSec,
    pausedTimeSec: 0,
    distanceMeters,
    elevationGainM: 20,
    elevationLossM: 20,
    minAltitudeM: 550,
    maxAltitudeM: 570,
    avgSpeedMps: distanceMeters / movingTimeSec,
    maxSpeedMps: 1.5,
    avgPaceSecPerKm: movingTimeSec / (distanceMeters / 1000),
    bestPaceSecPerKm: null,
    avgHeartRate: null,
    maxHeartRate: null,
    estimatedCalories: 150,
    summaryPolyline: encodePolyline(coords),
    pointCount: 200,
    filteredPointCount: 5,
    gpsQualityScore: 95,
    missingDataNotes: [],
    createdAt: startedAt,
    updatedAt: startedAt,
  };
}

describe("Personal Segments & Live Ghost Pacer", () => {
  const dpRoad: Array<[number, number]> = [
    [18.51, 73.84],
    [18.515, 73.84],
    [18.52, 73.84],
    [18.525, 73.84],
  ];
  const dpRoadSlightlyDrifted: Array<[number, number]> = [
    [18.5101, 73.8401],
    [18.5151, 73.8401],
    [18.5201, 73.8401],
    [18.5251, 73.8401],
  ];
  const differentPark: Array<[number, number]> = [
    [18.56, 73.9],
    [18.565, 73.9],
    [18.57, 73.9],
    [18.575, 73.9],
  ];

  it("scores similar routes low deviation and distant routes high deviation", () => {
    expect(routeSimilarityMeters(dpRoad, dpRoadSlightlyDrifted)).toBeLessThan(30);
    expect(routeSimilarityMeters(dpRoad, differentPark)).toBeGreaterThan(5000);
  });

  it("auto-matches repeated walks into a Personal Segment and computes improvement %", () => {
    const acts = [
      makeRouteActivity("1", "DP Road Walk", "2026-12-10T13:00:00Z", dpRoad, 2000, 1800), // 15:00/km
      makeRouteActivity("2", "DP Road Walk #2", "2026-12-18T13:00:00Z", dpRoadSlightlyDrifted, 2020, 1620), // ~13:22/km
      makeRouteActivity("3", "Other Park Walk", "2026-12-19T13:00:00Z", differentPark, 2000, 1700),
    ];

    const segs = detectPersonalSegments(acts);
    expect(segs.length).toBe(1);
    expect(segs[0].effortCount).toBe(2);
    expect(segs[0].bestActivityId).toBe("2");
    expect(segs[0].improvementPct!).toBeGreaterThan(8);
  });

  it("computes Live Ghost Pacer ahead/behind delta accurately", () => {
    const geom: Array<[number, number]> = [
      [73.84, 18.51],
      [73.84, 18.515],
      [73.84, 18.52],
    ];
    // Ghost takes 1000s for 1000m (1 m/s). At t=500s, ghost is at 500m.
    const ahead = computeGhostPacerState({
      activeTimeSec: 500,
      currentDistanceMeters: 560,
      ghostTotalDistanceMeters: 1000,
      ghostTotalMovingTimeSec: 1000,
      ghostGeometry: geom,
    });
    expect(ahead.deltaMeters).toBe(60);
    expect(ahead.deltaSeconds).toBe(60);
    expect(ahead.progressPct).toBe(50);

    const behind = computeGhostPacerState({
      activeTimeSec: 500,
      currentDistanceMeters: 450,
      ghostTotalDistanceMeters: 1000,
      ghostTotalMovingTimeSec: 1000,
      ghostGeometry: geom,
    });
    expect(behind.deltaMeters).toBe(-50);
  });
});
