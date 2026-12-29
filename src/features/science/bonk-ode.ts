/**
 * 3-Compartment Nonlinear "Bonk Time" ODE Solver (4th-Order Runge–Kutta / RK4).
 *
 * Models coupled physiological fatigue dynamics across three normalized reserves (0..100%):
 *   G(t) — Glycogen / metabolic fuel store (slow depletion, minimal intra-workout recovery)
 *   A(t) — Aerobic / W'-like muscular reserve (fast drain above critical intensity, fast recharge below)
 *   C(t) — Central Nervous System (CNS) motor drive (coupled nonlinear fatigue from low G & A)
 *
 * Provenance: ESTIMATED (physiological differential-equation model).
 */

export type LimitingSystem = "glycogen" | "aerobic" | "cns" | "none";

export interface BonkOdeSample {
  elapsedSec: number;
  glycogenPct: number;
  aerobicPct: number;
  cnsPct: number;
  intensityRatio: number;
  gradePct: number;
}

export interface BonkOdeSummary {
  provenance: "estimated_ode_model";
  predictedBonkMinute: number | null;
  timeToBonkFromEndMin: number | null;
  minGlycogenPct: number;
  minAerobicPct: number;
  minCnsPct: number;
  finalReservePct: number;
  limitingSystem: LimitingSystem;
  peakIntensityRatio: number;
  samples: BonkOdeSample[];
}

export interface BonkOdeInputPoint {
  elapsedSec: number;
  speedMps: number;
  gradePct?: number;
}

interface State {
  G: number; // 0..100
  A: number; // 0..100
  C: number; // 0..100
}

const BONK_THRESHOLD = 15;

