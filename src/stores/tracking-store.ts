"use client";

import { create } from "zustand";
import type { GpsPoint, SportType, TrackingSessionSnapshot } from "@/types/domain";
import { computeActivityMetrics } from "@/features/gps/engine";

export type TrackingUiStatus = "idle" | "acquiring" | "recording" | "paused" | "interrupted" | "finishing";
export type GpsSignalStatus = "unknown" | "searching" | "strong" | "moderate" | "weak" | "denied" | "error";

interface TrackingState {
  sessionId: string | null;
  sportType: SportType;
  status: TrackingUiStatus;
  gpsStatus: GpsSignalStatus;
  gpsError: string | null;
  startedAtMs: number | null;
  accumulatedPausedMs: number;
  pauseStartedAtMs: number | null;
  currentSegmentIndex: number;
  nextSeq: number;
  points: GpsPoint[];
  acceptedCoords: Array<[number, number]>; // [lng, lat] for MapLibre GeoJSON
  lastPoint: GpsPoint | null;
  distanceMeters: number;
  elapsedTimeSec: number;
  activeTimeSec: number;
  pausedTimeSec: number;
  movingTimeSec: number;
  currentPaceSecPerKm: number | null;
  avgPaceSecPerKm: number | null;
  currentSpeedMps: number;
  elevationGainM: number;
  accuracyM: number | null;
  filteredCount: number;
  unsyncedCount: number;
  isOnline: boolean;
  syncStatus: "idle" | "syncing" | "synced" | "error";
  syncError: string | null;
  interruptionEvents: TrackingSessionSnapshot["interruptionEvents"];
  visibilityHiddenWarning: boolean;

  setSportType: (sport: SportType) => void;
  setOnline: (online: boolean) => void;
  setGpsStatus: (status: GpsSignalStatus, error?: string | null) => void;
  setSyncState: (state: "idle" | "syncing" | "synced" | "error", unsyncedCount: number, error?: string | null) => void;
  setVisibilityWarning: (visible: boolean) => void;
  startSession: (sessionId: string, sportType: SportType, nowMs: number) => void;
  pauseSession: (nowMs: number) => void;
  resumeSession: (nowMs: number) => void;
  markInterrupted: (
    nowMs: number,
    reason: "visibility_hidden" | "gps_timeout" | "gps_unavailable" | "page_reload",
    gapDurationSec?: number
  ) => void;
  addPoint: (point: GpsPoint, distanceDeltaMeters: number) => void;
  tickClock: (nowMs: number) => void;
  restoreSnapshot: (snapshot: TrackingSessionSnapshot, points: GpsPoint[]) => void;
  reset: () => void;
  getSnapshot: () => TrackingSessionSnapshot | null;
}

const initialState = {
  sessionId: null,
  sportType: "running" as SportType,
  status: "idle" as TrackingUiStatus,
  gpsStatus: "unknown" as GpsSignalStatus,
  gpsError: null,
  startedAtMs: null,
  accumulatedPausedMs: 0,
  pauseStartedAtMs: null,
  currentSegmentIndex: 0,
  nextSeq: 0,
  points: [] as GpsPoint[],
  acceptedCoords: [] as Array<[number, number]>,
  lastPoint: null as GpsPoint | null,
  distanceMeters: 0,
  elapsedTimeSec: 0,
  activeTimeSec: 0,
  pausedTimeSec: 0,
  movingTimeSec: 0,
  currentPaceSecPerKm: null as number | null,
  avgPaceSecPerKm: null as number | null,
  currentSpeedMps: 0,
  elevationGainM: 0,
  accuracyM: null as number | null,
  filteredCount: 0,
  unsyncedCount: 0,
  isOnline: true,
  syncStatus: "idle" as const,
  syncError: null as string | null,
  interruptionEvents: [] as TrackingSessionSnapshot["interruptionEvents"],
  visibilityHiddenWarning: false,
};

