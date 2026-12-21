"use client";

import * as React from "react";
import { HeartPulse, Radio, ShieldCheck } from "lucide-react";
import { RouteMap } from "@/components/maps/route-map";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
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

export function LiveBeaconViewer({ token }: { token: string }) {
  const [beacon, setBeacon] = React.useState<BeaconPayload | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch(`/api/beacon/${encodeURIComponent(token)}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) {
          if (active) setError(data.error || "Live beacon link unavailable.");
          return;
        }
        if (active) {
          setBeacon(data.beacon);
          setError(null);
        }
      } catch {
        if (active) setError("Could not reach live beacon service.");
      }
    };

    void load();
    const interval = window.setInterval(() => {
      void load();
    }, 5000);

    return () => {
      active = false;
      window.clearInterval(interval);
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
              {formatDistance(beacon.distanceMeters, "km")}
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
              {formatPace(beacon.paceSecPerKm, "km")}/km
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
