/**
 * Maximum Lyapunov Exponent (λ_max) Stability & Injury-Risk Early Warning Engine.
 * Implements Rosenstein's small-data algorithm over Takens delay-embedded trajectories.
 *
 * - Clean periodic movement (steady stride rhythm): λ_max ≈ 0 or very low.
 * - Rising divergence across workouts: signals neuromuscular fatigue / stability loss.
 */

export type StabilityStatus = "STABLE" | "WATCH" | "ELEVATED_INSTABILITY" | "INSUFFICIENT_DATA";

export interface LyapunovResult {
  lambdaMax: number | null;
  status: StabilityStatus;
  source: "measured_imu_50hz" | "calculated_from_gps_proxy";
  embeddingDim: number;
  delayLag: number;
  sampleCount: number;
  divergenceCurve: Array<{ step: number; meanLogDiv: number }>;
  note: string;
}

/**
 * Estimates optimal delay lag τ using the first local minimum / zero-crossing of autocorrelation.
 */
function estimateDelayLag(series: number[], maxLag = 12): number {
  const n = series.length;
  const mean = series.reduce((s, v) => s + v, 0) / n;
  let denom = 0;
  for (let i = 0; i < n; i++) denom += (series[i] - mean) ** 2;
  if (denom < 1e-9) return 1;

  let prev = 1;
  const upper = Math.min(maxLag, Math.floor(n / 8));
  for (let lag = 1; lag <= upper; lag++) {
    let num = 0;
    for (let i = 0; i < n - lag; i++) {
      num += (series[i] - mean) * (series[i + lag] - mean);
    }
    const r = num / denom;
    if (r <= 0.1 || (lag > 1 && r > prev)) {
      return Math.max(1, lag);
    }
    prev = r;
  }
  return Math.max(1, Math.min(4, upper));
}

/**
 * Computes Rosenstein's short-term maximum Lyapunov exponent λ_max from a scalar time series
 * (IMU vertical acceleration magnitude or GPS speed/pace series).
 */