export const useTrackingStore = create<TrackingState>((set, get) => ({
  ...initialState,

  setSportType: (sportType) => set({ sportType }),
  setOnline: (isOnline) => set({ isOnline }),
  setGpsStatus: (gpsStatus, gpsError = null) => set({ gpsStatus, gpsError }),
  setSyncState: (syncStatus, unsyncedCount, syncError = null) =>
    set({ syncStatus, unsyncedCount, syncError }),
  setVisibilityWarning: (visibilityHiddenWarning) => set({ visibilityHiddenWarning }),

  startSession: (sessionId, sportType, nowMs) =>
    set({
      ...initialState,
      sessionId,
      sportType,
      status: "recording",
      gpsStatus: "searching",
      startedAtMs: nowMs,
      isOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
    }),

  pauseSession: (nowMs) => {
    const s = get();
    if (s.status !== "recording" && s.status !== "interrupted") return;
    // Snapshot exact active time the moment Pause is tapped so timer freezes cleanly
    const elapsed = s.startedAtMs ? Math.max(0, Math.floor((nowMs - s.startedAtMs) / 1000)) : s.elapsedTimeSec;
    const totalPausedSec = Math.floor(s.accumulatedPausedMs / 1000);
    const frozenActive = Math.max(0, elapsed - totalPausedSec);
    set({
      status: "paused",
      pauseStartedAtMs: nowMs,
      elapsedTimeSec: elapsed,
      activeTimeSec: frozenActive,
      pausedTimeSec: totalPausedSec,
      currentSpeedMps: 0,
      currentPaceSecPerKm: null,
    });
  },

  resumeSession: (nowMs) => {
    const s = get();
    if (s.status !== "paused" && s.status !== "interrupted") return;
    const extraPaused = s.pauseStartedAtMs ? Math.max(0, nowMs - s.pauseStartedAtMs) : 0;
    const nextAccumPaused = s.accumulatedPausedMs + extraPaused;
    set({
      status: "recording",
      accumulatedPausedMs: nextAccumPaused,
      pausedTimeSec: Math.floor(nextAccumPaused / 1000),
      pauseStartedAtMs: null,
      currentSegmentIndex: s.currentSegmentIndex + 1,
      visibilityHiddenWarning: false,
    });
  },

  markInterrupted: (nowMs, reason, gapDurationSec) => {
    const s = get();
    set({
      status: s.status === "recording" ? "interrupted" : s.status,
      interruptionEvents: [
        ...s.interruptionEvents,
        { atMs: nowMs, reason, gapDurationSec },
      ],
    });
  },

  addPoint: (point, distanceDeltaMeters) => {
    const s = get();
    const nextPoints = [...s.points, point];
    const nextAcceptedCoords = point.isFilteredOut
      ? s.acceptedCoords
      : [...s.acceptedCoords, [point.lng, point.lat] as [number, number]];

    const nextDistance = point.isFilteredOut
      ? s.distanceMeters
      : s.distanceMeters + distanceDeltaMeters;
    const nextFiltered = point.isFilteredOut ? s.filteredCount + 1 : s.filteredCount;

    // Live rolling current pace from last ~25 seconds of accepted points
    let currentSpeed = s.currentSpeedMps;
    let currentPace = s.currentPaceSecPerKm;
    if (!point.isFilteredOut) {
      if (point.speedMps !== null && point.speedMps >= 0.3) {
        currentSpeed = point.speedMps;
        currentPace = 1000 / point.speedMps;
      } else {
        const recent = nextPoints
          .filter((p) => !p.isFilteredOut && p.segmentIndex === point.segmentIndex)
          .slice(-6);
        if (recent.length >= 2) {
          const dt = (recent[recent.length - 1].timestampMs - recent[0].timestampMs) / 1000;
          if (dt >= 2 && distanceDeltaMeters > 0) {
            const lastPrev = recent[recent.length - 2];
            const segDt = (point.timestampMs - lastPrev.timestampMs) / 1000;
            if (segDt > 0) {
              const spd = distanceDeltaMeters / segDt;
              currentSpeed = spd;
              currentPace = spd > 0.3 ? 1000 / spd : null;
            }
          }
        }
      }
    }

    const metrics = computeActivityMetrics(nextPoints, s.sportType, {
      pausedTimeSec: s.accumulatedPausedMs / 1000,
    });

    const gpsStatus: GpsSignalStatus =
      point.accuracyM === null
        ? "moderate"
        : point.accuracyM <= 12
          ? "strong"
          : point.accuracyM <= 30
            ? "moderate"
            : "weak";

    set({
      points: nextPoints,
      acceptedCoords: nextAcceptedCoords,
      lastPoint: point.isFilteredOut ? s.lastPoint : point,
      nextSeq: point.seq + 1,
      distanceMeters: nextDistance,
      movingTimeSec: metrics.movingTimeSec,
      elevationGainM: metrics.elevationGainM,
      avgPaceSecPerKm: metrics.avgPaceSecPerKm,
      currentSpeedMps: currentSpeed,
      currentPaceSecPerKm: currentPace,
      accuracyM: point.accuracyM,
      filteredCount: nextFiltered,
      unsyncedCount: s.unsyncedCount + 1,
      gpsStatus,
      gpsError: null,
    });
  },

  tickClock: (nowMs) => {
    const s = get();
    if (!s.startedAtMs || s.status === "idle" || s.status === "finishing") return;

    const elapsed = Math.max(0, Math.floor((nowMs - s.startedAtMs) / 1000));

    // When paused, FREEZE activeTimeSec and movingTimeSec — only track pausedTimeSec!
    if (s.status === "paused") {
      const pausedMs =
        s.pauseStartedAtMs !== null
          ? s.accumulatedPausedMs + Math.max(0, nowMs - s.pauseStartedAtMs)
          : s.accumulatedPausedMs;
      set({
        elapsedTimeSec: elapsed,
        pausedTimeSec: Math.floor(pausedMs / 1000),
      });
      return;
    }

    const totalPausedSec = Math.floor(s.accumulatedPausedMs / 1000);
    const activeSec = Math.max(0, elapsed - totalPausedSec);
    set({
      elapsedTimeSec: elapsed,
      activeTimeSec: activeSec,
      pausedTimeSec: totalPausedSec,
      // Keep movingTimeSec from actual GPS intervals (do not inflate with wall-clock time while interrupted/stopped)
      movingTimeSec: s.status === "recording" ? s.movingTimeSec : s.movingTimeSec,
    });
  },

  restoreSnapshot: (snapshot, points) => {
    const accepted = points.filter((p) => !p.isFilteredOut);
    const metrics = computeActivityMetrics(points, snapshot.sportType, {
      pausedTimeSec: snapshot.accumulatedPausedMs / 1000,
      wasInterrupted: true,
    });

    set({
      sessionId: snapshot.sessionId,
      sportType: snapshot.sportType,
      status: "paused",
      gpsStatus: "unknown",
      gpsError: null,
      startedAtMs: snapshot.startedAtMs,
      accumulatedPausedMs: snapshot.accumulatedPausedMs,
      pauseStartedAtMs: Date.now(),
      currentSegmentIndex: snapshot.currentSegmentIndex + 1,
      nextSeq: points.length > 0 ? Math.max(...points.map((p) => p.seq)) + 1 : 0,
      points,
      acceptedCoords: accepted.map((p) => [p.lng, p.lat]),
      lastPoint: accepted[accepted.length - 1] ?? null,
      distanceMeters: metrics.distanceMeters,
      elapsedTimeSec: Math.max(0, Math.floor((Date.now() - snapshot.startedAtMs) / 1000)),
      activeTimeSec: Math.max(0, snapshot.elapsedTimeSec - Math.floor(snapshot.accumulatedPausedMs / 1000)),
      pausedTimeSec: Math.floor(snapshot.accumulatedPausedMs / 1000),
      movingTimeSec: metrics.movingTimeSec,
      avgPaceSecPerKm: metrics.avgPaceSecPerKm,
      currentPaceSecPerKm: null,
      currentSpeedMps: 0,
      elevationGainM: metrics.elevationGainM,
      accuracyM: snapshot.lastAccuracyM,
      filteredCount: metrics.filteredPointCount,
      unsyncedCount: points.filter((p) => !p.synced).length,
      interruptionEvents: [
        ...snapshot.interruptionEvents,
        { atMs: Date.now(), reason: "page_reload" },
      ],
      visibilityHiddenWarning: true,
    });
  },

  reset: () => set({ ...initialState, isOnline: typeof navigator !== "undefined" ? navigator.onLine : true }),

  getSnapshot: () => {
    const s = get();
    if (!s.sessionId || !s.startedAtMs) return null;
    return {
      sessionId: s.sessionId,
      sportType: s.sportType,
      status:
        s.status === "recording" || s.status === "paused" || s.status === "interrupted"
          ? s.status
          : "finishing",
      startedAtMs: s.startedAtMs,
      lastActiveAtMs: Date.now(),
      accumulatedPausedMs: s.accumulatedPausedMs,
      pauseStartedAtMs: s.pauseStartedAtMs,
      currentSegmentIndex: s.currentSegmentIndex,
      nextSeq: s.nextSeq,
      pointCount: s.points.length,
      acceptedPointCount: s.points.length - s.filteredCount,
      filteredPointCount: s.filteredCount,
      unsyncedPointCount: s.unsyncedCount,
      distanceMeters: s.distanceMeters,
      movingTimeSec: s.movingTimeSec,
      elapsedTimeSec: s.elapsedTimeSec,
      elevationGainM: s.elevationGainM,
      interruptionEvents: s.interruptionEvents,
      lastAccuracyM: s.accuracyM,
      lastLat: s.lastPoint?.lat ?? null,
      lastLng: s.lastPoint?.lng ?? null,
    };
  },
}));
