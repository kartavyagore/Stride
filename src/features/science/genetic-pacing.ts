/**
 * Genetic Algorithm Optimal Pacing Solver.
 * Evolves split-by-split pacing strategies across real DEM/altitude gradients and headwind vectors
 * subject to a physiological energy budget (Minetti 5th-order slope polynomial + aerodynamic drag + W' cap).
 *
 * Pure TypeScript, zero dependencies, deterministic when given a seed, 0 KB network traffic.
 */

export interface PacingSegmentInput {
  index: number;
  distanceM: number;
  gradePct: number; // slope grade in percent (e.g., +4.5 = uphill, -3.0 = downhill)
  headwindMps?: number; // positive = headwind against runner, negative = tailwind
  actualSpeedMps?: number;
}

export interface PacingSolverOptions {
  /** Base critical/sustainable flat speed in m/s (e.g. 2.8 m/s for run, 1.35 m/s for walk). */
  baseFlatSpeedMps: number;
  /** Mass in kg for aero/gravity energy cost scaling. */
  bodyMassKg?: number;
  /** Population size per generation. */
  populationSize?: number;
  /** Number of evolutionary generations. */
  generations?: number;
  /** Optional PRNG seed for deterministic runs & tests. */
  seed?: number;
  /** Optional callback for progressive worker updates. */
  onGeneration?: (point: GenerationProgress) => void;
}

export interface GenerationProgress {
  generation: number;
  bestTimeSec: number;
  avgTimeSec: number;
}

export interface OptimalSplitResult {
  index: number;
  distanceM: number;
  gradePct: number;
  headwindMps: number;
  actualSpeedMps: number | null;
  optimalSpeedMps: number;
  optimalPaceSecPerKm: number;
  evenPaceSecPerKm: number;
  timeSec: number;
  energyCostJPerKg: number;
}

export interface GeneticPacingResult {
  provenance: "estimated_physics_optimization";
  totalDistanceM: number;
  budgetEnergyJPerKg: number;
  optimalTotalTimeSec: number;
  evenSpeedTotalTimeSec: number;
  actualTotalTimeSec: number | null;
  savedVsEvenSec: number;
  savedVsActualSec: number | null;
  splits: OptimalSplitResult[];
  generationCurve: GenerationProgress[];
  generationsRun: number;
  populationSize: number;
}

/**
 * Minetti et al. (2002) 5th-order energy cost polynomial for walking/running on slopes.
 * Returns metabolic cost in J / (kg * m) for gradient i = rise / run (-0.45..+0.45).
 */
export function minettiCostJPerKgM(gradeFraction: number): number {
  const i = Math.max(-0.4, Math.min(0.4, gradeFraction));
  const raw =
    155.4 * i ** 5 -
    30.4 * i ** 4 -
    43.3 * i ** 3 +
    46.3 * i ** 2 +
    19.5 * i +
    3.6;
  // Clamp to sensible physiological minimum on very steep descents
  return Math.max(1.3, raw);
}

/**
 * Aerodynamic drag contribution per meter divided by body mass: 0.5 * rho * CdA * v_rel^2 * sign / m
 */
function aeroCostJPerKgM(speedMps: number, headwindMps: number, massKg: number): number {
  const rho = 1.18; // sea-level warm air density kg/m^3
  const cda = 0.24; // upright human effective drag area m^2
  const safeSpeed = Number.isFinite(speedMps) ? Math.max(0, speedMps) : 0;
  const safeWind = Number.isFinite(headwindMps) ? Math.max(-20, Math.min(20, headwindMps)) : 0;
  const vRel = safeSpeed + safeWind;
  const dragForce = 0.5 * rho * cda * vRel * Math.abs(vRel);
  const efficiency = 0.24;
  // Against a headwind (dragForce > 0), muscles pay 1/efficiency metabolic cost per Joule.
  // With a tailwind (dragForce < 0), muscles do NOT regenerate ATP at 1/efficiency — cap
  // mechanical tailwind assistance at 1x work saved and max 1.5 J/(kg*m).
  if (dragForce >= 0) {
    return (dragForce / Math.max(35, massKg)) / efficiency;
  }
  return Math.max(-1.5, dragForce / Math.max(35, massKg));
}

