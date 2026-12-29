"use client";

import * as React from "react";
import {
  Activity,
  Compass,
  Pause,
  Play,
  Radar,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  X,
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { scanKinematicIntegrity } from "@/features/gps/spoof-scanner";
import { computeSolarPosition } from "@/features/maps/solar-terrain";
import { simulateBonkOde } from "@/features/science/bonk-ode";
import type { ActivityDetail, UnitSystem } from "@/types/domain";
import {
  formatDistance,
  formatDuration,
  formatElevation,
  formatPace,
  formatSpeed,
} from "@/utils/format";

function msTimestamp(sec: number): string {
  const whole = Math.max(0, sec);
  const mins = Math.floor(whole / 60);
  const secs = Math.floor(whole % 60);
  const ms = Math.floor((whole - Math.floor(whole)) * 1000);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

export function PitWallConsole({
  activity,
  unit = "km",
  open,
  onClose,
  onOpenSdf,
  onOpenFlyover,
}: {
  activity: ActivityDetail;
  unit?: UnitSystem;
  open: boolean;
  onClose: () => void;
  onOpenSdf?: () => void;
  onOpenFlyover?: () => void;
}) {
  const [playing, setPlaying] = React.useState(true);
  const [speedMult, setSpeedMult] = React.useState<1 | 2 | 4 | 10 | 20>(4);
  const [cursorIdx, setCursorIdx] = React.useState(0);

  const accepted = React.useMemo(
    () => activity.points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq),
    [activity.points]
  );

  // Build synchronized telemetry timeline with lateral/longitudinal G-force proxy
  const timeline = React.useMemo(() => {
    if (accepted.length === 0) return [];
    const t0 = accepted[0].timestampMs;
    const rows: Array<{
      i: number;
      elapsedSec: number;
      speedMps: number;
      paceSecPerKm: number | null;
      altM: number;
      gradePct: number;
      latG: number;
      longG: number;
      lat: number;
      lng: number;
      distCumM: number;
    }> = [];
    let cumDist = 0;
    for (let i = 0; i < accepted.length; i++) {
      const p = accepted[i];
      const prev = i > 0 ? accepted[i - 1] : null;
      const dt = prev ? Math.max(0.2, (p.timestampMs - prev.timestampMs) / 1000) : 1;
      const dLatM = prev ? (p.lat - prev.lat) * 111_320 : 0;
      const dLngM = prev
        ? (p.lng - prev.lng) * 111_320 * Math.cos((p.lat * Math.PI) / 180)
        : 0;
      const stepDist = prev && p.segmentIndex === prev.segmentIndex ? Math.hypot(dLatM, dLngM) : 0;
      cumDist += stepDist;
      const spd = p.speedMps !== null && Number.isFinite(p.speedMps) ? p.speedMps : stepDist / dt;
      const prevSpd = prev ? rows[i - 1].speedMps : spd;
      const longG = Math.max(-1.2, Math.min(1.2, (spd - prevSpd) / dt / 9.81));

      let latG = 0;
      if (i >= 2 && accepted[i - 1].headingDeg !== null && p.headingDeg !== null) {
        const diff = (((p.headingDeg - (accepted[i - 1].headingDeg ?? 0)) + 540) % 360) - 180;
        const omega = ((diff * Math.PI) / 180) / dt;
        latG = Math.max(-1.2, Math.min(1.2, (spd * omega) / 9.81));
      }

      const gradePct =
        prev && p.altitudeM !== null && prev.altitudeM !== null && stepDist > 4
          ? Math.max(-20, Math.min(20, ((p.altitudeM - prev.altitudeM) / stepDist) * 100))
          : 0;

      rows.push({
        i,
        elapsedSec: Math.max(0, (p.timestampMs - t0) / 1000),
        speedMps: Number(spd.toFixed(2)),
        paceSecPerKm: spd > 0.3 ? Math.round(1000 / spd) : null,
        altM: Number((p.altitudeM ?? 0).toFixed(1)),
        gradePct: Number(gradePct.toFixed(1)),
        latG: Number(latG.toFixed(2)),
        longG: Number(longG.toFixed(2)),
        lat: p.lat,
        lng: p.lng,
        distCumM: cumDist,
      });
    }
    return rows;
  }, [accepted]);

  const bonkSummary = React.useMemo(() => {
    const crit =
      activity.sportType === "cycling"
        ? 6.2
        : activity.sportType === "running"
          ? 2.85
          : 1.45;
    const avgSpd = Number.isFinite(activity.avgSpeedMps) ? activity.avgSpeedMps : 0;
    return simulateBonkOde(
      timeline.map((t) => ({ elapsedSec: t.elapsedSec, speedMps: t.speedMps, gradePct: t.gradePct })),
      { criticalSpeedMps: Math.max(crit, avgSpd * 0.96), maxOutputSamples: 140 }
    );
  }, [timeline, activity.sportType, activity.avgSpeedMps]);

  const integrity = React.useMemo(
    () => scanKinematicIntegrity(activity.points, activity.sportType),
    [activity.points, activity.sportType]
  );

  // Build chronological tactical mission log
  const missionLogs = React.useMemo(() => {
    const logs: Array<{ t: number; tag: string; msg: string; level: "info" | "warn" | "ok" }> = [
      { t: 0, tag: "ACQ_LOCK", msg: `Session started · ${activity.sportType.toUpperCase()} · ${accepted.length} samples`, level: "ok" },
    ];
    for (const sp of activity.splits) {
      const splitTag = unit === "mi" ? `S-${sp.splitNumber}` : `KM-${sp.splitNumber}`;
      const elevStr = `${sp.elevationDeltaM >= 0 ? "+" : ""}${formatElevation(sp.elevationDeltaM, unit)}`;
      logs.push({
        t: sp.elapsedTimeSec,
        tag: `SPLIT_${sp.splitNumber}`,
        msg: `${splitTag} locked · ${formatPace(sp.avgPaceSecPerKm, unit)}/${unit} · Δelev ${elevStr}`,
        level: "info",
      });
    }
    for (const an of integrity.anomalies.slice(0, 6)) {
      const rel = accepted.length > 0 ? Math.max(0, (an.timestampMs - accepted[0].timestampMs) / 1000) : 0;
      logs.push({ t: rel, tag: an.code, msg: an.detail, level: "warn" });
    }
    if (bonkSummary.predictedBonkMinute !== null) {
      logs.push({
        t: Math.max(0, activity.elapsedTimeSec * 0.5),
        tag: "ODE_WARN",
        msg: `Est. bonk horizon ${bonkSummary.predictedBonkMinute} min (${bonkSummary.limitingSystem.toUpperCase()})`,
        level: "warn",
      });
    }
    return logs.sort((a, b) => a.t - b.t);
  }, [activity, accepted, integrity, bonkSummary, unit]);

  // Playback timer loop
  React.useEffect(() => {
    if (!open || !playing || timeline.length < 2) return;
    const stepMs = Math.max(25, Math.round(250 / speedMult));
    const timer = window.setInterval(() => {
      setCursorIdx((prev) => (prev + 1 >= timeline.length ? timeline.length - 1 : prev + 1));
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [open, playing, speedMult, timeline.length]);

  React.useEffect(() => {
    if (open && playing && timeline.length >= 2 && cursorIdx >= timeline.length - 1) {
      setPlaying(false);
    }
  }, [open, playing, cursorIdx, timeline.length]);

  React.useEffect(() => {
    if (open) {
      setCursorIdx(0);
      setPlaying(timeline.length >= 2);
    }
  }, [open, activity.id, timeline.length]);

  React.useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const curr = timeline.length > 0 ? timeline[Math.min(cursorIdx, timeline.length - 1)] : null;
  const currElapsed = curr?.elapsedSec ?? 0;
  const startedMs = Date.parse(activity.startedAt);
  const solar =
    curr && Number.isFinite(startedMs)
      ? computeSolarPosition(startedMs + currElapsed * 1000, curr.lat, curr.lng)
      : null;

  // Match nearest Bonk ODE reserve snapshot
  const odeSamples = Array.isArray(bonkSummary?.samples) ? bonkSummary.samples : [];
  const odeNow =
    odeSamples.find((s) => s.elapsedSec >= currElapsed) ??
    (odeSamples.length > 0 ? odeSamples[odeSamples.length - 1] : null);

  // Clamp Kamm's Circle indicator dot inside the r=96 ring (max visual radius 86)
  const rawGx = (curr?.latG ?? 0) * 72;
  const rawGy = -(curr?.longG ?? 0) * 72;
  const gMag = Math.hypot(rawGx, rawGy);
  const gScale = gMag > 86 ? 86 / gMag : 1;
  const gDotX = rawGx * gScale;
  const gDotY = rawGy * gScale;

  const chartSlice = timeline.slice(Math.max(0, cursorIdx - 60), cursorIdx + 1);
  const visibleLogs = missionLogs.filter((l) => l.t <= currElapsed + 0.5).slice(-6).reverse();

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[#030712] font-mono text-slate-100"
      role="dialog"
      aria-modal="true"
      aria-label="NASA F1 Pit-Wall Telemetry Console"
    >
      {/* Top Telemetry Header */}
      <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#050b16]/95 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-primary/40 bg-primary/15 text-primary">
            <Radar className="h-4 w-4" />
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
              STRIDE PIT-WALL · MISSION TELEMETRY
            </p>
            <h2 className="text-sm font-bold uppercase tracking-wide text-white">
              {activity.title} · T+{msTimestamp(currElapsed)}
            </h2>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenFlyover && (
            <Button size="sm" variant="secondary" onClick={onOpenFlyover}>
              3D Flyover
            </Button>
          )}
          {onOpenSdf && (
            <Button size="sm" variant="secondary" onClick={onOpenSdf}>
              <Sparkles className="h-3.5 w-3.5" />
              SDF Obsidian
            </Button>
          )}
          <Button size="icon" variant="secondary" onClick={onClose} aria-label="Close Pit-Wall">
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Main Cockpit Grid */}
      <div className="mx-auto grid w-full max-w-7xl flex-1 gap-3 p-4 lg:grid-cols-12">
        {/* Top KPI Strip */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:col-span-12">
          <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3">
            <p className="text-[9px] uppercase tracking-widest text-slate-500">DISTANCE</p>
            <p className="text-xl font-bold text-white">
              {formatDistance(curr?.distCumM ?? 0, unit)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3">
            <p className="text-[9px] uppercase tracking-widest text-slate-500">VELOCITY / PACE</p>
            <p className="text-xl font-bold text-accent">
              {curr ? formatPace(curr.paceSecPerKm, unit) : "--:--"}
            </p>
            <p className="text-[10px] text-slate-400">{curr ? formatSpeed(curr.speedMps, unit) : "0 km/h"}</p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3">
            <p className="text-[9px] uppercase tracking-widest text-slate-500">SLOPE / ALT</p>
            <p className="text-xl font-bold text-sky-300">
              {curr ? `${curr.gradePct >= 0 ? "+" : ""}${curr.gradePct}%` : "0%"}
            </p>
            <p className="text-[10px] text-slate-400">
              {curr ? formatElevation(curr.altM, unit) : "—"}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3">
            <p className="text-[9px] uppercase tracking-widest text-slate-500">GNSS INTEGRITY</p>
            <div className="mt-0.5 flex items-center gap-1.5">
              {integrity.status === "NOMINAL" ? (
                <ShieldCheck className="h-4 w-4 text-accent" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-warning" />
              )}
              <span className="text-lg font-bold text-white">{integrity.score}%</span>
            </div>
            <p className="text-[10px] text-slate-400">{integrity.status}</p>
          </div>
        </div>

        {/* Oscilloscope Waveform (Speed & Elevation) */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3 lg:col-span-8">
          <div className="mb-2 flex items-center justify-between text-[10px] uppercase tracking-widest text-slate-400">
            <span className="flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5 text-primary" />
              Live Telemetry Oscilloscope (Scrolling 60-sample window)
            </span>
            <span>CALCULATED</span>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartSlice}>
                <CartesianGrid stroke="#1e293b" strokeDasharray="2 4" />
                <XAxis dataKey="elapsedSec" hide />
                <YAxis stroke="#64748b" fontSize={10} width={34} />
                <Tooltip
                  contentStyle={{ background: "#020617", border: "1px solid #334155", fontSize: 11 }}
                />
                <Area
                  type="monotone"
                  dataKey="speedMps"
                  name="Speed (m/s)"
                  stroke="#F97316"
                  fill="#F97316"
                  fillOpacity={0.18}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="altM"
                  name="Alt (m)"
                  stroke="#38BDF8"
                  fill="#38BDF8"
                  fillOpacity={0.08}
                  strokeWidth={1.5}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Kamm's Circle G-Force Meter */}
        <div className="flex flex-col items-center justify-between rounded-xl border border-slate-800 bg-slate-950/90 p-3 lg:col-span-4">
          <div className="flex w-full items-center justify-between text-[10px] uppercase tracking-widest text-slate-400">
            <span className="flex items-center gap-1.5">
              <Compass className="h-3.5 w-3.5 text-sky-400" />
              G-Force Circle (Est.)
            </span>
            <span>±1.0 G</span>
          </div>
          <svg viewBox="-120 -120 240 240" className="my-2 h-40 w-40">
            <circle cx={0} cy={0} r={96} fill="#020617" stroke="#1e293b" strokeWidth={1.5} />
            <circle cx={0} cy={0} r={64} fill="none" stroke="#1e293b" strokeDasharray="3 3" />
            <circle cx={0} cy={0} r={32} fill="none" stroke="#1e293b" strokeDasharray="3 3" />
            <line x1={-96} y1={0} x2={96} y2={0} stroke="#1e293b" />
            <line x1={0} y1={-96} x2={0} y2={96} stroke="#1e293b" />
            <circle cx={gDotX} cy={gDotY} r={8} fill="#F97316" />
          </svg>
          <p className="text-[10px] text-slate-400">
            LAT {curr?.latG.toFixed(2) ?? "0.00"}G · LONG {curr?.longG.toFixed(2) ?? "0.00"}G
          </p>
        </div>

        {/* 3-Compartment Bonk ODE Reserves + Solar Vector */}
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/90 p-3 lg:col-span-5">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-widest text-slate-400">
            <span>Bonk ODE Reserves (Estimated)</span>
            <Badge variant="warning">
              {bonkSummary.predictedBonkMinute !== null
                ? `Bonk @ ${bonkSummary.predictedBonkMinute}m`
                : "No Bonk <3h"}
            </Badge>
          </div>
          {([
            ["Glycogen (G)", odeNow?.glycogenPct ?? 100, "bg-amber-400"],
            ["Aerobic W' (A)", odeNow?.aerobicPct ?? 100, "bg-emerald-400"],
            ["CNS Drive (C)", odeNow?.cnsPct ?? 100, "bg-sky-400"],
          ] as const).map(([label, pct, cls]) => (
            <div key={label} className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-300">{label}</span>
                <span className="font-bold text-white">{pct.toFixed(1)}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div className={`h-full transition-all ${cls}`} style={{ width: `${Math.max(2, Math.min(100, pct))}%` }} />
              </div>
            </div>
          ))}

          {solar && (
            <div className="mt-2 flex items-center justify-between rounded-lg border border-slate-800 bg-black/50 px-2.5 py-2 text-[10px]">
              <span className="flex items-center gap-1.5 text-amber-300">
                <Sun className="h-3.5 w-3.5" />
                SUN {solar.phase.toUpperCase()}
              </span>
              <span className="text-slate-300">
                EL {solar.elevationDeg.toFixed(1)}° · AZ {solar.azimuthDeg.toFixed(0)}°
              </span>
            </div>
          )}
        </div>

        {/* Millisecond Tactical Event Feed */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3 lg:col-span-7">
          <div className="mb-2 flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-slate-400">
            <Terminal className="h-3.5 w-3.5 text-accent" />
            Mission Control Event Feed
          </div>
          <div className="space-y-1.5 text-[11px]">
            {visibleLogs.length === 0 ? (
              <p className="text-slate-500">Awaiting events…</p>
            ) : (
              visibleLogs.map((l, idx) => (
                <div
                  key={`${l.tag}-${idx}`}
                  className="flex items-start gap-2 rounded-lg border border-slate-800/80 bg-black/40 px-2.5 py-1.5"
                >
                  <span className="shrink-0 text-slate-500">[{msTimestamp(l.t)}]</span>
                  <span
                    className={`shrink-0 font-bold ${
                      l.level === "warn" ? "text-amber-400" : l.level === "ok" ? "text-emerald-400" : "text-sky-400"
                    }`}
                  >
                    {l.tag}
                  </span>
                  <span className="text-slate-200">{l.msg}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Bottom Playback Scrubber */}
      <div className="sticky bottom-0 z-20 border-t border-slate-800 bg-[#050b16]/95 px-3 py-3 backdrop-blur-md sm:px-4">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-3">
          <div className="flex items-center gap-1.5">
            <Button
              size="icon"
              disabled={timeline.length < 2}
              onClick={() => {
                if (cursorIdx >= timeline.length - 1) {
                  setCursorIdx(0);
                  setPlaying(true);
                } else {
                  setPlaying((v) => !v);
                }
              }}
              aria-label={playing ? "Pause playback" : "Play playback"}
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </Button>
            <Button
              size="icon"
              variant="secondary"
              disabled={timeline.length === 0}
              onClick={() => {
                setCursorIdx(0);
                setPlaying(timeline.length >= 2);
              }}
              aria-label="Restart playback"
            >
              <RotateCcw className="h-4 w-4" />
            </Button>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0, timeline.length - 1)}
            value={Math.min(cursorIdx, Math.max(0, timeline.length - 1))}
            disabled={timeline.length < 2}
            onChange={(e) => {
              setPlaying(false);
              setCursorIdx(Number(e.target.value));
            }}
            aria-label="Pit-Wall timeline scrubber"
            className="h-1.5 min-w-[120px] flex-1 cursor-pointer accent-primary disabled:opacity-40"
          />
          <span className="hidden text-[11px] text-slate-400 sm:inline">
            {formatDuration(currElapsed)} / {formatDuration(activity.elapsedTimeSec)}
          </span>
          <div className="ml-auto flex rounded-xl border border-slate-700 bg-black/70 p-0.5 text-[10px] font-bold">
            {([1, 2, 4, 10, 20] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSpeedMult(s)}
                className={`rounded-lg px-2 py-1 ${speedMult === s ? "bg-primary text-white" : "text-slate-300"}`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
