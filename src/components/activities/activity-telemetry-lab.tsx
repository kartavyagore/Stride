"use client";

import * as React from "react";
import {
  Activity,
  CheckCircle2,
  Copy,
  Dna,
  Flame,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  generateZkWorkoutProof,
  verifyZkWorkoutProof,
  type ZkWorkoutProof,
} from "@/features/crypto/zk-merkle-proof";
import { scanKinematicIntegrity } from "@/features/gps/spoof-scanner";
import { simulateBonkOde } from "@/features/science/bonk-ode";
import {
  buildPacingSegmentsFromTrack,
  solveGeneticOptimalPacing,
  type GeneticPacingResult,
} from "@/features/science/genetic-pacing";
import { computeLyapunovExponent } from "@/features/science/lyapunov";
import type { ActivityDetail, UnitSystem } from "@/types/domain";
import { formatDuration, formatPace } from "@/utils/format";

export function ActivityTelemetryLab({
  activity,
  unit = "km",
}: {
  activity: ActivityDetail;
  unit?: UnitSystem;
}) {
  const [gaResult, setGaResult] = React.useState<GeneticPacingResult | null>(null);
  const [gaRunning, setGaRunning] = React.useState(false);
  const [zkProof, setZkProof] = React.useState<ZkWorkoutProof | null>(null);
  const [zkStatus, setZkStatus] = React.useState<string | null>(null);
  const [zkBusy, setZkBusy] = React.useState(false);
  const workerRef = React.useRef<Worker | null>(null);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
    };
  }, []);

  const accepted = React.useMemo(
    () => activity.points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq),
    [activity.points]
  );

  const integrity = React.useMemo(
    () => scanKinematicIntegrity(activity.points, activity.sportType),
    [activity.points, activity.sportType]
  );

  const bonkOde = React.useMemo(() => {
    if (accepted.length < 2) return null;
    const t0 = accepted[0].timestampMs;
    const rows = accepted.map((p, i) => {
      const prev = i > 0 ? accepted[i - 1] : null;
      const dt = prev ? Math.max(0.2, (p.timestampMs - prev.timestampMs) / 1000) : 1;
      const dist =
        prev && p.segmentIndex === prev.segmentIndex
          ? Math.hypot(
              (p.lat - prev.lat) * 111_320,
              (p.lng - prev.lng) * 111_320 * Math.cos((p.lat * Math.PI) / 180)
            )
          : 0;
      const spd = p.speedMps !== null && Number.isFinite(p.speedMps) ? Math.max(0, p.speedMps) : dist / dt;
      const grade =
        prev && p.altitudeM !== null && prev.altitudeM !== null && dist > 4
          ? ((p.altitudeM - prev.altitudeM) / dist) * 100
          : 0;
      return { elapsedSec: Math.max(0, (p.timestampMs - t0) / 1000), speedMps: spd, gradePct: grade };
    });
    const crit =
      activity.sportType === "cycling"
        ? 6.2
        : activity.sportType === "running"
          ? 2.85
          : 1.45;
    const avgSpd = Number.isFinite(activity.avgSpeedMps) ? activity.avgSpeedMps : 0;
    return simulateBonkOde(rows, {
      criticalSpeedMps: Math.max(crit, avgSpd * 0.96),
      maxOutputSamples: 100,
    });
  }, [accepted, activity.sportType, activity.avgSpeedMps]);

  const lyapunov = React.useMemo(() => {
    const speeds = accepted
      .map((p) => p.speedMps)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    return computeLyapunovExponent(speeds, {
      source: "calculated_from_gps_proxy",
      sampleRateHz: 1,
    });
  }, [accepted]);

  const handleRunGa = () => {
    if (accepted.length < 3) {
      toast.error("Need at least 3 GPS points to optimize pacing.");
      return;
    }
    setGaRunning(true);
    const t0 = accepted[0].timestampMs;
    let cumDist = 0;
    const pts = accepted.map((p, i) => {
      if (i > 0 && p.segmentIndex === accepted[i - 1].segmentIndex) {
        const prev = accepted[i - 1];
        cumDist += Math.hypot(
          (p.lat - prev.lat) * 111_320,
          (p.lng - prev.lng) * 111_320 * Math.cos((p.lat * Math.PI) / 180)
        );
      }
      return {
        distanceM: cumDist,
        altitudeM: p.altitudeM,
        elapsedSec: (p.timestampMs - t0) / 1000,
      };
    });
    const segments = buildPacingSegmentsFromTrack(pts, 250);
    if (segments.length === 0) {
      toast.error("Route distance is too short to build pacing segments.");
      setGaRunning(false);
      return;
    }
    const baseSpeed =
      Number.isFinite(activity.avgSpeedMps) && activity.avgSpeedMps > 0
        ? activity.avgSpeedMps
        : 1.4;
    const options = {
      baseFlatSpeedMps: Math.max(0.8, baseSpeed),
      populationSize: 180,
      generations: 60,
      seed: 1337,
    };

    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }

    try {
      const worker = new Worker(
        new URL("@/features/science/genetic-pacing.worker.ts", import.meta.url)
      );
      workerRef.current = worker;
      worker.onmessage = (e) => {
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        if (!mountedRef.current) return;
        if (e.data?.type === "done") {
          setGaResult(e.data.result);
        } else if (e.data?.type === "error") {
          toast.error(e.data.error || "GA solver failed.");
        }
        setGaRunning(false);
      };
      worker.onerror = () => {
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        if (!mountedRef.current) return;
        // Safe synchronous fallback if worker blocked by browser policy
        setGaResult(solveGeneticOptimalPacing(segments, options));
        setGaRunning(false);
      };
      worker.postMessage({ segments, options });
    } catch {
      setGaResult(solveGeneticOptimalPacing(segments, options));
      setGaRunning(false);
    }
  };

  const handleGenerateZk = async () => {
    setZkBusy(true);
    try {
      const t0 = accepted[0]?.timestampMs ?? Date.now();
      const segs = accepted.map((p, i) => {
        const prev = i > 0 ? accepted[i - 1] : null;
        const dist =
          prev && p.segmentIndex === prev.segmentIndex
            ? Math.hypot(
                (p.lat - prev.lat) * 111_320,
                (p.lng - prev.lng) * 111_320 * Math.cos((p.lat * Math.PI) / 180)
              )
            : 0;
        return {
          seq: p.seq,
          timeBucketSec: Math.round((p.timestampMs - t0) / 10000) * 10,
          distDeltaM: dist,
          elevDeltaM:
            prev && p.altitudeM !== null && prev.altitudeM !== null
              ? p.altitudeM - prev.altitudeM
              : 0,
          speedMps:
            p.speedMps !== null && Number.isFinite(p.speedMps) ? Math.max(0, p.speedMps) : 0,
        };
      });
      const proof = await generateZkWorkoutProof({
        sportType: activity.sportType,
        startedAtIso: activity.startedAt,
        distanceMeters: activity.distanceMeters,
        movingTimeSec: activity.movingTimeSec,
        elevationGainM: activity.elevationGainM,
        physicsIntegrityPct: integrity.score,
        segments: segs,
      });
      const verified = await verifyZkWorkoutProof(proof);
      setZkProof(proof);
      setZkStatus(
        verified.valid
          ? `VERIFIED · ${verified.checkedLeaves} Merkle branches passed · 0 coordinates exposed`
          : `FAILED · ${verified.reason}`
      );
      toast.success("Location-hidden ZK Merkle proof generated!");
    } catch {
      toast.error("Could not generate ZK proof.");
    } finally {
      setZkBusy(false);
    }
  };

  const handleCopyProof = async () => {
    if (!zkProof) return;
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      toast.error("Clipboard copy isn't supported in this browser.");
      return;
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(zkProof, null, 2));
      toast.success("ZK proof JSON copied to clipboard (zero GPS coordinates inside).");
    } catch {
      toast.error("Could not copy proof JSON — check clipboard permissions.");
    }
  };

  return (
    <Card className="border-border-strong">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 font-display text-xl uppercase tracking-wide">
            <Zap className="h-5 w-5 text-primary" />
            Deep Telemetry Lab
          </CardTitle>
          <span className="text-[11px] text-muted-foreground">
            0 KB mobile data · computed locally
          </span>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Top Row: Integrity, Lyapunov, Bonk ODE Summary */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-surface p-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                GNSS Integrity
              </span>
              {integrity.status === "NOMINAL" ? (
                <ShieldCheck className="h-4 w-4 text-accent" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-warning" />
              )}
            </div>
            <p className="mt-1 font-display text-2xl font-bold text-white">
              {integrity.score}% · {integrity.status.replace("_", " ")}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {integrity.anomalies.length === 0
                ? "Zero teleport or impossible turn anomalies detected."
                : `${integrity.anomalies.length} anomaly flag(s) · kinematic audit`}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-surface p-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Lyapunov Stability (λmax)
              </span>
              <Activity className="h-4 w-4 text-sky-400" />
            </div>
            <p className="mt-1 font-display text-2xl font-bold text-white">
              {lyapunov.lambdaMax !== null ? lyapunov.lambdaMax.toFixed(3) : "—"}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {lyapunov.status.replace("_", " ")} · GPS pace proxy
            </p>
          </div>

          <div className="rounded-xl border border-border bg-surface p-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Bonk ODE Horizon
              </span>
              <Flame className="h-4 w-4 text-amber-400" />
            </div>
            <p className="mt-1 font-display text-2xl font-bold text-white">
              {bonkOde?.predictedBonkMinute !== null && bonkOde?.predictedBonkMinute !== undefined
                ? `${bonkOde.predictedBonkMinute} min`
                : "> 180 min"}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Est. RK4 · limiter: {bonkOde?.limitingSystem ?? "none"}
            </p>
          </div>
        </div>

        {/* Bonk ODE Chart */}
        {bonkOde && bonkOde.samples.length > 2 && (
          <div className="rounded-xl border border-border bg-surface/70 p-3">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              3-Compartment RK4 Reserve Curve (Glycogen / Aerobic / CNS · Estimated)
            </p>
            <div className="h-40 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={bonkOde.samples}>
                  <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
                  <XAxis dataKey="elapsedSec" hide />
                  <YAxis domain={[0, 100]} stroke="#64748b" fontSize={10} width={30} />
                  <Tooltip contentStyle={{ background: "#0f172a", border: "1px solid #334155", fontSize: 11 }} />
                  <Area type="monotone" dataKey="glycogenPct" name="Glycogen %" stroke="#fbbf24" fill="#fbbf24" fillOpacity={0.12} />
                  <Area type="monotone" dataKey="aerobicPct" name="Aerobic W' %" stroke="#34d399" fill="#34d399" fillOpacity={0.12} />
                  <Area type="monotone" dataKey="cnsPct" name="CNS %" stroke="#38bdf8" fill="#38bdf8" fillOpacity={0.1} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Action Row: GA Pacing Solver & ZK Merkle Proof */}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-2 rounded-xl border border-border bg-surface p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-white">
                <Dna className="h-4 w-4 text-primary" />
                GA Optimal Pacing
              </span>
              <Button size="sm" onClick={handleRunGa} disabled={gaRunning}>
                {gaRunning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {gaRunning ? "Evolving…" : gaResult ? "Re-Run" : "Optimize Splits"}
              </Button>
            </div>
            {gaResult ? (
              <div className="space-y-1.5 text-xs text-muted-foreground">
                <p>
                  Evolved <strong className="text-white">{gaResult.generationsRun} gen</strong> ({gaResult.populationSize} pop) · Optimal:{" "}
                  <strong className="text-accent">{formatDuration(gaResult.optimalTotalTimeSec)}</strong> vs even{" "}
                  <strong className="text-white">{formatDuration(gaResult.evenSpeedTotalTimeSec)}</strong>
                  {gaResult.savedVsEvenSec > 0 ? ` (saves ${gaResult.savedVsEvenSec.toFixed(1)}s)` : ""}
                </p>
                <div className="max-h-28 space-y-1 overflow-y-auto pr-1 text-[11px]">
                  {gaResult.splits.slice(0, 8).map((sp) => (
                    <div key={sp.index} className="flex justify-between rounded bg-card px-2 py-1">
                      <span>
                        Seg {sp.index} ({sp.gradePct >= 0 ? "+" : ""}
                        {sp.gradePct}%)
                      </span>
                      <span className="font-mono text-white">
                        {formatPace(sp.optimalPaceSecPerKm, unit)}/{unit}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                Evolves the mathematically fastest pacing plan across this route&apos;s elevation grades within the same physiological energy budget.
              </p>
            )}
          </div>

          <div className="space-y-2 rounded-xl border border-border bg-surface p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-white">
                <Lock className="h-4 w-4 text-accent" />
                ZK Merkle Proof
              </span>
              <div className="flex gap-1.5">
                {zkProof && (
                  <Button size="sm" variant="secondary" onClick={() => void handleCopyProof()}>
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </Button>
                )}
                <Button size="sm" variant="accent" onClick={() => void handleGenerateZk()} disabled={zkBusy}>
                  {zkBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {zkProof ? "Regenerate" : "Generate"}
                </Button>
              </div>
            </div>
            {zkProof ? (
              <div className="space-y-1 text-[11px]">
                <div className="flex items-center gap-1.5 text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{zkStatus}</span>
                </div>
                <p className="truncate font-mono text-[10px] text-slate-400">
                  Root: {zkProof.merkleRoot}
                </p>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  <Badge variant="default">{zkProof.claims.distanceBandKm}</Badge>
                  <Badge variant="default">{zkProof.claims.dateWindow}</Badge>
                  <Badge variant="accent">Integrity {zkProof.claims.physicsIntegrityPct}%</Badge>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                Generates a salted SHA-256 Merkle commitment proving distance, date, and physics integrity without exposing any GPS coordinates or home address.
              </p>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
