"use client";

import * as React from "react";
import { HeartPulse, Radio, ShieldCheck } from "lucide-react";
import { RouteMap } from "@/components/maps/route-map";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import type { UnitSystem } from "@/types/domain";
import { formatDistance, formatDuration, formatPace } from "@/utils/format";

interface BeaconPayload {
  athleteName: string;
  title: string;
  sportType: string;
  isActive: boolean;
  expired: boolean;
  lastLat: number | null;
  lastLng: number | null;
  distanceMeters: number;
  elapsedSec: number;
  paceSecPerKm: number | null;
  heartRate: number | null;
  trailCoords: Array<[number, number]>;
  lastUpdatedAt: string;
}

export function LiveBeaconViewer({
  token,
  unit = "km",
}: {
  token: string;
  unit?: UnitSystem;
}) {
  const [beacon, setBeacon] = React.useState<BeaconPayload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  React.useEffect(() => {
    let active = true;
    let intervalId: number | null = null;
    let abortCtrl: AbortController | null = null;

    const stopPolling = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const load = async () => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      abortCtrl = new AbortController();
      try {
        const res = await fetch(`/api/beacon/${encodeURIComponent(token)}`, {
          cache: "no-store",
          signal: abortCtrl.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          setError(data.error || "Live beacon link unavailable.");
          if (res.status === 404 || res.status === 410 || res.status === 403) {
            stopPolling();
          }
          return;
        }
        setBeacon(data.beacon);
        setError(null);
        if (!data.beacon?.isActive || data.beacon?.expired) {
          stopPolling();
        }
      } catch (err) {
        if (!active || (err instanceof Error && err.name === "AbortError")) return;
        setError("Could not reach live beacon service.");
      } finally {
        inFlightRef.current = false;
      }
    };

    void load();
    intervalId = window.setInterval(() => {
      void load();
    }, 5000);

    return () => {
      active = false;
      stopPolling();
      abortCtrl?.abort();
    };
  }, [token]);

  if (error) {
    return (
      <Card className="mx-auto max-w-md border-border-strong">
        <CardContent className="p-8 text-center">
          <p className="text-base font-semibold text-white">Live Beacon Unavailable</p>
          <p className="mt-2 text-xs text-muted-foreground">{error}</p>
        </CardContent>
      </Card>
    );
  }

  if (!beacon) {
    return (
      <div className="p-12 text-center text-sm text-muted-foreground">
        Connecting to live safety beacon...
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">
            STRIDE AI Safety Beacon
          </p>
          <h1 className="font-display text-4xl font-bold uppercase text-white">
            {beacon.athleteName} · {beacon.title}
          </h1>
        </div>
        <Badge variant={beacon.isActive ? "accent" : "secondary"} className="px-3 py-1">
          <Radio className={`h-3.5 w-3.5 ${beacon.isActive ? "animate-pulse" : ""}`} />
          {beacon.isActive ? "Live Tracking" : beacon.expired ? "Expired" : "Finished"}
        </Badge>
      </div>

      <RouteMap
        coordinates={beacon.trailCoords}
        activeMarker={
          beacon.lastLat !== null && beacon.lastLng !== null
            ? [beacon.lastLng, beacon.lastLat]
            : null
        }
        followUser={beacon.isActive}
        className="h-[360px] w-full border border-border-strong"
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="border-border-strong">
          <CardContent className="p-4 text-center">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Distance</p>
            <p className="metric-value mt-1 text-3xl font-bold text-white">
              {formatDistance(beacon.distanceMeters, unit)}
            </p>
          </CardContent>
        </Card>
        <Card className="border-border-strong">
          <CardContent className="p-4 text-center">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Elapsed</p>
            <p className="metric-value mt-1 text-3xl font-bold text-white">
              {formatDuration(beacon.elapsedSec)}
            </p>
          </CardContent>
        </Card>
        <Card className="border-border-strong">
          <CardContent className="p-4 text-center">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Pace</p>
            <p className="metric-value mt-1 text-3xl font-bold text-accent">
              {formatPace(beacon.paceSecPerKm, unit)}/{unit}
            </p>
          </CardContent>
        </Card>
        <Card className="border-border-strong">
          <CardContent className="p-4 text-center">
            <p className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-widest text-muted-foreground">
              <HeartPulse className="h-3 w-3 text-primary" />
              HR
            </p>
            <p className="metric-value mt-1 text-3xl font-bold text-primary">
              {beacon.heartRate ? `${beacon.heartRate} bpm` : "—"}
            </p>
          </CardContent>
        </Card>
      </div>

      <p className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
        <ShieldCheck className="h-3.5 w-3.5 text-accent" />
        Read-only safety beacon · Updates every 5s · Automatically expires when activity finishes.
      </p>
    </div>
  );
}
