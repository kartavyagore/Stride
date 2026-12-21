"use client";

import Dexie, { type Table } from "dexie";
import type { GpsPoint, TrackingSessionSnapshot } from "@/types/domain";

export interface LocalGpsPoint extends GpsPoint {
  id?: number;
  synced: boolean;
  syncAttempts: number;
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
    syncAttempts: 0,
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
    .where("sessionId")
    .equals(sessionId)
    .filter((p) => !p.synced)
    .limit(limit)
    .toArray();
  return pts.sort((a, b) => a.seq - b.seq);
}

export async function markPointsSynced(clientPointIds: string[]): Promise<void> {
  const db = getLocalGpsDb();
  if (!db || clientPointIds.length === 0) return;
  await db.points
    .where("clientPointId")
    .anyOf(clientPointIds)
    .modify({ synced: true });
}

export async function countUnsyncedPoints(sessionId?: string): Promise<number> {
  const db = getLocalGpsDb();
  if (!db) return 0;
  if (sessionId) {
    return db.points
      .where("sessionId")
      .equals(sessionId)
      .filter((p) => !p.synced)
      .count();
  }
  return db.points.filter((p) => !p.synced).count();
}

export async function deleteLocalSession(sessionId: string): Promise<void> {
  const db = getLocalGpsDb();
  if (!db) return;
  await db.transaction("rw", db.sessions, db.points, async () => {
    await db.points.where("sessionId").equals(sessionId).delete();
    await db.sessions.delete(sessionId);
  });
}
