import { describe, expect, it } from "vitest";
import {
  buildAnalyticsSeries,
  compareWalkingVsRunning,
  computeConsistency,
} from "@/features/analytics/engine";
import type { ActivitySummary } from "@/types/domain";

function makeActivity(overrides: Partial<ActivitySummary>): ActivitySummary {
  return {
    id: crypto.randomUUID(),
    userId: "user-1",
    clientSessionId: crypto.randomUUID(),
    title: "Test Activity",
    description: null,
    sportType: "running",
    status: "completed",
    visibility: "followers",
    source: "web_gps",
    startedAt: "2026-06-15T07:00:00Z",
    endedAt: "2026-06-15T07:30:00Z",
    elapsedTimeSec: 1800,
    movingTimeSec: 1800,
    pausedTimeSec: 0,
    distanceMeters: 5000,
    elevationGainM: 40,
    elevationLossM: 40,
    minAltitudeM: 10,
    maxAltitudeM: 50,
    avgSpeedMps: 2.78,
    maxSpeedMps: 3.4,
    avgPaceSecPerKm: 360,
    bestPaceSecPerKm: 320,
    avgHeartRate: null,
    maxHeartRate: null,
    estimatedCalories: 340,
    summaryPolyline: null,
    pointCount: 120,
    filteredPointCount: 4,
    gpsQualityScore: 92,
    missingDataNotes: [],
    createdAt: "2026-06-15T07:30:00Z",
    updatedAt: "2026-06-15T07:30:00Z",
    ...overrides,
  };
}

describe("Analytics Engine", () => {
  const now = new Date("2026-06-17T12:00:00Z");
  const sample = [
    makeActivity({ sportType: "running", startedAt: "2026-06-16T07:00:00Z", distanceMeters: 6000, movingTimeSec: 1800 }),
    makeActivity({ sportType: "running", startedAt: "2026-06-10T07:00:00Z", distanceMeters: 4000, movingTimeSec: 1200 }),
    makeActivity({ sportType: "walking", startedAt: "2026-06-15T18:00:00Z", distanceMeters: 3000, movingTimeSec: 1800 }),
  ];

  it("buckets real activities into weekly series without fabricating zero-filled pace", () => {
    const weekly = buildAnalyticsSeries(sample, "weekly", 4, now);
    expect(weekly.length).toBe(4);
    const totalMeters = weekly.reduce((s, b) => s + b.totalDistanceMeters, 0);
    expect(totalMeters).toBe(13000);
    // Empty weeks keep null pace instead of fake numbers
    expect(weekly[0].avgPaceSecPerKm).toBeNull();
  });

  it("computes walking vs running comparison accurately", () => {
    const cmp = compareWalkingVsRunning(sample);
    expect(cmp.running.count).toBe(2);
    expect(cmp.running.distanceMeters).toBe(10000);
    expect(cmp.running.avgPaceSecPerKm).toBeCloseTo(300, 1);
    expect(cmp.walking.count).toBe(1);
    expect(cmp.walking.avgPaceSecPerKm).toBeCloseTo(600, 1);
  });

  it("computes active days and week streaks", () => {
    const c = computeConsistency(sample, now);
    expect(c.activeDaysLast28).toBe(3);
    expect(c.currentWeekStreak).toBe(2);
  });
});
