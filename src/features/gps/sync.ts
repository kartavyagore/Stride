"use client";

import type { SportType, VisibilityLevel } from "@/types/domain";
import { getUnsyncedPoints, markPointsSynced } from "./db";

export interface SyncBatchResult {
  syncedCount: number;
  remainingCount: number;
  offline: boolean;
  error: string | null;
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
    const queued = await getUnsyncedPoints(sessionId, 5000);
    return {
      syncedCount: 0,
      remainingCount: queued.length,
      offline: true,
      error: "Device is offline. GPS points are safely queued locally.",
    };
  }

  let totalSynced = 0;

  while (true) {
    const batch = await getUnsyncedPoints(sessionId, 150);
    if (batch.length === 0) {
      return { syncedCount: totalSynced, remainingCount: 0, offline: false, error: null };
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
          points: batch.map((p) => ({
            clientPointId: p.clientPointId,
            sessionId: p.sessionId,
            seq: p.seq,
            segmentIndex: p.segmentIndex,
            recordedAt: p.recordedAt,
            timestampMs: p.timestampMs,
            lat: p.lat,
            lng: p.lng,
            altitudeM: p.altitudeM,
            accuracyM: p.accuracyM,
            altitudeAccuracyM: p.altitudeAccuracyM,
            speedMps: p.speedMps,
            headingDeg: p.headingDeg,
            heartRate: p.heartRate,
            cadence: p.cadence,
            isFilteredOut: p.isFilteredOut,
            filterReason: p.filterReason,
          })),
        }),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        const remaining = await getUnsyncedPoints(sessionId, 5000);
        return {
          syncedCount: totalSynced,
          remainingCount: remaining.length,
          offline: false,
          error: body.error || `Sync failed with status ${response.status}`,
        };
      }

      const ids = batch.map((p) => p.clientPointId);
      await markPointsSynced(ids);
      totalSynced += ids.length;

      // Short batch means queue is now empty
      if (batch.length < 150) {
        return { syncedCount: totalSynced, remainingCount: 0, offline: false, error: null };
      }
    } catch (err) {
      const remaining = await getUnsyncedPoints(sessionId, 5000);
      return {
        syncedCount: totalSynced,
        remainingCount: remaining.length,
        offline: !navigator.onLine,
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
