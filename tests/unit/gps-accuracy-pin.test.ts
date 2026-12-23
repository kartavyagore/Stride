import { describe, expect, it } from "vitest";
import { computeActivityMetrics, computeSplits, evaluateGpsPoint } from "@/features/gps/engine";
import { countGpsGapBreaks } from "@/features/gps/enrichment";
import { GpsKalmanFilter } from "@/features/gps/kalman";
import { fetchAllActivityPointRows } from "@/features/gps/pagination";
import {
  createPinLockRecord,
  MAX_PIN_ATTEMPTS,
  validatePinFormat,
  verifyPinAgainstRecord,
} from "@/lib/security/pin-lock";
import type { GpsPoint } from "@/types/domain";
import type { SupabaseClient } from "@supabase/supabase-js";

function makePoint(
  overrides: Partial<GpsPoint> & { seq: number; lat: number; lng: number; timestampMs: number }
): GpsPoint {
  return {
    clientPointId: `pt-${overrides.seq}`,
    sessionId: "sess-acc",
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

describe("GPS Accuracy & Gap Protection", () => {
  it("enforces tighter 25m outdoor default accuracy limit", () => {
    const res = evaluateGpsPoint(
      { lat: 18.5074, lng: 73.8077, timestampMs: 1000, accuracyM: 32, segmentIndex: 0 },
      null,
      "walking"
    );
    expect(res.accepted).toBe(false);
    expect(res.reason).toBe("poor_accuracy_32m");
  });

  it("does NOT bridge straight-line distance across >25s GPS gaps", () => {
    const prev = { lat: 18.5074, lng: 73.8077, timestampMs: 1_000, accuracyM: 5, segmentIndex: 0 };
    const afterGap = evaluateGpsPoint(
      { lat: 18.5094, lng: 73.8077, timestampMs: 61_000, accuracyM: 5, segmentIndex: 0 },
      prev,
      "walking"
    );
    expect(afterGap.accepted).toBe(true);
    expect(afterGap.isGap).toBe(true);
    expect(afterGap.distanceFromPrevMeters).toBe(0);

    const pts: GpsPoint[] = [
      makePoint({ seq: 0, lat: 18.5074, lng: 73.8077, timestampMs: 0 }),
      makePoint({ seq: 1, lat: 18.5079, lng: 73.8077, timestampMs: 15_000 }), // ~55m normal
      makePoint({ seq: 2, lat: 18.5129, lng: 73.8077, timestampMs: 135_000 }), // 120s gap (~556m MUST NOT bridge)
      makePoint({ seq: 3, lat: 18.5134, lng: 73.8077, timestampMs: 150_000 }), // ~55m normal
    ];

    const metrics = computeActivityMetrics(pts, "walking");
    expect(metrics.distanceMeters).toBeGreaterThan(95);
    expect(metrics.distanceMeters).toBeLessThan(130);
    expect(countGpsGapBreaks(pts)).toBe(1);
    expect(metrics.missingDataNotes.some((n) => n.code === "gps_gaps")).toBe(true);

    const splits = computeSplits(pts, "walking", 1000);
    expect(splits.length).toBe(1);
    expect(splits[0].distanceMeters).toBeLessThan(130);
  });
});

describe("2D Velocity Kalman Filter", () => {
  it("smooths noisy fixes, tracks velocity, ignores non-monotonic timestamps, and resets on >25s gaps", () => {
    const kf = new GpsKalmanFilter(1.5);
    const t0 = 1_700_000_000_000;
    const p0 = kf.process(18.5074, 73.8077, 8, t0);
    expect(p0.lat).toBeCloseTo(18.5074, 6);
    expect(p0.speedMps).toBe(0);

    // Move east at ~2 m/s over 10 seconds with slight noise
    const cosLat = Math.cos((18.5074 * Math.PI) / 180);
    const lngPerMeter = 1 / (111_194.9266 * cosLat);
    let last = p0;
    for (let s = 1; s <= 10; s++) {
      const jitterLat = (s % 2 === 0 ? 1 : -1) * 0.00001;
      last = kf.process(
        18.5074 + jitterLat,
        73.8077 + s * 2.0 * lngPerMeter,
        6,
        t0 + s * 1000
      );
    }
    expect(last.speedMps).toBeGreaterThan(1.0);
    expect(last.speedMps).toBeLessThan(3.5);

    // Non-monotonic timestamp does not mutate state
    const back = kf.process(18.9, 73.9, 5, t0 + 5000);
    expect(back.lat).toBeCloseTo(last.lat, 6);
    expect(back.lng).toBeCloseTo(last.lng, 6);

    // Gap >25s resets filter directly to new fix with zero extrapolated velocity
    const afterGap = kf.process(18.52, 73.82, 5, t0 + 60_000);
    expect(afterGap.lat).toBeCloseTo(18.52, 6);
    expect(afterGap.lng).toBeCloseTo(73.82, 6);
    expect(afterGap.speedMps).toBe(0);
  });
});

describe("Activity Points Pagination", () => {
  it("fetches beyond PostgREST's 1,000-row cap using .range()", async () => {
    const allRows = Array.from({ length: 2450 }, (_, seq) => ({ seq }));
    const rangeCalls: Array<[number, number]> = [];

    const mockSupabase = {
      from: () => ({
        select: () => {
          const builder = {
            eq: () => builder,
            order: () => builder,
            range: async (start: number, end: number) => {
              rangeCalls.push([start, end]);
              return { data: allRows.slice(start, end + 1), error: null };
            },
          };
          return builder;
        },
      }),
    } as unknown as SupabaseClient;

    const { rows, error } = await fetchAllActivityPointRows(mockSupabase, "act-1", {
      userId: "user-1",
    });

    expect(error).toBeNull();
    expect(rows.length).toBe(2450);
    expect(rangeCalls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });
});

describe("4-Digit PIN Lock (PBKDF2-SHA256)", () => {
  it("validates 4-digit format strictly", () => {
    expect(validatePinFormat("1234")).toBe(true);
    expect(validatePinFormat("0099")).toBe(true);
    expect(validatePinFormat("123")).toBe(false);
    expect(validatePinFormat("12345")).toBe(false);
    expect(validatePinFormat("12a4")).toBe(false);
  });

  it("hashes with unique random salt and enforces 5-attempt lockout", async () => {
    // Lower iterations strictly inside unit test for fast execution while exercising real PBKDF2
    const recA = await createPinLockRecord("4821", 2_000);
    const recB = await createPinLockRecord("4821", 2_000);
    expect(recA.saltHex).not.toBe(recB.saltHex);
    expect(recA.hashHex).not.toBe(recB.hashHex);
    expect(JSON.stringify(recA)).not.toContain("4821");

    // 4 wrong attempts leave 1 attempt remaining
    let current = recA;
    for (let i = 1; i <= MAX_PIN_ATTEMPTS - 1; i++) {
      const attempt = await verifyPinAgainstRecord("0000", current);
      expect(attempt.ok).toBe(false);
      expect(attempt.lockedOut).toBe(false);
      expect(attempt.attemptsRemaining).toBe(MAX_PIN_ATTEMPTS - i);
      current = attempt.nextRecord;
    }

    // Correct PIN resets failedAttempts
    const okRes = await verifyPinAgainstRecord("4821", current);
    expect(okRes.ok).toBe(true);
    expect(okRes.nextRecord.failedAttempts).toBe(0);
    expect(okRes.attemptsRemaining).toBe(MAX_PIN_ATTEMPTS);

    // 5 consecutive wrong attempts lock out
    let lockoutRec = okRes.nextRecord;
    for (let i = 1; i <= MAX_PIN_ATTEMPTS; i++) {
      const bad = await verifyPinAgainstRecord("9999", lockoutRec);
      lockoutRec = bad.nextRecord;
      if (i < MAX_PIN_ATTEMPTS) {
        expect(bad.lockedOut).toBe(false);
      } else {
        expect(bad.lockedOut).toBe(true);
        expect(bad.attemptsRemaining).toBe(0);
      }
    }
  });
});