function clamp100(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

/**
 * Coupled RHS derivatives [dG/dt, dA/dt, dC/dt] in % per second.
 */
function derivatives(s: State, intensityRatio: number, gradePct: number): State {
  const gradeMultiplier = 1 + Math.max(-0.25, Math.min(0.85, (gradePct / 100) * 5.2));
  const effI = Math.max(0, intensityRatio * gradeMultiplier);

  // Glycogen: burns steadily above rest, accelerates nonlinearly at high intensity (CHO crossover)
  const dG = -0.0085 * effI ** 1.75 * (0.4 + 0.6 * (s.G / 100));

  // Aerobic (W' balance analog): drains rapidly when effI > 1.0, recharges exponentially when effI < 1.0
  const surplus = effI - 1.0;
  const dA =
    surplus > 0
      ? -0.42 * surplus * (0.5 + 0.5 * Math.pow(effI, 1.4))
      : 0.24 * Math.min(0.85, -surplus) * ((100 - s.A) / 100) * (0.35 + 0.65 * (s.C / 100));

  // CNS drive: slowly erodes with cumulative effort and accelerates when Glycogen or Aerobic dive low
  const lowFuelStress = Math.max(0, (45 - s.G) / 45) * 0.04;
  const lowAerobicStress = Math.max(0, (35 - s.A) / 35) * 0.08;
  const baseCnsDrain = 0.0055 * Math.max(0, effI - 0.35) ** 1.5;
  const cnsRecovery = effI < 0.7 ? 0.015 * ((100 - s.C) / 100) : 0;
  const dC = -(baseCnsDrain + lowFuelStress + lowAerobicStress) + cnsRecovery;

  return { G: dG, A: dA, C: dC };
}

function rk4Step(s: State, dt: number, intensityRatio: number, gradePct: number): State {
  const k1 = derivatives(s, intensityRatio, gradePct);
  const s2: State = {
    G: clamp100(s.G + k1.G * dt * 0.5),
    A: clamp100(s.A + k1.A * dt * 0.5),
    C: clamp100(s.C + k1.C * dt * 0.5),
  };
  const k2 = derivatives(s2, intensityRatio, gradePct);
  const s3: State = {
    G: clamp100(s.G + k2.G * dt * 0.5),
    A: clamp100(s.A + k2.A * dt * 0.5),
    C: clamp100(s.C + k2.C * dt * 0.5),
  };
  const k3 = derivatives(s3, intensityRatio, gradePct);
  const s4: State = {
    G: clamp100(s.G + k3.G * dt),
    A: clamp100(s.A + k3.A * dt),
    C: clamp100(s.C + k3.C * dt),
  };
  const k4 = derivatives(s4, intensityRatio, gradePct);

  return {
    G: clamp100(s.G + (dt / 6) * (k1.G + 2 * k2.G + 2 * k3.G + k4.G)),
    A: clamp100(s.A + (dt / 6) * (k1.A + 2 * k2.A + 2 * k3.A + k4.A)),
    C: clamp100(s.C + (dt / 6) * (k1.C + 2 * k2.C + 2 * k3.C + k4.C)),
  };
}

/**
 * Integrates the 3-compartment ODE over an activity (or synthetic constant-pace effort)
 * and projects forward up to `forecastHorizonMin` minutes to estimate exact Bonk Time.
 */
export function simulateBonkOde(
  timeline: BonkOdeInputPoint[],
  options: {
    criticalSpeedMps: number;
    initialGlycogenPct?: number;
    initialAerobicPct?: number;
    initialCnsPct?: number;
    forecastHorizonMin?: number;
    maxOutputSamples?: number;
  }
): BonkOdeSummary {
  const critSpeed = Math.max(
    0.5,
    Number.isFinite(options.criticalSpeedMps) ? options.criticalSpeedMps : 2.5
  );
  const maxOut = Math.max(
    20,
    Number.isFinite(options.maxOutputSamples) ? Math.floor(options.maxOutputSamples!) : 160
  );
  let state: State = {
    G: clamp100(Number.isFinite(options.initialGlycogenPct) ? options.initialGlycogenPct! : 100),
    A: clamp100(Number.isFinite(options.initialAerobicPct) ? options.initialAerobicPct! : 100),
    C: clamp100(Number.isFinite(options.initialCnsPct) ? options.initialCnsPct! : 100),
  };

  const validTimeline = timeline.filter((p) => Number.isFinite(p.elapsedSec));
  if (validTimeline.length === 0) {
    return {
      provenance: "estimated_ode_model",
      predictedBonkMinute: null,
      timeToBonkFromEndMin: null,
      minGlycogenPct: state.G,
      minAerobicPct: state.A,
      minCnsPct: state.C,
      finalReservePct: Number(Math.min(state.G, state.A, state.C).toFixed(1)),
      limitingSystem: "none",
      peakIntensityRatio: 0,
      samples: [],
    };
  }

  const sorted = [...validTimeline].sort((a, b) => a.elapsedSec - b.elapsedSec);
  const totalSec = Math.max(1, sorted[sorted.length - 1].elapsedSec - sorted[0].elapsedSec);
  const sampleStride = Math.max(1, Math.floor(totalSec / maxOut));

  const samples: BonkOdeSample[] = [];
  let minG = state.G;
  let minA = state.A;
  let minC = state.C;
  let peakI = 0;
  let predictedBonkMin: number | null = null;
  let limiting: LimitingSystem = "none";

  const checkBonk = (s: State, elapsedSec: number) => {
    if (predictedBonkMin !== null) return;
    if (s.A < BONK_THRESHOLD) {
      predictedBonkMin = Number((elapsedSec / 60).toFixed(1));
      limiting = "aerobic";
    } else if (s.G < BONK_THRESHOLD) {
      predictedBonkMin = Number((elapsedSec / 60).toFixed(1));
      limiting = "glycogen";
    } else if (s.C < BONK_THRESHOLD) {
      predictedBonkMin = Number((elapsedSec / 60).toFixed(1));
      limiting = "cns";
    }
  };

  let lastEmitSec = -sampleStride;
  let meanSpeedSum = 0;
  let meanSpeedWeight = 0;

  for (let i = 0; i < sorted.length; i++) {
    const curr = sorted[i];
    const prev = i > 0 ? sorted[i - 1] : null;
    const dtTotal = prev ? Math.max(0, curr.elapsedSec - prev.elapsedSec) : 0;
    const speed = Math.max(0, Number.isFinite(curr.speedMps) ? curr.speedMps : 0);
    const rawGrade = Number.isFinite(curr.gradePct) ? (curr.gradePct as number) : 0;
    const grade = Math.max(-25, Math.min(25, rawGrade));
    const intensity = speed / critSpeed;
    if (intensity > peakI) peakI = intensity;

    if (dtTotal > 0) {
      meanSpeedSum += speed * dtTotal;
      meanSpeedWeight += dtTotal;
      // Sub-step RK4 at <= 2s (up to 2000 sub-steps) for crisp numerical stability
      // even across sparse/synthetic multi-minute constant-pace inputs.
      const steps = Math.max(1, Math.min(2000, Math.ceil(dtTotal / 2)));
      const dt = dtTotal / steps;
      for (let st = 0; st < steps; st++) {
        state = rk4Step(state, dt, intensity, grade);
        const tNow = prev!.elapsedSec + dt * (st + 1);
        minG = Math.min(minG, state.G);
        minA = Math.min(minA, state.A);
        minC = Math.min(minC, state.C);
        checkBonk(state, tNow);
      }
    }

    if (curr.elapsedSec - lastEmitSec >= sampleStride || i === sorted.length - 1) {
      lastEmitSec = curr.elapsedSec;
      samples.push({
        elapsedSec: Number(curr.elapsedSec.toFixed(1)),
        glycogenPct: Number(state.G.toFixed(1)),
        aerobicPct: Number(state.A.toFixed(1)),
        cnsPct: Number(state.C.toFixed(1)),
        intensityRatio: Number(intensity.toFixed(2)),
        gradePct: Number(grade.toFixed(1)),
      });
    }
  }

  // Forward projection at athlete's average intensity to predict remaining minutes until bonk
  let timeToBonkFromEndMin: number | null = null;
  if (predictedBonkMin === null) {
    const fallbackSpeed = Number.isFinite(sorted[0].speedMps) ? Math.max(0, sorted[0].speedMps) : 0;
    const avgSpeed = meanSpeedWeight > 0 ? meanSpeedSum / meanSpeedWeight : fallbackSpeed;
    const projIntensity = Math.max(0.2, avgSpeed / critSpeed);
    const rawHorizon = Number.isFinite(options.forecastHorizonMin)
      ? (options.forecastHorizonMin as number)
      : 180;
    const horizonSec = Math.min(240, Math.max(15, rawHorizon)) * 60;
    let simState = { ...state };
    const startSec = sorted[sorted.length - 1].elapsedSec;
    for (let t = 5; t <= horizonSec; t += 5) {
      simState = rk4Step(simState, 5, projIntensity, 0);
      if (simState.A < BONK_THRESHOLD || simState.G < BONK_THRESHOLD || simState.C < BONK_THRESHOLD) {
        predictedBonkMin = Number(((startSec + t) / 60).toFixed(1));
        timeToBonkFromEndMin = Number((t / 60).toFixed(1));
        limiting =
          simState.A < BONK_THRESHOLD
            ? "aerobic"
            : simState.G < BONK_THRESHOLD
              ? "glycogen"
              : "cns";
        break;
      }
    }
  } else {
    timeToBonkFromEndMin = 0;
  }

  if (limiting === "none") {
    const lowest = Math.min(minG, minA, minC);
    if (lowest < 85) {
      limiting = lowest === minA ? "aerobic" : lowest === minG ? "glycogen" : "cns";
    }
  }

  const finalReservePct = Number(Math.min(state.G, state.A, state.C).toFixed(1));

  return {
    provenance: "estimated_ode_model",
    predictedBonkMinute: predictedBonkMin,
    timeToBonkFromEndMin,
    minGlycogenPct: Number(minG.toFixed(1)),
    minAerobicPct: Number(minA.toFixed(1)),
    minCnsPct: Number(minC.toFixed(1)),
    finalReservePct,
    limitingSystem: limiting,
    peakIntensityRatio: Number(peakI.toFixed(2)),
    samples,
  };
}
