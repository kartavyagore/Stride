import { describe, expect, it } from "vitest";
import {
  computeDiaryPatterns,
  extractDiaryTags,
  inferDiaryMood,
} from "@/features/journal/patterns";
import type { ActivitySummary } from "@/types/domain";

function makeActivity(overrides: Partial<ActivitySummary>): ActivitySummary {
  return {
    id: overrides.id ?? "act-1",
    userId: "u-1",
    clientSessionId: "sess-1",
    title: "Evening Walk",
    description: null,
    sportType: "walking",
    status: "completed",
    visibility: "private",
    source: "web_gps",
    startedAt: "2026-12-20T18:00:00Z",
    endedAt: "2026-12-20T18:30:00Z",
    elapsedTimeSec: 1800,
    movingTimeSec: 1800,
    pausedTimeSec: 0,
    distanceMeters: 2500,
    elevationGainM: 20,
    elevationLossM: 20,
    minAltitudeM: 550,
    maxAltitudeM: 570,
    avgSpeedMps: 1.38,
    maxSpeedMps: 2.0,
    avgPaceSecPerKm: 720,
    bestPaceSecPerKm: 650,
    avgHeartRate: null,
    maxHeartRate: null,
    estimatedCalories: 150,
    summaryPolyline: null,
    pointCount: 100,
    filteredPointCount: 5,
    gpsQualityScore: 90,
    missingDataNotes: [],
    createdAt: "2026-12-20T18:30:00Z",
    updatedAt: "2026-12-20T18:30:00Z",
    ...overrides,
  };
}

describe("Voice-Note Micro-Diary Pattern Finder", () => {
  it("extracts tags and infers mood accurately from spoken notes", () => {
    const text = "Felt tired at km 2, knee felt fine, breeze was nice and cool!";
    expect(extractDiaryTags(text)).toEqual(expect.arrayContaining(["tired", "knee", "breeze"]));
    expect(inferDiaryMood("Best evening walk, effortless and amazing!")).toBe("great");
    expect(inferDiaryMood("Legs felt super sore and stiff")).toBe("sore");
    expect(inferDiaryMood("Pretty tired today")).toBe("tired");
  });

  it("computes real pace delta correlations across diary entries", () => {
    const activities: ActivitySummary[] = [
      makeActivity({
        id: "1",
        avgPaceSecPerKm: 680,
        aiDebrief: {
          headline: "Walk",
          pacingAssessment: "",
          splitStyle: "even",
          environmentNote: null,
          recoveryAdvice: "",
          caveats: [],
          generatedAt: "2026-12-20T00:00:00Z",
          provenance: "calculated_and_estimated",
          voiceNotes: [
            { id: "n1", transcript: "Cool breeze, felt strong", mood: "great", tags: ["breeze", "energized"], durationSec: 6, createdAt: "2026-12-20T00:00:00Z" },
          ],
        },
      }),
      makeActivity({
        id: "2",
        avgPaceSecPerKm: 700,
        aiDebrief: {
          headline: "Walk",
          pacingAssessment: "",
          splitStyle: "even",
          environmentNote: null,
          recoveryAdvice: "",
          caveats: [],
          generatedAt: "2026-12-21T00:00:00Z",
          provenance: "calculated_and_estimated",
          voiceNotes: [
            { id: "n2", transcript: "Nice breeze again", mood: "good", tags: ["breeze"], durationSec: 5, createdAt: "2026-12-21T00:00:00Z" },
          ],
        },
      }),
      makeActivity({
        id: "3",
        avgPaceSecPerKm: 800,
        aiDebrief: {
          headline: "Walk",
          pacingAssessment: "",
          splitStyle: "even",
          environmentNote: null,
          recoveryAdvice: "",
          caveats: [],
          generatedAt: "2026-12-22T00:00:00Z",
          provenance: "calculated_and_estimated",
          voiceNotes: [
            { id: "n3", transcript: "Very tired and heavy legs", mood: "tired", tags: ["tired"], durationSec: 8, createdAt: "2026-12-22T00:00:00Z" },
          ],
        },
      }),
    ];

    const patterns = computeDiaryPatterns(activities);
    const breeze = patterns.find((p) => p.id === "tag:breeze");
    expect(breeze).toBeDefined();
    expect(breeze!.sampleCount).toBe(2);
    expect(breeze!.paceDeltaSecPerKm).toBeLessThan(0); // faster than overall ~727s/km average!
    expect(breeze!.summary).toContain("faster than your sport avg");
    expect(breeze!.tone).toBe("positive");
  });
});
