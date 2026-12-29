/**
 * Dual-Mode GPS Spoofing, Jamming & Multipath Integrity Scanner.
 *
 * Mode 1 (`raw_gnss_l1_l5`): Analyzes real Android `GnssMeasurementsEvent` payloads from
 *   dual-frequency receivers like OnePlus 11R (L1 1575.42 MHz + L5 1176.45 MHz).
 * Mode 2 (`kinematic_proxy`): Analyzes recorded GPS fixes for impossible jumps, centripetal
 *   turn-acceleration violations (`a = v^2 / r`), and accuracy-collapse signatures.
 */

import { haversineDistanceMeters } from "@/features/gps/engine";
import type { GpsPoint, SportType } from "@/types/domain";

export type GnssIntegrityStatus =
  | "NOMINAL"
  | "MULTIPATH_WARN"
  | "INTERFERENCE"
  | "SPOOF_SUSPECTED";

export interface RawGnssSvMeasurement {
  svid: number;
  constellation: "GPS" | "GLONASS" | "GALILEO" | "BEIDOU" | "QZSS" | "OTHER";
  cn0DbHz: number;
  carrierFreqHz?: number | null;
  timeOffsetNanos?: number | null;
  receivedSvTimeNanos?: number | null;
  multipathIndicator?: number | null; // Android 0=unknown, 1=detected, 2=not detected
}

export interface RawGnssEpoch {
  timestampMs: number;
  clockBiasNanos?: number | null;
  isMockLocation?: boolean;
  measurements: RawGnssSvMeasurement[];
}

export interface GnssAnomaly {
  code:
    | "OS_MOCK_LOCATION"
    | "UNIFORM_CN0_SPIKE"
    | "CLOCK_BIAS_JUMP"
    | "L1_L5_DIVERGENCE"
    | "MULTIPATH_HEAVY"
    | "LOW_CN0_JAMMING"
    | "TELEPORT_JUMP"
    | "CENTRIPETAL_IMPOSSIBLE"
    | "ACCURACY_COLLAPSE";
  severity: "info" | "warn" | "critical";
  timestampMs: number;
  detail: string;
}

export interface GnssIntegrityReport {
  score: number; // 0..100
  status: GnssIntegrityStatus;
  mode: "raw_gnss_l1_l5" | "kinematic_proxy";
  anomalies: GnssAnomaly[];
  constellationSummary: {
    totalSv: number;
    l1Count: number;
    l5Count: number;
    constellations: Record<string, number>;
    meanCn0DbHz: number | null;
    cn0StdDbHz: number | null;
  };
}

function isL5Band(freqHz?: number | null): boolean {
  if (!freqHz || !Number.isFinite(freqHz)) return false;
  // L5 / E5a / B2a sit around 1176.45 MHz
  return Math.abs(freqHz - 1_176_450_000) < 15_000_000;
}

function isL1Band(freqHz?: number | null): boolean {
  if (!freqHz || !Number.isFinite(freqHz)) return false;
  return Math.abs(freqHz - 1_575_420_000) < 35_000_000 || Math.abs(freqHz - 1_602_000_000) < 15_000_000;
}

function calcMeanStd(values: number[]): { mean: number; std: number } {
  if (values.length === 0) return { mean: 0, std: 0 };
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return { mean, std: Math.sqrt(variance) };
}

/**
 * Evaluates a live raw GNSS measurement epoch (plus optional previous clock bias for step checks).
 */
