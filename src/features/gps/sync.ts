"use client";

import type { SportType, VisibilityLevel } from "@/types/domain";
import {
  countUnsyncedPoints,
  getUnsyncedPoints,
  incrementSyncAttempts,
  markPointsDeadLettered,
  markPointsSynced,
  type LocalGpsPoint,
} from "./db";

export interface SyncBatchResult {
  syncedCount: number;
  remainingCount: number;
  offline: boolean;
  error: string | null;
}

const MAX_SYNC_ATTEMPTS_FOR_400 = 3;

function finiteInRange(val: number | null | undefined, min: number, max: number): number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  if (val < min || val > max) return null;
  return val;
}

function clampFinite(val: number | null | undefined, min: number, max: number): number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  return Math.max(min, Math.min(max, val));
}

function isValidCorePoint(p: LocalGpsPoint): boolean {
  return (
    Boolean(p.clientPointId) &&
    Boolean(p.sessionId) &&
    Number.isInteger(p.seq) &&
    p.seq >= 0 &&
    Number.isFinite(p.timestampMs) &&
    p.timestampMs > 0 &&
    Number.isFinite(p.lat) &&
    p.lat >= -90 &&
    p.lat <= 90 &&
    Number.isFinite(p.lng) &&
    p.lng >= -180 &&
    p.lng <= 180
  );
}

function serializeSanitizedPoint(p: LocalGpsPoint) {
  const hrRaw = finiteInRange(p.heartRate, 30, 240);
  const cadRaw = finiteInRange(p.cadence, 0, 300);
  const heading = clampFinite(p.headingDeg, 0, 360);
  return {
    clientPointId: String(p.clientPointId).slice(0, 120),
    sessionId: String(p.sessionId).slice(0, 120),
    seq: Math.min(500_000, Math.max(0, Math.trunc(p.seq))),
    segmentIndex: Math.min(10_000, Math.max(0, Math.trunc(p.segmentIndex ?? 0))),
    recordedAt:
      p.recordedAt && !Number.isNaN(Date.parse(p.recordedAt))
        ? new Date(Date.parse(p.recordedAt)).toISOString()
        : new Date(p.timestampMs).toISOString(),
    timestampMs: p.timestampMs,
    lat: p.lat,
    lng: p.lng,
    altitudeM: finiteInRange(p.altitudeM, -500, 10_000),
    accuracyM: clampFinite(p.accuracyM, 0, 10_000),
    altitudeAccuracyM: clampFinite(p.altitudeAccuracyM, 0, 10_000),
    speedMps: finiteInRange(p.speedMps, 0, 200),
    headingDeg: heading,
    heartRate: hrRaw !== null ? Math.round(hrRaw) : null,
    cadence: cadRaw !== null ? Math.round(cadRaw) : null,
    isFilteredOut: Boolean(p.isFilteredOut),
    filterReason: p.filterReason ? String(p.filterReason).slice(0, 120) : null,
  };
}

/**
 * Flushes unsynced GPS points for a session to `/api/activities/sync` in safe batches
 * respecting Vercel serverless payload limits (150 points per request).
 * Deduplication is enforced server-side via unique (activity_id, client_point_id).
 */
export async function syncSessionBatch(
  sessionId: string,
  sportType: SportType,
  startedAtIso: string,
  title?: string
): Promise<SyncBatchResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    const remainingCount = await countUnsyncedPoints(sessionId);
    return {
      syncedCount: 0,
      remainingCount,
      offline: true,
      error: "Device is offline. GPS points are safely queued locally.",
    };
  }

  let totalSynced = 0;
  let prevBatchSignature = "";

  while (true) {
    const batch = await getUnsyncedPoints(sessionId, 150);
    if (batch.length === 0) {
      return { syncedCount: totalSynced, remainingCount: 0, offline: false, error: null };
    }

    const batchSignature = `${batch[0].clientPointId}:${batch[batch.length - 1].clientPointId}:${batch.length}`;
    if (batchSignature === prevBatchSignature) {
      const remainingCount = await countUnsyncedPoints(sessionId);
      return {
        syncedCount: totalSynced,
        remainingCount,
        offline: false,
        error: "Sync queue made no forward progress; will retry later.",
      };
    }
    prevBatchSignature = batchSignature;

    // Quarantine irreparably malformed core records before sending so they never poison a batch
    const invalidPoints = batch.filter((p) => !isValidCorePoint(p));
    const validPoints = batch.filter((p) => isValidCorePoint(p));
    if (invalidPoints.length > 0) {
      await markPointsDeadLettered(
        invalidPoints.map((p) => p.clientPointId),
        "invalid_core_fields"
      );
    }
    if (validPoints.length === 0) {
      continue;
    }

    try {
      const response = await fetch("/api/activities/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          sportType,
          startedAt: startedAtIso,
          title,
          points: validPoints.map(serializeSanitizedPoint),
        }),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        const ids = validPoints.map((p) => p.clientPointId);

        if (response.status === 400) {
          await incrementSyncAttempts(ids);
          const poisoned = validPoints.filter(
            (p) => (p.syncAttempts ?? 0) + 1 >= MAX_SYNC_ATTEMPTS_FOR_400
          );
          if (poisoned.length > 0) {
            await markPointsDeadLettered(
              poisoned.map((p) => p.clientPointId),
              "http_400_rejected"
            );
            // Retry next iteration to drain remaining valid points
            if (poisoned.length === validPoints.length) {
              continue;
            }
          }
        }

        const remainingCount = await countUnsyncedPoints(sessionId);
        return {
          syncedCount: totalSynced,
          remainingCount,
          offline: false,
          error: body.error || `Sync failed with status ${response.status}`,
        };
      }

      const ids = validPoints.map((p) => p.clientPointId);
      await markPointsSynced(ids);
      totalSynced += ids.length;

      // Short batch means queue is likely empty — loop check confirms cleanly
      if (batch.length < 150) {
        const remainingCount = await countUnsyncedPoints(sessionId);
        return { syncedCount: totalSynced, remainingCount, offline: false, error: null };
      }
    } catch (err) {
      const remainingCount = await countUnsyncedPoints(sessionId);
      return {
        syncedCount: totalSynced,
        remainingCount,
        offline: typeof navigator !== "undefined" ? !navigator.onLine : false,
        error: err instanceof Error ? err.message : "Network error during GPS sync.",
      };
    }
  }
}

export async function registerBackgroundSyncTag(): Promise<void> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    if ("sync" in reg) {
      await (reg as ServiceWorkerRegistration & { sync: { register: (tag: string) => Promise<void> } }).sync.register(
        "stride-gps-sync"
      );
    }
  } catch {
    // Background Sync is unsupported on iOS Safari; foreground/visibility sync handles it
  }
}

export async function finalizeRemoteActivity(payload: {
  sessionId: string;
  title: string;
  description?: string | null;
  sportType: SportType;
  visibility: VisibilityLevel;
  pausedTimeSec: number;
  wasInterrupted: boolean;
  startedAt: string;
  endedAt: string;
  rpe?: number | null;
  gearId?: string | null;
}): Promise<{ id: string } | { error: string }> {
  const response = await fetch("/api/activities/finalize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    return { error: data.error || "Failed to finalize activity." };
  }
  return { id: data.activity.id };
}