export function computeLyapunovExponent(
  rawSeries: number[],
  options: {
    source?: "measured_imu_50hz" | "calculated_from_gps_proxy";
    sampleRateHz?: number;
    embeddingDim?: number;
    theilerWindow?: number;
    maxTrackSteps?: number;
    baselineMedian?: number | null;
    baselineIqr?: number | null;
  } = {}
): LyapunovResult {
  const source = options.source ?? "calculated_from_gps_proxy";
  const cleaned = rawSeries.filter((v) => Number.isFinite(v));
  const rawDim = Number.isFinite(options.embeddingDim) ? Math.floor(options.embeddingDim as number) : 3;
  const m = Math.max(2, Math.min(6, rawDim));

  if (cleaned.length < 36) {
    return {
      lambdaMax: null,
      status: "INSUFFICIENT_DATA",
      source,
      embeddingDim: m,
      delayLag: 1,
      sampleCount: cleaned.length,
      divergenceCurve: [],
      note: "Need at least 36 valid samples to estimate dynamic trajectory stability.",
    };
  }

  // Z-score normalize so λ_max is scale-invariant across walking vs running speeds
  const mean = cleaned.reduce((s, v) => s + v, 0) / cleaned.length;
  const std = Math.sqrt(cleaned.reduce((s, v) => s + (v - mean) ** 2, 0) / cleaned.length);
  if (std < 1e-6) {
    return {
      lambdaMax: 0,
      status: "STABLE",
      source,
      embeddingDim: m,
      delayLag: 1,
      sampleCount: cleaned.length,
      divergenceCurve: [],
      note: "Constant trajectory (zero variance).",
    };
  }
  const x = cleaned.map((v) => (v - mean) / std);

  const tau = estimateDelayLag(x);
  const vecCount = x.length - (m - 1) * tau;
  const rawTrack = Number.isFinite(options.maxTrackSteps) ? Math.floor(options.maxTrackSteps as number) : 10;
  const trackSteps = Math.max(5, Math.min(18, rawTrack));
  const usableVecs = vecCount - trackSteps;

  if (usableVecs < 16) {
    return {
      lambdaMax: null,
      status: "INSUFFICIENT_DATA",
      source,
      embeddingDim: m,
      delayLag: tau,
      sampleCount: cleaned.length,
      divergenceCurve: [],
      note: "Time series too short for requested embedding dimension and tracking horizon.",
    };
  }

  // Cap outer loop for instant mobile performance (< 5 ms)
  const stride = Math.max(1, Math.floor(usableVecs / 180));
  const theiler = options.theilerWindow ?? Math.max(3, tau * 2);

  const distSq = (i: number, j: number): number => {
    let sum = 0;
    for (let k = 0; k < m; k++) {
      const d = x[i + k * tau] - x[j + k * tau];
      sum += d * d;
    }
    return sum;
  };

  // Match each embedded vector to its nearest non-adjacent neighbor
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < usableVecs; i += stride) {
    let bestJ = -1;
    let bestD = Infinity;
    for (let j = 0; j < usableVecs; j++) {
      if (Math.abs(i - j) <= theiler) continue;
      const d = distSq(i, j);
      if (d > 1e-10 && d < bestD) {
        bestD = d;
        bestJ = j;
      }
    }
    if (bestJ >= 0) pairs.push([i, bestJ]);
  }

  if (pairs.length < 6) {
    return {
      lambdaMax: null,
      status: "INSUFFICIENT_DATA",
      source,
      embeddingDim: m,
      delayLag: tau,
      sampleCount: cleaned.length,
      divergenceCurve: [],
      note: "Not enough phase-space neighbor pairs after Theiler exclusion.",
    };
  }

  const divergenceCurve: Array<{ step: number; meanLogDiv: number }> = [];
  for (let step = 1; step <= trackSteps; step++) {
    let sumLog = 0;
    let count = 0;
    for (const [i, j] of pairs) {
      const d = Math.sqrt(distSq(i + step, j + step));
      if (d > 1e-8) {
        sumLog += Math.log(d);
        count++;
      }
    }
    if (count > 0) {
      divergenceCurve.push({ step, meanLogDiv: Number((sumLog / count).toFixed(4)) });
    }
  }

  // Ordinary least-squares slope of mean log divergence over initial linear expansion region
  const fitCount = Math.min(divergenceCurve.length, Math.max(4, Math.floor(trackSteps * 0.7)));
  const fitPts = divergenceCurve.slice(0, fitCount);
  if (fitPts.length < 2) {
    return {
      lambdaMax: null,
      status: "INSUFFICIENT_DATA",
      source,
      embeddingDim: m,
      delayLag: tau,
      sampleCount: cleaned.length,
      divergenceCurve,
      note: "Insufficient non-zero trajectory divergence samples to estimate λ_max.",
    };
  }
  const safeRate = Number.isFinite(options.sampleRateHz) ? (options.sampleRateHz as number) : 1;
  const dt = 1 / Math.max(0.05, safeRate);
  const xs = fitPts.map((p) => p.step * dt);
  const ys = fitPts.map((p) => p.meanLogDiv);

  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  const lambdaRaw = den > 1e-9 ? num / den : 0;
  // Softly normalize into readable positive-or-near-zero exponent range
  const lambdaMax = Number(Math.max(-0.5, Math.min(5.0, lambdaRaw)).toFixed(4));

  let status: StabilityStatus = "STABLE";
  let note = "Dynamic gait/pace trajectory sits inside a stable periodic band.";

  if (
    options.baselineMedian !== undefined &&
    options.baselineMedian !== null &&
    Number.isFinite(options.baselineMedian)
  ) {
    const rawIqr = Number.isFinite(options.baselineIqr) ? (options.baselineIqr as number) : 0.12;
    const spread = Math.max(0.05, rawIqr);
    const z = (lambdaMax - options.baselineMedian) / spread;
    if (z > 1.8) {
      status = "ELEVATED_INSTABILITY";
      note = "Trajectory divergence jumped above your personal baseline — consider extra recovery.";
    } else if (z > 0.9) {
      status = "WATCH";
      note = "Slightly elevated stride/pace variability relative to your rolling baseline.";
    }
  } else {
    if (lambdaMax > 0.65) {
      status = "ELEVATED_INSTABILITY";
      note = "High short-term trajectory divergence (irregular pacing or fatigue drift).";
    } else if (lambdaMax > 0.32) {
      status = "WATCH";
      note = "Moderate trajectory divergence — track trend across future sessions.";
    }
  }

  return {
    lambdaMax,
    status,
    source,
    embeddingDim: m,
    delayLag: tau,
    sampleCount: cleaned.length,
    divergenceCurve,
    note,
  };
}