export function scanRawGnssEpoch(
  epoch: RawGnssEpoch,
  prevClockBiasNanos?: number | null
): GnssIntegrityReport {
  const anomalies: GnssAnomaly[] = [];
  let score = 100;

  if (epoch.isMockLocation) {
    score -= 75;
    anomalies.push({
      code: "OS_MOCK_LOCATION",
      severity: "critical",
      timestampMs: epoch.timestampMs,
      detail: "Android OS reported mock/simulated location flag.",
    });
  }

  const svs = epoch.measurements.filter((m) => Number.isFinite(m.cn0DbHz));
  const constellations: Record<string, number> = {};
  let l1Count = 0;
  let l5Count = 0;
  let multipathCount = 0;

  // Group L1 vs L5 by satellite key to detect frequency-band divergence (classic single-band spoofer)
  const svBands = new Map<string, { l1?: RawGnssSvMeasurement; l5?: RawGnssSvMeasurement }>();

  for (const sv of svs) {
    constellations[sv.constellation] = (constellations[sv.constellation] ?? 0) + 1;
    const key = `${sv.constellation}:${sv.svid}`;
    const entry = svBands.get(key) ?? {};
    if (isL5Band(sv.carrierFreqHz)) {
      l5Count++;
      entry.l5 = sv;
    } else if (isL1Band(sv.carrierFreqHz)) {
      l1Count++;
      entry.l1 = sv;
    }
    svBands.set(key, entry);
    if (sv.multipathIndicator === 1) multipathCount++;
  }

  const cn0Vals = svs.map((s) => s.cn0DbHz);
  const { mean: meanCn0, std: stdCn0 } = calcMeanStd(cn0Vals);

  // Classic SDR spoofing signature: >= 6 visible satellites ALL locked at suspiciously identical high C/N0
  if (svs.length >= 6 && meanCn0 >= 36 && stdCn0 < 1.8) {
    score -= 48;
    anomalies.push({
      code: "UNIFORM_CN0_SPIKE",
      severity: "critical",
      timestampMs: epoch.timestampMs,
      detail: `Suspiciously uniform C/N0 across ${svs.length} SVs (mean ${meanCn0.toFixed(1)} dB-Hz, σ=${stdCn0.toFixed(2)}).`,
    });
  }

  // Wideband jamming signature: unusually depressed C/N0 across all tracked satellites
  if (svs.length >= 4 && meanCn0 < 19) {
    score -= 28;
    anomalies.push({
      code: "LOW_CN0_JAMMING",
      severity: "warn",
      timestampMs: epoch.timestampMs,
      detail: `Low average signal power (${meanCn0.toFixed(1)} dB-Hz) indicates heavy obstruction or RF interference.`,
    });
  }

  // Receiver clock bias discontinuity (> 150 ns jump between consecutive 1 Hz epochs)
  if (
    typeof epoch.clockBiasNanos === "number" &&
    typeof prevClockBiasNanos === "number" &&
    Number.isFinite(epoch.clockBiasNanos) &&
    Number.isFinite(prevClockBiasNanos)
  ) {
    const jumpNs = Math.abs(epoch.clockBiasNanos - prevClockBiasNanos);
    if (jumpNs > 150) {
      score -= 25;
      anomalies.push({
        code: "CLOCK_BIAS_JUMP",
        severity: "warn",
        timestampMs: epoch.timestampMs,
        detail: `Receiver clock bias stepped by ${jumpNs.toFixed(0)} ns.`,
      });
    }
  }

  // L1 vs L5 satellite C/N0 or timing divergence check
  let divergentPairs = 0;
  for (const pair of svBands.values()) {
    if (pair.l1 && pair.l5) {
      if (Math.abs(pair.l1.cn0DbHz - pair.l5.cn0DbHz) > 18) {
        divergentPairs++;
      } else if (
        typeof pair.l1.receivedSvTimeNanos === "number" &&
        typeof pair.l5.receivedSvTimeNanos === "number" &&
        Math.abs(pair.l1.receivedSvTimeNanos - pair.l5.receivedSvTimeNanos) > 250
      ) {
        divergentPairs++;
      }
    }
  }
  if (divergentPairs >= 2) {
    score -= 32;
    anomalies.push({
      code: "L1_L5_DIVERGENCE",
      severity: "critical",
      timestampMs: epoch.timestampMs,
      detail: `${divergentPairs} dual-frequency satellites showed abnormal L1↔L5 divergence.`,
    });
  }

  // Multipath reflection check
  if (svs.length >= 4 && multipathCount / svs.length >= 0.4) {
    score -= 14;
    anomalies.push({
      code: "MULTIPATH_HEAVY",
      severity: "info",
      timestampMs: epoch.timestampMs,
      detail: `${multipathCount}/${svs.length} satellites flagged building multipath reflections.`,
    });
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const hasCritical = anomalies.some((a) => a.severity === "critical");
  const status: GnssIntegrityStatus =
    score < 50 || hasCritical
      ? "SPOOF_SUSPECTED"
      : score < 76
        ? "INTERFERENCE"
        : multipathCount > 0
          ? "MULTIPATH_WARN"
          : "NOMINAL";

  return {
    score,
    status,
    mode: "raw_gnss_l1_l5",
    anomalies,
    constellationSummary: {
      totalSv: svs.length,
      l1Count,
      l5Count,
      constellations,
      meanCn0DbHz: svs.length > 0 ? Number(meanCn0.toFixed(1)) : null,
      cn0StdDbHz: svs.length > 0 ? Number(stdCn0.toFixed(2)) : null,
    },
  };
}

/**
 * Kinematic physics integrity auditor for completed or web-recorded GPS tracks.
 * Checks teleportation jumps, centripetal turn acceleration `a = v^2 / r`, and accuracy collapses.
 */
export function scanKinematicIntegrity(
  points: GpsPoint[],
  sportType: SportType
): GnssIntegrityReport {
  const maxSpeedMps =
    sportType === "cycling" ? 26 : sportType === "running" ? 10.5 : 5.5;
  const accepted = points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
  const anomalies: GnssAnomaly[] = [];
  let score = 100;
  let poorAccuracyCount = 0;

  for (let i = 0; i < accepted.length; i++) {
    const curr = accepted[i];
    if (curr.accuracyM !== null && curr.accuracyM > 35) poorAccuracyCount++;

    if (i === 0) continue;
    const prev = accepted[i - 1];
    if (curr.segmentIndex !== prev.segmentIndex) continue;

    const dtSec = (curr.timestampMs - prev.timestampMs) / 1000;
    if (dtSec <= 0.2 || dtSec > 25) continue;

    const distM = haversineDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng);
    const instSpeed = distM / dtSec;

    if (instSpeed > maxSpeedMps * 1.35 && distM > 20) {
      score -= 18;
      if (anomalies.length < 15) {
        anomalies.push({
          code: "TELEPORT_JUMP",
          severity: instSpeed > maxSpeedMps * 2.5 ? "critical" : "warn",
          timestampMs: curr.timestampMs,
          detail: `Impossible speed spike ${(instSpeed * 3.6).toFixed(1)} km/h over ${distM.toFixed(0)} m in ${dtSec.toFixed(1)} s.`,
        });
      }
    }

    // Centripetal acceleration check over 3-point turn curvature
    if (i >= 2 && accepted[i - 2].segmentIndex === curr.segmentIndex) {
      const p0 = accepted[i - 2];
      const v1x = (prev.lng - p0.lng) * Math.cos((prev.lat * Math.PI) / 180);
      const v1y = prev.lat - p0.lat;
      const v2x = (curr.lng - prev.lng) * Math.cos((prev.lat * Math.PI) / 180);
      const v2y = curr.lat - prev.lat;
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);
      if (l1 > 1e-6 && l2 > 1e-6 && instSpeed > 3.0) {
        const cosA = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
        const turnRad = Math.acos(cosA);
        const omega = turnRad / dtSec;
        const lateralAccel = instSpeed * omega; // m/s^2
        // Human foot/bicycle max sustained lateral cornering G ~ 11 m/s^2 (~1.1 G)
        if (lateralAccel > 14 && distM > 12) {
          score -= 10;
          if (anomalies.length < 15) {
            anomalies.push({
              code: "CENTRIPETAL_IMPOSSIBLE",
              severity: "warn",
              timestampMs: curr.timestampMs,
              detail: `Lateral turn force ${(lateralAccel / 9.81).toFixed(2)} G exceeds physical ${sportType} limit.`,
            });
          }
        }
      }
    }
  }

  if (accepted.length >= 10 && poorAccuracyCount / accepted.length > 0.35) {
    score -= 16;
    anomalies.push({
      code: "ACCURACY_COLLAPSE",
      severity: "info",
      timestampMs: accepted[0].timestampMs,
      detail: `${Math.round((poorAccuracyCount / accepted.length) * 100)}% of points had >35 m GPS radius.`,
    });
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const hasCritical = anomalies.some((a) => a.severity === "critical");
  const status: GnssIntegrityStatus =
    hasCritical || score < 50
      ? "SPOOF_SUSPECTED"
      : score < 78
        ? "INTERFERENCE"
        : poorAccuracyCount > 0
          ? "MULTIPATH_WARN"
          : "NOMINAL";

  return {
    score,
    status,
    mode: "kinematic_proxy",
    anomalies,
    constellationSummary: {
      totalSv: 0,
      l1Count: 0,
      l5Count: 0,
      constellations: {},
      meanCn0DbHz: null,
      cn0StdDbHz: null,
    },
  };
}
