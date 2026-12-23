"use client";

import Dexie, { type Table } from "dexie";
import type { GpsPoint, TrackingSessionSnapshot } from "@/types/domain";

export interface LocalGpsPoint extends GpsPoint {
  id?: number;
  synced: boolean;
  /** Numeric mirror of `synced` (0 = unsynced, 1 = synced) because booleans are invalid IndexedDB index keys. */
  syncedNum: 0 | 1;
  syncAttempts: number;
  deadLetterReason?: string | null;
}

class StrideLocalDatabase extends Dexie {
  sessions!: Table<TrackingSessionSnapshot, string>;
  points!: Table<LocalGpsPoint, number>;

  constructor() {
    super("stride-ai-gps");
    this.version(1).stores({
      sessions: "sessionId, status, lastActiveAtMs",
      points: "++id, &clientPointId, sessionId, [sessionId+seq], [sessionId+synced], synced",
    });
    this.version(2)
      .stores({
        sessions: "sessionId, status, lastActiveAtMs",
        points: "++id, &clientPointId, sessionId, [sessionId+seq], [sessionId+syncedNum], syncedNum",
      })
      .upgrade(async (tx) => {
        await tx
          .table("points")
          .toCollection()
          .modify((p: Partial<LocalGpsPoint>) => {
            p.syncedNum = p.synced ? 1 : 0;
            if (typeof p.syncAttempts !== "number") p.syncAttempts = 0;
          });
      });
  }
}

let dbInstance: StrideLocalDatabase | null = null;

export function getLocalGpsDb(): StrideLocalDatabase | null {
  if (typeof window === "undefined") return null;
  if (!dbInstance) {
    dbInstance = new StrideLocalDatabase();
  }
  return dbInstance;
}

export async function saveLocalSession(snapshot: TrackingSessionSnapshot): Promise<void> {
  const db = getLocalGpsDb();
  if (!db) return;
  await db.sessions.put(snapshot);
}

export async function getRecoverableSessions(): Promise<TrackingSessionSnapshot[]> {
  const db = getLocalGpsDb();
  if (!db) return [];
  const all = await db.sessions.toArray();
  return all
    .filter((s) => s.status === "recording" || s.status === "paused" || s.status === "interrupted")
    .sort((a, b) => b.lastActiveAtMs - a.lastActiveAtMs);
}

export async function appendLocalGpsPoint(point: GpsPoint): Promise<void> {
  const db = getLocalGpsDb();
  if (!db) return;
  const record: LocalGpsPoint = {
    ...point,
    synced: false,
    syncedNum: 0,
    syncAttempts: 0,
    deadLetterReason: null,
  };
  await db.points.put(record);
}

export async function getLocalSessionPoints(sessionId: string): Promise<LocalGpsPoint[]> {
  const db = getLocalGpsDb();
  if (!db) return [];
  return db.points.where("sessionId").equals(sessionId).sortBy("seq");
}

export async function getUnsyncedPoints(
  sessionId: string,
  limit = 150
): Promise<LocalGpsPoint[]> {
  const db = getLocalGpsDb();
  if (!db) return [];
  const pts = await db.points
    .where("[sessionId+syncedNum]")
    .equals([sessionId, 0])
    .sortBy("seq");
  return pts.slice(0, limit);
}

export async function markPointsSynced(clientPointIds: string[]): Promise<void> {
  const db = getLocalGpsDb();
  if (!db || clientPointIds.length === 0) return;
  await db.points
    .where("clientPointId")
    .anyOf(clientPointIds)
    .modify({ synced: true, syncedNum: 1 });
}

export async function incrementSyncAttempts(clientPointIds: string[]): Promise<void> {
  const db = getLocalGpsDb();
  if (!db || clientPointIds.length === 0) return;
  await db.points
    .where("clientPointId")
    .anyOf(clientPointIds)
    .modify((p) => {
      p.syncAttempts = (typeof p.syncAttempts === "number" ? p.syncAttempts : 0) + 1;
    });
}

export async function markPointsDeadLettered(
  clientPointIds: string[],
  reason = "invalid_payload"
): Promise<void> {
  const db = getLocalGpsDb();
  if (!db || clientPointIds.length === 0) return;
  await db.points
    .where("clientPointId")
    .anyOf(clientPointIds)
    .modify({ synced: true, syncedNum: 1, deadLetterReason: reason });
}

export async function countUnsyncedPoints(sessionId?: string): Promise<number> {
  const db = getLocalGpsDb();
  if (!db) return 0;
  if (sessionId) {
    return db.points.where("[sessionId+syncedNum]").equals([sessionId, 0]).count();
  }
  return db.points.where("syncedNum").equals(0).count();
}

export async function deleteLocalSession(sessionId: string): Promise<void> {
  const db = getLocalGpsDb();
  if (!db) return;
  await db.transaction("rw", db.sessions, db.points, async () => {
    await db.points.where("sessionId").equals(sessionId).delete();
    await db.sessions.delete(sessionId);
  });
}