function segmentEnergyJPerKg(
  speedMps: number,
  seg: PacingSegmentInput,
  baseFlatSpeedMps: number,
  massKg: number
): number {
  const safeGrade = Number.isFinite(seg.gradePct) ? seg.gradePct : 0;
  const slopeCost = minettiCostJPerKgM(safeGrade / 100);
  const aero = aeroCostJPerKgM(speedMps, seg.headwindMps ?? 0, massKg);
  // Nonlinear physiological penalty above sustainable base speed (models anaerobic W' inefficiency)
  const ratio = speedMps / Math.max(0.4, baseFlatSpeedMps);
  const anaerobicFactor = ratio > 1 ? 1 + 0.55 * (ratio - 1) ** 2 : 1;
  return Math.max(1.0, (slopeCost + aero) * anaerobicFactor) * seg.distanceM;
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Solves for the mathematically fastest split-by-split pacing vector within the same
 * total physiological energy budget as even-speed execution on the given terrain/wind profile.
 */
export function solveGeneticOptimalPacing(
  segments: PacingSegmentInput[],
  options: PacingSolverOptions
): GeneticPacingResult {
  const valid = segments
    .filter((s) => Number.isFinite(s.distanceM) && s.distanceM > 0)
    .map((s) => ({
      ...s,
      gradePct: Number.isFinite(s.gradePct) ? Math.max(-40, Math.min(40, s.gradePct)) : 0,
      headwindMps: Number.isFinite(s.headwindMps) ? Math.max(-20, Math.min(20, s.headwindMps!)) : 0,
      actualSpeedMps:
        typeof s.actualSpeedMps === "number" && Number.isFinite(s.actualSpeedMps) && s.actualSpeedMps > 0
          ? s.actualSpeedMps
          : undefined,
    }));
  const baseSpeed = Math.max(0.5, Number.isFinite(options.baseFlatSpeedMps) ? options.baseFlatSpeedMps : 2.5);
  const rawMass = Number.isFinite(options.bodyMassKg) ? (options.bodyMassKg as number) : 70;
  const massKg = Math.max(35, Math.min(180, rawMass));
  const rawPop = Number.isFinite(options.populationSize) ? Math.floor(options.populationSize as number) : 200;
  const popSize = Math.max(40, Math.min(500, rawPop));
  const rawGen = Number.isFinite(options.generations) ? Math.floor(options.generations as number) : 65;
  const generations = Math.max(10, Math.min(150, rawGen));
  const seed = Number.isFinite(options.seed) ? (options.seed as number) : 42_1337;
  const rng = createMulberry32(seed);

  if (valid.length === 0) {
    return {
      provenance: "estimated_physics_optimization",
      totalDistanceM: 0,
      budgetEnergyJPerKg: 0,
      optimalTotalTimeSec: 0,
      evenSpeedTotalTimeSec: 0,
      actualTotalTimeSec: null,
      savedVsEvenSec: 0,
      savedVsActualSec: null,
      splits: [],
      generationCurve: [],
      generationsRun: 0,
      populationSize: popSize,
    };
  }

  const totalDistanceM = valid.reduce((s, seg) => s + seg.distanceM, 0);
  const minSpeed = baseSpeed * 0.52;
  const maxSpeed = baseSpeed * 1.42;

  // Baseline energy budget = running/walking the exact route at constant `baseSpeed`
  const budgetEnergyJPerKg = valid.reduce(
    (s, seg) => s + segmentEnergyJPerKg(baseSpeed, seg, baseSpeed, massKg),
    0
  );
  const evenSpeedTotalTimeSec = totalDistanceM / baseSpeed;

  const hasAllActual = valid.every((s) => typeof s.actualSpeedMps === "number" && s.actualSpeedMps > 0.25);
  const actualTotalTimeSec = hasAllActual
    ? valid.reduce((s, seg) => s + seg.distanceM / seg.actualSpeedMps!, 0)
    : null;

  // Evaluate candidate genome (speed per segment) -> penalized finish time (lower is better)
  const evaluate = (genome: Float64Array): { fitness: number; timeSec: number; energy: number } => {
    let timeSec = 0;
    let energy = 0;
    let surgePenalty = 0;

    for (let i = 0; i < valid.length; i++) {
      const v = genome[i];
      const seg = valid[i];
      timeSec += seg.distanceM / v;
      energy += segmentEnergyJPerKg(v, seg, baseSpeed, massKg);
      if (i > 0) {
        // Gentle smoothness penalty prevents unrealistic yo-yo pacing spikes
        const dv = Math.abs(v - genome[i - 1]) / baseSpeed;
        surgePenalty += dv * dv * 0.6;
      }
    }

    const overBudget = Math.max(0, energy - budgetEnergyJPerKg) / Math.max(1, budgetEnergyJPerKg);
    const penalty = overBudget > 0 ? overBudget * evenSpeedTotalTimeSec * 4.2 + overBudget * overBudget * 1200 : 0;
    return { fitness: timeSec + penalty + surgePenalty, timeSec, energy };
  };

  // Rescale a genome downward gently if wildly over budget (keeps feasible population rich)
  const repair = (genome: Float64Array) => {
    let energy = 0;
    for (let i = 0; i < valid.length; i++) {
      genome[i] = Math.max(minSpeed, Math.min(maxSpeed, genome[i]));
      energy += segmentEnergyJPerKg(genome[i], valid[i], baseSpeed, massKg);
    }
    if (energy > budgetEnergyJPerKg * 1.02) {
      const scale = Math.max(0.75, Math.sqrt(budgetEnergyJPerKg / energy));
      for (let i = 0; i < valid.length; i++) {
        genome[i] = Math.max(minSpeed, Math.min(maxSpeed, genome[i] * scale));
      }
    }
  };

  // Initialize population with physics-informed heuristics + random diversity
  let population: Float64Array[] = [];
  for (let p = 0; p < popSize; p++) {
    const g = new Float64Array(valid.length);
    for (let i = 0; i < valid.length; i++) {
      const gradeBias = -valid[i].gradePct * 0.025;
      const windBias = -(valid[i].headwindMps ?? 0) * 0.018;
      const noise = p === 0 ? 0 : (rng() - 0.5) * 0.45;
      g[i] = baseSpeed * (1 + gradeBias + windBias + noise);
    }
    repair(g);
    population.push(g);
  }

  let bestGenome = new Float64Array(population[0]);
  let bestEval = evaluate(bestGenome);
  const generationCurve: GenerationProgress[] = [];
  const eliteCount = Math.max(2, Math.floor(popSize * 0.1));

  const gaussianNoise = () => {
    const u1 = Math.max(1e-7, rng());
    const u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  for (let gen = 0; gen < generations; gen++) {
    const scored = population.map((genome) => ({ genome, ...evaluate(genome) }));
    scored.sort((a, b) => a.fitness - b.fitness);

    if (scored[0].fitness < bestEval.fitness) {
      bestEval = { fitness: scored[0].fitness, timeSec: scored[0].timeSec, energy: scored[0].energy };
      bestGenome = new Float64Array(scored[0].genome);
    }

    const avgTime = scored.reduce((s, x) => s + x.fitness, 0) / scored.length;
    const progress: GenerationProgress = {
      generation: gen + 1,
      bestTimeSec: Number(bestEval.timeSec.toFixed(1)),
      avgTimeSec: Number(avgTime.toFixed(1)),
    };
    generationCurve.push(progress);
    options.onGeneration?.(progress);

    // Next generation: Elitism + tournament selection + blend crossover + decaying mutation
    const nextPop: Float64Array[] = [];
    for (let e = 0; e < eliteCount; e++) {
      nextPop.push(new Float64Array(scored[e].genome));
    }

    const mutationScale = baseSpeed * (0.09 * (1 - gen / generations) + 0.015);
    const pickParent = () => {
      const a = scored[Math.floor(rng() * popSize)];
      const b = scored[Math.floor(rng() * popSize)];
      const c = scored[Math.floor(rng() * popSize)];
      return a.fitness <= b.fitness && a.fitness <= c.fitness
        ? a.genome
        : b.fitness <= c.fitness
          ? b.genome
          : c.genome;
    };

    while (nextPop.length < popSize) {
      const p1 = pickParent();
      const p2 = pickParent();
      const child = new Float64Array(valid.length);
      for (let i = 0; i < valid.length; i++) {
        const alpha = rng();
        let v = p1[i] * alpha + p2[i] * (1 - alpha);
        if (rng() < 0.28) {
          v += gaussianNoise() * mutationScale;
        }
        child[i] = v;
      }
      repair(child);
      nextPop.push(child);
    }
    population = nextPop;
  }

  // Final energy budget normalization so optimal solution never exceeds budget
  let bestEnergy = 0;
  for (let i = 0; i < valid.length; i++) {
    bestEnergy += segmentEnergyJPerKg(bestGenome[i], valid[i], baseSpeed, massKg);
  }
  let guard = 0;
  while (bestEnergy > budgetEnergyJPerKg * 1.002 && guard < 12) {
    const k = Math.max(0.95, Math.sqrt(budgetEnergyJPerKg / bestEnergy));
    bestEnergy = 0;
    for (let i = 0; i < valid.length; i++) {
      bestGenome[i] = Math.max(minSpeed, bestGenome[i] * k);
      bestEnergy += segmentEnergyJPerKg(bestGenome[i], valid[i], baseSpeed, massKg);
    }
    guard++;
  }

  const splits: OptimalSplitResult[] = valid.map((seg, i) => {
    const v = bestGenome[i];
    return {
      index: seg.index,
      distanceM: seg.distanceM,
      gradePct: seg.gradePct,
      headwindMps: seg.headwindMps ?? 0,
      actualSpeedMps: seg.actualSpeedMps ?? null,
      optimalSpeedMps: Number(v.toFixed(3)),
      optimalPaceSecPerKm: Math.round(1000 / Math.max(0.25, v)),
      evenPaceSecPerKm: Math.round(1000 / baseSpeed),
      timeSec: Number((seg.distanceM / Math.max(0.25, v)).toFixed(1)),
      energyCostJPerKg: Number(segmentEnergyJPerKg(v, seg, baseSpeed, massKg).toFixed(1)),
    };
  });

  const optimalTotalTimeSec = splits.reduce((s, sp) => s + sp.timeSec, 0);

  return {
    provenance: "estimated_physics_optimization",
    totalDistanceM,
    budgetEnergyJPerKg: Number(budgetEnergyJPerKg.toFixed(1)),
    optimalTotalTimeSec: Number(optimalTotalTimeSec.toFixed(1)),
    evenSpeedTotalTimeSec: Number(evenSpeedTotalTimeSec.toFixed(1)),
    actualTotalTimeSec: actualTotalTimeSec !== null ? Number(actualTotalTimeSec.toFixed(1)) : null,
    savedVsEvenSec: Number((evenSpeedTotalTimeSec - optimalTotalTimeSec).toFixed(1)),
    savedVsActualSec:
      actualTotalTimeSec !== null
        ? Number((actualTotalTimeSec - optimalTotalTimeSec).toFixed(1))
        : null,
    splits,
    generationCurve,
    generationsRun: generations,
    populationSize: popSize,
  };
}

/**
 * Helper: slices a GPS activity's points into uniform distance segments with smoothed grade.
 */
export function buildPacingSegmentsFromTrack(
  points: Array<{ distanceM: number; altitudeM: number | null; elapsedSec: number }>,
  segmentLengthM = 250
): PacingSegmentInput[] {
  const clean = points
    .filter((p) => Number.isFinite(p.distanceM) && Number.isFinite(p.elapsedSec))
    .sort((a, b) => a.distanceM - b.distanceM);
  if (clean.length < 2) return [];
  const totalDist = clean[clean.length - 1].distanceM - clean[0].distanceM;
  if (!Number.isFinite(totalDist) || totalDist < 100) return [];
  const startDist = clean[0].distanceM;

  const safeSegLen = Number.isFinite(segmentLengthM) ? segmentLengthM : 250;
  const targetLen = Math.max(100, Math.min(1000, safeSegLen));
  const count = Math.max(2, Math.min(40, Math.ceil(totalDist / targetLen)));
  const step = totalDist / count;

  const sampleAt = (distM: number) => {
    let lo = 0;
    let hi = clean.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (clean[mid].distanceM <= distM) lo = mid;
      else hi = mid;
    }
    const a = clean[lo];
    const b = clean[hi];
    const span = Math.max(1e-6, b.distanceM - a.distanceM);
    const t = Math.max(0, Math.min(1, (distM - a.distanceM) / span));
    const aAlt = a.altitudeM !== null && Number.isFinite(a.altitudeM) ? a.altitudeM : null;
    const bAlt = b.altitudeM !== null && Number.isFinite(b.altitudeM) ? b.altitudeM : null;
    const alt = aAlt !== null && bAlt !== null ? aAlt + (bAlt - aAlt) * t : aAlt ?? bAlt ?? 0;
    const elapsed = a.elapsedSec + (b.elapsedSec - a.elapsedSec) * t;
    return { alt, elapsed };
  };

  const segments: PacingSegmentInput[] = [];
  for (let i = 0; i < count; i++) {
    const d0 = startDist + i * step;
    const d1 = Math.min(startDist + totalDist, startDist + (i + 1) * step);
    const len = d1 - d0;
    if (len < 20) continue;
    const s0 = sampleAt(d0);
    const s1 = sampleAt(d1);
    const dt = s1.elapsed - s0.elapsed;
    const rawGrade = ((s1.alt - s0.alt) / len) * 100;
    segments.push({
      index: i + 1,
      distanceM: Number(len.toFixed(1)),
      gradePct: Number(Math.max(-20, Math.min(20, Number.isFinite(rawGrade) ? rawGrade : 0)).toFixed(2)),
      headwindMps: 0,
      actualSpeedMps: dt > 0.5 && Number.isFinite(dt) ? Number((len / dt).toFixed(3)) : undefined,
    });
  }
  return segments;
}
