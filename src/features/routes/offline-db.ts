"use client";

import Dexie, { type Table } from "dexie";
import type { SportType } from "@/types/domain";
import type { RouteTurnNote, RouteWaypoint } from "./routing";

export interface OfflineRouteRecord {
  id: string;
  name: string;
  description: string | null;
  sportType: SportType;
  source: "drawn" | "ai_generated" | "activity_converted";
  distanceMeters: number;
  estimatedDurationSec: number;
  waypoints: RouteWaypoint[];
  geometry: Array<[number, number]>; // [lng, lat]
  summaryPolyline: string | null;
  turnNotes: RouteTurnNote[];
  savedOfflineAt: string;
}

class StrideRoutesDb extends Dexie {
  routes!: Table<OfflineRouteRecord, string>;

  constructor() {
    super("stride-ai-routes");
    this.version(1).stores({
      routes: "id, sportType, savedOfflineAt",
    });
  }
}

let routesDb: StrideRoutesDb | null = null;

function getRoutesDb(): StrideRoutesDb | null {
  if (typeof window === "undefined") return null;
  if (!routesDb) routesDb = new StrideRoutesDb();
  return routesDb;
}

export async function saveRouteOffline(route: OfflineRouteRecord): Promise<void> {
  const db = getRoutesDb();
  if (!db) return;
  await db.routes.put(route);
}

export async function listOfflineRoutes(): Promise<OfflineRouteRecord[]> {
  const db = getRoutesDb();
  if (!db) return [];
  const all = await db.routes.toArray();
  return all.sort((a, b) => b.savedOfflineAt.localeCompare(a.savedOfflineAt));
}

export async function getOfflineRoute(id: string): Promise<OfflineRouteRecord | null> {
  const db = getRoutesDb();
  if (!db) return null;
  return (await db.routes.get(id)) ?? null;
}

export async function deleteOfflineRoute(id: string): Promise<void> {
  const db = getRoutesDb();
  if (!db) return;
  await db.routes.delete(id);
}
