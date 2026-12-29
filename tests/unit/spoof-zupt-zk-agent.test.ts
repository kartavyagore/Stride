import { describe, expect, it } from "vitest";
import {
  signConfirmedActionToken,
  verifyConfirmedActionToken,
} from "@/features/ai-coach/action-signing";
import {
  generateZkWorkoutProof,
  verifyZkWorkoutProof,
} from "@/features/crypto/zk-merkle-proof";
import {
  scanKinematicIntegrity,
  scanRawGnssEpoch,
} from "@/features/gps/spoof-scanner";
import { ZuptEskfTracker } from "@/features/gps/zupt-eskf";
import type { GpsPoint } from "@/types/domain";

describe("zk-merkle-proof (Location-hidden SHA-256 Merkle proofs)", () => {
  it("generates verifiable proofs with ZERO lat/lng leakage and catches tampering", async () => {
    const proof = await generateZkWorkoutProof({
      sportType: "walking",
      startedAtIso: "2026-12-28T18:52:00.000Z",
      distanceMeters: 2800,
      movingTimeSec: 2380,
      elevationGainM: 26,
      physicsIntegrityPct: 96,
      segments: Array.from({ length: 12 }, (_, i) => ({
        seq: i,
        timeBucketSec: i * 10,
        distDeltaM: 12,
        elevDeltaM: 0.2,
        speedMps: 1.18,
      })),
    });

    const json = JSON.stringify(proof);
    expect(json).not.toContain('"lat"');
    expect(json).not.toContain('"lng"');
    expect(proof.claims.distanceBandKm).toBe("2.5–3.0 km");

    const ok = await verifyZkWorkoutProof(proof);
    expect(ok.valid).toBe(true);
    expect(ok.checkedLeaves).toBeGreaterThanOrEqual(3);

    const tampered = {
      ...proof,
      claims: { ...proof.claims, distanceBandKm: "10–11 km" },
    };
    const bad = await verifyZkWorkoutProof(tampered);
    expect(bad.valid).toBe(false);
  });
});

describe("spoof-scanner (L1/L5 raw GNSS & kinematic physics auditor)", () => {
  it("flags uniform SDR C/N0 spoofing spikes and mock location flags", () => {
    const spoofed = scanRawGnssEpoch({
      timestampMs: 1_000_000,
      isMockLocation: false,
      measurements: Array.from({ length: 8 }, (_, i) => ({
        svid: i + 1,
        constellation: "GPS" as const,
        cn0DbHz: 42.1 + (i % 2) * 0.2,
        carrierFreqHz: 1_575_420_000,
      })),
    });
    expect(spoofed.status).toBe("SPOOF_SUSPECTED");
    expect(spoofed.anomalies.some((a) => a.code === "UNIFORM_CN0_SPIKE")).toBe(true);

    const nominal = scanRawGnssEpoch({
      timestampMs: 1_000_000,
      measurements: [
        { svid: 1, constellation: "GPS", cn0DbHz: 39, carrierFreqHz: 1_575_420_000 },
        { svid: 1, constellation: "GPS", cn0DbHz: 36, carrierFreqHz: 1_176_450_000 },
        { svid: 4, constellation: "GALILEO", cn0DbHz: 29, carrierFreqHz: 1_575_420_000 },
        { svid: 7, constellation: "BEIDOU", cn0DbHz: 24, carrierFreqHz: 1_176_450_000 },
      ],
    });
    expect(nominal.status).toBe("NOMINAL");
    expect(nominal.constellationSummary.l1Count).toBe(2);
    expect(nominal.constellationSummary.l5Count).toBe(2);
  });

  it("flags impossible teleportation jumps in kinematic mode", () => {
    const base: GpsPoint = {
      clientPointId: "p0",
      sessionId: "s1",
      seq: 0,
      segmentIndex: 0,
      recordedAt: "2026-12-28T00:00:00Z",
      timestampMs: 1000,
      lat: 18.52,
      lng: 73.85,
      altitudeM: 560,
      accuracyM: 6,
      altitudeAccuracyM: 5,
      speedMps: 1.2,
      headingDeg: 0,
      heartRate: null,
      cadence: null,
      isFilteredOut: false,
      filterReason: null,
    };
    const teleport: GpsPoint = {
      ...base,
      clientPointId: "p1",
      seq: 1,
      timestampMs: 2000,
      lat: 18.5225, // ~278m in 1 second!
    };
    const rep = scanKinematicIntegrity([base, teleport], "walking");
    expect(rep.status).toBe("SPOOF_SUSPECTED");
    expect(rep.anomalies.some((a) => a.code === "TELEPORT_JUMP")).toBe(true);
  });
});

describe("zupt-eskf (Tactical tunnel dead-reckoning)", () => {
  it("clamps stationary velocity drift back to zero via Zero-Velocity Updates", () => {
    const tracker = new ZuptEskfTracker();
    tracker.resetToGps(18.52, 73.85, 0.8, 0);
    let last = null;
    for (let i = 0; i < 60; i++) {
      // Stationary phone with slight accelerometer noise bias
      last = tracker.processImu({
        timestampMs: 1000 + i * 20,
        ax: 0.15,
        ay: 0.12,
        az: 9.81,
        gx: 0.01,
        gy: -0.01,
        gz: 0.01,
      });
    }
    expect(last).not.toBeNull();
    expect(last!.isStance).toBe(true);
    expect(last!.speedMps).toBeLessThan(0.15);
    expect(tracker.getStats().zuptTriggers).toBeGreaterThan(20);
  });
});

describe("ai-coach action-signing (HMAC destructive confirmation gate)", () => {
  it("verifies authentic tokens and rejects wrong userId, expiry, or tampering", () => {
    const token = signConfirmedActionToken(
      {
        kind: "delete_goal",
        userId: "user-abc",
        goalId: "goal-123",
        title: "Weekly 20 km",
      },
      60
    );
    const ok = verifyConfirmedActionToken(token, "user-abc");
    expect(ok.valid).toBe(true);

    const wrongUser = verifyConfirmedActionToken(token, "user-xyz");
    expect(wrongUser.valid).toBe(false);

    const tampered = verifyConfirmedActionToken(token.slice(0, -2) + "XX", "user-abc");
    expect(tampered.valid).toBe(false);

    const expiredToken = signConfirmedActionToken(
      {
        kind: "delete_goal",
        userId: "user-abc",
        goalId: "goal-123",
        title: "Old",
      },
      -5
    );
    expect(verifyConfirmedActionToken(expiredToken, "user-abc").valid).toBe(false);
  });
});
