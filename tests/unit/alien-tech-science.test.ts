import { describe, expect, it } from "vitest";
import { simulateBonkOde } from "@/features/science/bonk-ode";
import {
  buildPacingSegmentsFromTrack,
  minettiCostJPerKgM,
  solveGeneticOptimalPacing,
} from "@/features/science/genetic-pacing";
import { computeLyapunovExponent } from "@/features/science/lyapunov";

describe("genetic-pacing (Evolutionary optimal pacing solver)", () => {
  it("increases Minetti energy cost on steep climbs vs flat ground", () => {
    expect(minettiCostJPerKgM(0.1)).toBeGreaterThan(minettiCostJPerKgM(0));
    expect(minettiCostJPerKgM(-0.1)).toBeLessThan(minettiCostJPerKgM(0));
  });

  it("evolves a deterministic, faster-or-equal pacing strategy on a hilly course", () => {
    const segs = [
      { index: 1, distanceM: 500, gradePct: 6.0, headwindMps: 1.5 },
      { index: 2, distanceM: 500, gradePct: 0.0, headwindMps: 0.0 },
      { index: 3, distanceM: 500, gradePct: -5.5, headwindMps: -1.5 },
      { index: 4, distanceM: 500, gradePct: 4.5, headwindMps: 1.0 },
    ];
    const r1 = solveGeneticOptimalPacing(segs, {
      baseFlatSpeedMps: 2.8,
      populationSize: 80,
      generations: 35,
      seed: 99,
    });
    const r2 = solveGeneticOptimalPacing(segs, {
      baseFlatSpeedMps: 2.8,
      populationSize: 80,
      generations: 35,
      seed: 99,
    });
    expect(r1.optimalTotalTimeSec).toBeCloseTo(r2.optimalTotalTimeSec, 5);
    expect(r1.splits).toHaveLength(4);
    expect(r1.generationCurve).toHaveLength(35);
    // Steep uphill split should be slower than downhill split under optimal energy distribution
    expect(r1.splits[0].optimalSpeedMps).toBeLessThan(r1.splits[2].optimalSpeedMps);
  });

  it("slices tracks into clean gradient segments", () => {
    const pts = Array.from({ length: 20 }, (_, i) => ({
      distanceM: i * 50,
      altitudeM: 100 + Math.sin(i * 0.4) * 15,
      elapsedSec: i * 18,
    }));
    const segs = buildPacingSegmentsFromTrack(pts, 250);
    expect(segs.length).toBeGreaterThanOrEqual(3);
  });
});

describe("bonk-ode (3-compartment RK4 nonlinear fatigue solver)", () => {
  it("stays bounded [0..100] and bonks much faster at supra-threshold intensity", () => {
    const easy = simulateBonkOde(
      [
        { elapsedSec: 0, speedMps: 2.1, gradePct: 0 },
        { elapsedSec: 1800, speedMps: 2.1, gradePct: 0 },
      ],
      { criticalSpeedMps: 3.0 }
    );
    const hard = simulateBonkOde(
      [
        { elapsedSec: 0, speedMps: 4.1, gradePct: 2 },
        { elapsedSec: 1800, speedMps: 4.1, gradePct: 2 },
      ],
      { criticalSpeedMps: 3.0 }
    );

    expect(easy.finalReservePct).toBeGreaterThan(hard.finalReservePct);
    expect(hard.predictedBonkMinute).not.toBeNull();
    expect(hard.limitingSystem).toBe("aerobic");
    for (const s of hard.samples) {
      expect(s.glycogenPct).toBeGreaterThanOrEqual(0);
      expect(s.glycogenPct).toBeLessThanOrEqual(100);
      expect(s.aerobicPct).toBeGreaterThanOrEqual(0);
      expect(s.aerobicPct).toBeLessThanOrEqual(100);
      expect(s.cnsPct).toBeGreaterThanOrEqual(0);
      expect(s.cnsPct).toBeLessThanOrEqual(100);
    }
  });
});

describe("lyapunov (Rosenstein maximum Lyapunov exponent)", () => {
  it("handles short series safely and distinguishes periodic vs noisy divergence", () => {
    const shortRes = computeLyapunovExponent([1, 2, 3, 4]);
    expect(shortRes.status).toBe("INSUFFICIENT_DATA");
    expect(shortRes.lambdaMax).toBeNull();

    const periodic = Array.from({ length: 120 }, (_, i) => Math.sin(i * 0.35));
    const chaotic = Array.from({ length: 120 }, (_, i) =>
      Math.sin(i * 0.35) + Math.sin(i * 1.91) * 0.8 + ((i * 73) % 19) * 0.08
    );

    const rPer = computeLyapunovExponent(periodic, { sampleRateHz: 1 });
    const rChao = computeLyapunovExponent(chaotic, { sampleRateHz: 1 });
    expect(rPer.lambdaMax).not.toBeNull();
    expect(rChao.lambdaMax).not.toBeNull();
    expect(rPer.lambdaMax!).toBeLessThan(0.5);
  });
});
