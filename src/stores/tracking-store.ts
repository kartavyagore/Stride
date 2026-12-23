"use client";

import { create } from "zustand";
import type { GpsPoint, SportType, TrackingSessionSnapshot } from "@/types/domain";
import {
  computeActivityMetrics,
  GPS_GAP_THRESHOLD_SEC,
  MOVING_SPEED_THRESHOLD_MPS,
} from "@/features/gps/engine";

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
  rawMovingSec: number;
  elevationAnchorAltM: number | null;
  elevationAnchorSeg: number | null;
  currentPaceSecPerKm: number | null;
  avgPaceSecPerKm: number | null;
  currentSpeedMps: number;
  elevationGainM: number;
  accuracyM: number | null;
  filteredCount: number;
  unsyncedCount: number;
  localWriteVersion: number;
  isOnline: boolean;
  syncStatus: "idle" | "syncing" | "synced" | "error";
  syncError: string | null;
  interruptionEvents: TrackingSessionSnapshot["interruptionEvents"];
  visibilityHiddenWarning: boolean;

  setSportType: (sport: SportType) => void;
  setOnline: (online: boolean) => void;
  setGpsStatus: (status: GpsSignalStatus, error?: string | null) => void;
  setSyncState: (
    state: "idle" | "syncing" | "synced" | "error",
    unsyncedCount: number,
    error?: string | null,
    expectedWriteVersion?: number
  ) => void;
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
  rawMovingSec: 0,
  elevationAnchorAltM: null as number | null,
  elevationAnchorSeg: null as number | null,
  currentPaceSecPerKm: null as number | null,
  avgPaceSecPerKm: null as number | null,
  currentSpeedMps: 0,
  elevationGainM: 0,
  accuracyM: null as number | null,
  filteredCount: 0,
  unsyncedCount: 0,
  localWriteVersion: 0,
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
  setSyncState: (syncStatus, unsyncedCount, syncError = null, expectedWriteVersion) => {
    const s = get();
    // Preserve count of any new GPS points appended while an async sync was in flight
    const concurrentWrites =
      expectedWriteVersion !== undefined
        ? Math.max(0, s.localWriteVersion - expectedWriteVersion)
        : 0;
    set({
      syncStatus,
      unsyncedCount: Math.max(0, unsyncedCount + concurrentWrites),
      syncError,
    });
  },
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

    // Incremental O(1) live metrics updates (avoids O(N^2) full recompute on every 1 Hz tick)
    let nextRawMovingSec = s.rawMovingSec;
    let nextElevGainM = s.elevationGainM;
    let nextAnchorAlt = s.elevationAnchorAltM;
    let nextAnchorSeg = s.elevationAnchorSeg;
    let currentSpeed = s.currentSpeedMps;
    let currentPace = s.currentPaceSecPerKm;

    if (!point.isFilteredOut) {
      const prev = s.lastPoint;
      const sameSeg = prev !== null && prev.segmentIndex === point.segmentIndex;
      const segDt = prev ? Math.max(0, (point.timestampMs - prev.timestampMs) / 1000) : 0;

      if (sameSeg && segDt > 0 && segDt <= GPS_GAP_THRESHOLD_SEC) {
        const segSpeed = distanceDeltaMeters / segDt;
        if (segSpeed >= MOVING_SPEED_THRESHOLD_MPS[s.sportType] && segDt <= 60) {
          nextRawMovingSec += segDt;
        }
      }

      // Live hysteresis elevation gain (3.0m dead-band matching computeElevationMetrics)
      if (point.altitudeM !== null && Number.isFinite(point.altitudeM)) {
        if (nextAnchorAlt === null || nextAnchorSeg !== point.segmentIndex) {
          nextAnchorAlt = point.altitudeM;
          nextAnchorSeg = point.segmentIndex;
        } else {
          const delta = point.altitudeM - nextAnchorAlt;
          if (delta >= 3.0) {
            nextElevGainM = Number((nextElevGainM + delta).toFixed(1));
            nextAnchorAlt = point.altitudeM;
          } else if (delta <= -3.0) {
            nextAnchorAlt = point.altitudeM;
          }
        }
      }

      if (point.speedMps !== null && Number.isFinite(point.speedMps) && point.speedMps >= 0.3) {
        currentSpeed = point.speedMps;
        currentPace = 1000 / point.speedMps;
      } else if (sameSeg && segDt > 0 && segDt <= GPS_GAP_THRESHOLD_SEC && distanceDeltaMeters > 0) {
        const spd = distanceDeltaMeters / segDt;
        currentSpeed = spd;
        currentPace = spd > 0.3 ? 1000 / spd : null;
      } else if (sameSeg && segDt > 0) {
        currentSpeed = 0;
        currentPace = null;
      }
    }

    const roundedMovingSec = Math.round(nextRawMovingSec);
    const avgSpeed = roundedMovingSec > 0 ? nextDistance / roundedMovingSec : 0;
    const avgPace = avgSpeed > 0.15 ? Number((1000 / avgSpeed).toFixed(1)) : null;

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
      movingTimeSec: roundedMovingSec,
      rawMovingSec: nextRawMovingSec,
      elevationGainM: nextElevGainM,
      elevationAnchorAltM: nextAnchorAlt,
      elevationAnchorSeg: nextAnchorSeg,
      avgPaceSecPerKm: avgPace,
      currentSpeedMps: currentSpeed,
      currentPaceSecPerKm: currentPace,
      accuracyM: point.accuracyM,
      filteredCount: nextFiltered,
      unsyncedCount: s.unsyncedCount + 1,
      localWriteVersion: s.localWriteVersion + 1,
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

    // Seed incremental elevation hysteresis anchor from last accepted altitude point
    let anchorAlt: number | null = null;
    let anchorSeg: number | null = null;
    for (const p of accepted) {
      if (p.altitudeM !== null && Number.isFinite(p.altitudeM)) {
        if (anchorAlt === null || anchorSeg !== p.segmentIndex) {
          anchorAlt = p.altitudeM;
          anchorSeg = p.segmentIndex;
        } else if (Math.abs(p.altitudeM - anchorAlt) >= 3.0) {
          anchorAlt = p.altitudeM;
        }
      }
    }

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
      rawMovingSec: metrics.movingTimeSec,
      elevationAnchorAltM: anchorAlt,
      elevationAnchorSeg: anchorSeg,
      avgPaceSecPerKm: metrics.avgPaceSecPerKm,
      currentPaceSecPerKm: null,
      currentSpeedMps: 0,
      elevationGainM: metrics.elevationGainM,
      accuracyM: snapshot.lastAccuracyM,
      filteredCount: metrics.filteredPointCount,
      unsyncedCount: points.filter((p) => !p.synced).length,
      localWriteVersion: 0,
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
