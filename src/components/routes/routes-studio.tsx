"use client";

import * as React from "react";
import Link from "next/link";
import {
  Download,
  Loader2,
  MapPin,
  Navigation,
  Pencil,
  Repeat2,
  Save,
  Sparkles,
  Trash2,
  Undo2,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";
import { RouteMap } from "@/components/maps/route-map";
import { RouteThumbnail } from "@/components/maps/route-thumbnail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import {
  deleteOfflineRoute,
  listOfflineRoutes,
  saveRouteOffline,
  type OfflineRouteRecord,
} from "@/features/routes/offline-db";
import {
  buildStraightLineRoute,
  snapWaypointsWithOsrm,
  type RouteTurnNote,
  type RouteWaypoint,
} from "@/features/routes/routing";
import type { SportType, UnitSystem } from "@/types/domain";
import { formatDistance, formatDuration, sportColor, sportLabel } from "@/utils/format";

interface SavedRouteRow {
  id: string;
  name: string;
  description: string | null;
  sport_type: SportType;
  source: "drawn" | "ai_generated" | "activity_converted";
  distance_meters: number;
  estimated_duration_sec: number;
  waypoints: RouteWaypoint[];
  geometry: Array<[number, number]>;
  summary_polyline: string | null;
  turn_notes: RouteTurnNote[];
  created_at: string;
}

export function RoutesStudio({
  initialRoutes,
  unit = "km",
}: {
  initialRoutes: SavedRouteRow[];
  unit?: UnitSystem;
}) {
  const [tab, setTab] = React.useState<"draw" | "ai" | "saved">("draw");
  const [cloudRoutes, setCloudRoutes] = React.useState(initialRoutes);
  const [offlineRoutes, setOfflineRoutes] = React.useState<OfflineRouteRecord[]>([]);
  const [offlineIds, setOfflineIds] = React.useState<Set<string>>(new Set());

  // Draw Route state
  const [sportType, setSportType] = React.useState<SportType>("running");
  const [routeName, setRouteName] = React.useState("");
  const [waypoints, setWaypoints] = React.useState<RouteWaypoint[]>([]);
  const [geometry, setGeometry] = React.useState<Array<[number, number]>>([]);
  const [distanceM, setDistanceM] = React.useState(0);
  const [estDurationSec, setEstDurationSec] = React.useState(0);
  const [summaryPoly, setSummaryPoly] = React.useState<string | null>(null);
  const [turnNotes, setTurnNotes] = React.useState<RouteTurnNote[]>([]);
  const [snapped, setSnapped] = React.useState(false);
  const [snapping, setSnapping] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  // AI Route Generator state
  const [targetKm, setTargetKm] = React.useState("3");
  const [shape, setShape] = React.useState<"loop" | "out_and_back">("loop");
  const [startPoint, setStartPoint] = React.useState<{ lat: number; lng: number } | null>(null);
  const [generating, setGenerating] = React.useState(false);
  const [aiPreview, setAiPreview] = React.useState<{
    name: string;
    description: string;
    sportType: SportType;
    waypoints: RouteWaypoint[];
    geometry: Array<[number, number]>;
    distanceMeters: number;
    estimatedDurationSec: number;
    summaryPolyline: string | null;
    turnNotes: RouteTurnNote[];
    snappedToRoads: boolean;
  } | null>(null);

  React.useEffect(() => {
    void listOfflineRoutes().then((rows) => {
      setOfflineRoutes(rows);
      setOfflineIds(new Set(rows.map((r) => r.id)));
    });
  }, []);

  const recomputeRoute = async (nextWps: RouteWaypoint[], snapToRoad = true) => {
    setWaypoints(nextWps);
    if (nextWps.length < 2) {
      setGeometry(nextWps.map((w) => [w.lng, w.lat]));
      setDistanceM(0);
      setEstDurationSec(0);
      setSummaryPoly(null);
      setTurnNotes([]);
      setSnapped(false);
      return;
    }

    if (!snapToRoad) {
      const straight = buildStraightLineRoute(nextWps, sportType);
      setGeometry(straight.geometry);
      setDistanceM(straight.distanceMeters);
      setEstDurationSec(straight.estimatedDurationSec);
      setSummaryPoly(straight.summaryPolyline);
      setTurnNotes(straight.turnNotes);
      setSnapped(false);
      return;
    }

    setSnapping(true);
    try {
      const res = await snapWaypointsWithOsrm(nextWps, sportType);
      setGeometry(res.geometry);
      setDistanceM(res.distanceMeters);
      setEstDurationSec(res.estimatedDurationSec);
      setSummaryPoly(res.summaryPolyline);
      setTurnNotes(res.turnNotes);
      setSnapped(res.snappedToRoads);
    } finally {
      setSnapping(false);
    }
  };

  const handleDrawClick = ([lng, lat]: [number, number]) => {
    if (tab === "draw") {
      void recomputeRoute([...waypoints, { lat, lng }], true);
    } else if (tab === "ai") {
      setStartPoint({ lat, lng });
      toast.success("Start pin updated! Tap Generate AI Route.");
    }
  };

  const handleUseCurrentGps = () => {
    if (!("geolocation" in navigator)) {
      toast.error("GPS not available on this device.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setStartPoint({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        toast.success("Using your current GPS location as start.");
      },
      () => toast.error("Could not get GPS fix. Tap anywhere on the map instead."),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleGenerateAiRoute = async () => {
    const origin = startPoint ?? (waypoints[0] ? { lat: waypoints[0].lat, lng: waypoints[0].lng } : null);
    if (!origin) {
      toast.error("Tap 'Use My GPS' or tap a start point on the map first.");
      return;
    }

    setGenerating(true);
    try {
      const res = await fetch("/api/routes/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startLat: origin.lat,
          startLng: origin.lng,
          targetDistanceKm: Number(targetKm),
          sportType,
          shape,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not generate route.");
        return;
      }
      setAiPreview(data.route);
      toast.success(
        data.route.snappedToRoads
          ? `Generated real road-snapped route (${(data.route.distanceMeters / 1000).toFixed(2)} km)!`
          : "Generated waypoint route (offline fallback)."
      );
    } finally {
      setGenerating(false);
    }
  };

  const persistRoute = async (payload: {
    name: string;
    description: string | null;
    sportType: SportType;
    source: "drawn" | "ai_generated";
    distanceMeters: number;
    estimatedDurationSec: number;
    waypoints: RouteWaypoint[];
    geometry: Array<[number, number]>;
    summaryPolyline: string | null;
    turnNotes: RouteTurnNote[];
  }) => {
    setSaving(true);
    try {
      const res = await fetch("/api/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        // Still save locally offline if cloud fails!
        const localId = `offline-${Date.now()}`;
        const localRec: OfflineRouteRecord = {
          id: localId,
          ...payload,
          savedOfflineAt: new Date().toISOString(),
        };
        await saveRouteOffline(localRec);
        setOfflineRoutes((prev) => [localRec, ...prev]);
        setOfflineIds((prev) => new Set(prev).add(localId));
        toast.warning("Saved offline in IndexedDB (cloud unavailable).");
        return;
      }

      const saved = data.route as SavedRouteRow;
      setCloudRoutes((prev) => [saved, ...prev]);

      // Auto-cache offline copy too for zero-signal outdoor safety!
      const offlineRec: OfflineRouteRecord = {
        id: saved.id,
        name: saved.name,
        description: saved.description,
        sportType: saved.sport_type,
        source: saved.source,
        distanceMeters: saved.distance_meters,
        estimatedDurationSec: saved.estimated_duration_sec,
        waypoints: saved.waypoints,
        geometry: saved.geometry,
        summaryPolyline: saved.summary_polyline,
        turnNotes: saved.turn_notes,
        savedOfflineAt: new Date().toISOString(),
      };
      await saveRouteOffline(offlineRec);
      setOfflineRoutes((prev) => [offlineRec, ...prev.filter((r) => r.id !== saved.id)]);
      setOfflineIds((prev) => new Set(prev).add(saved.id));

      toast.success("Route saved to cloud & offline vault!");
      setTab("saved");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleOffline = async (route: SavedRouteRow) => {
    if (offlineIds.has(route.id)) {
      await deleteOfflineRoute(route.id);
      setOfflineRoutes((prev) => prev.filter((r) => r.id !== route.id));
      setOfflineIds((prev) => {
        const next = new Set(prev);
        next.delete(route.id);
        return next;
      });
      toast.info("Removed from offline storage.");
      return;
    }

    const rec: OfflineRouteRecord = {
      id: route.id,
      name: route.name,
      description: route.description,
      sportType: route.sport_type,
      source: route.source,
      distanceMeters: route.distance_meters,
      estimatedDurationSec: route.estimated_duration_sec,
      waypoints: route.waypoints,
      geometry: route.geometry,
      summaryPolyline: route.summary_polyline,
      turnNotes: route.turn_notes,
      savedOfflineAt: new Date().toISOString(),
    };
    await saveRouteOffline(rec);
    setOfflineRoutes((prev) => [rec, ...prev.filter((r) => r.id !== route.id)]);
    setOfflineIds((prev) => new Set(prev).add(route.id));
    toast.success("Saved offline — works with zero mobile data!");
  };

  const handleDeleteRoute = async (id: string) => {
    if (!id.startsWith("offline-")) {
      await fetch(`/api/routes/${id}`, { method: "DELETE" });
    }
    await deleteOfflineRoute(id);
    setCloudRoutes((prev) => prev.filter((r) => r.id !== id));
    setOfflineRoutes((prev) => prev.filter((r) => r.id !== id));
    setOfflineIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    toast.info("Route deleted.");
  };

  const mergedSaved = React.useMemo(() => {
    const map = new Map<string, SavedRouteRow>();
    for (const c of cloudRoutes) map.set(c.id, c);
    for (const o of offlineRoutes) {
      if (!map.has(o.id)) {
        map.set(o.id, {
          id: o.id,
          name: o.name,
          description: o.description,
          sport_type: o.sportType,
          source: o.source,
          distance_meters: o.distanceMeters,
          estimated_duration_sec: o.estimatedDurationSec,
          waypoints: o.waypoints,
          geometry: o.geometry,
          summary_polyline: o.summaryPolyline,
          turn_notes: o.turnNotes,
          created_at: o.savedOfflineAt,
        });
      }
    }
    return Array.from(map.values());
  }, [cloudRoutes, offlineRoutes]);

  return (
    <div className="space-y-5">
      {/* Studio Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: "draw" as const, label: "Draw Route", icon: Pencil },
          { id: "ai" as const, label: "AI Route Builder", icon: Sparkles },
          { id: "saved" as const, label: `Saved & Offline (${mergedSaved.length})`, icon: WifiOff },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold uppercase tracking-wider transition-all ${
                tab === t.id
                  ? "bg-primary text-white shadow-md shadow-primary/20"
                  : "border border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* DRAW TAB */}
      {tab === "draw" && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-8">
            <RouteMap
              coordinates={geometry}
              onMapClick={handleDrawClick}
              color={sportColor(sportType)}
              className="h-[380px] w-full border border-border-strong sm:h-[440px]"
            />
            <p className="text-xs text-muted-foreground">
              Tap/click anywhere on the map to drop waypoints. Routes automatically snap to
              real streets and walking paths via OSRM (falls back to straight-line offline).
            </p>
          </div>

          <Card className="lg:col-span-4 border-border-strong">
            <CardHeader className="pb-3">
              <CardTitle className="font-display text-2xl uppercase">Route Builder</CardTitle>
              <CardDescription>
                {snapping ? "Snapping to paths..." : snapped ? "Snapped to real paths" : "Tap map to start drawing"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-surface p-3 text-center">
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground">Distance</p>
                  <p className="metric-value text-3xl font-bold text-white">
                    {formatDistance(distanceM, unit)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground">Est. Time</p>
                  <p className="metric-value text-3xl font-bold text-accent">
                    {formatDuration(estDurationSec)}
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="r-name">Route Name</Label>
                <Input
                  id="r-name"
                  value={routeName}
                  onChange={(e) => setRouteName(e.target.value)}
                  placeholder="Evening River Loop"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="r-sport">Sport</Label>
                <select
                  id="r-sport"
                  value={sportType}
                  onChange={(e) => setSportType(e.target.value as SportType)}
                  className="flex h-10 w-full rounded-xl border border-border-strong bg-surface px-3 text-sm text-foreground"
                >
                  <option value="walking">Walking</option>
                  <option value="running">Running</option>
                  <option value="hiking">Hiking</option>
                  <option value="cycling">Cycling</option>
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={waypoints.length === 0 || snapping}
                  onClick={() => void recomputeRoute(waypoints.slice(0, -1), true)}
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  Undo
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={waypoints.length < 2 || snapping}
                  onClick={() => void recomputeRoute([...waypoints, waypoints[0]], true)}
                >
                  <Repeat2 className="h-3.5 w-3.5" />
                  Loop
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={waypoints.length === 0}
                  onClick={() => void recomputeRoute([], false)}
                >
                  Clear
                </Button>
              </div>

              <Button
                className="w-full"
                disabled={waypoints.length < 2 || saving}
                onClick={() =>
                  void persistRoute({
                    name: routeName.trim() || `${sportLabel(sportType)} Route (${(distanceM / 1000).toFixed(1)} km)`,
                    description: snapped ? "Custom route snapped to real roads/paths." : "Custom straight-line route.",
                    sportType,
                    source: "drawn",
                    distanceMeters: distanceM,
                    estimatedDurationSec: estDurationSec,
                    waypoints,
                    geometry,
                    summaryPolyline: summaryPoly,
                    turnNotes,
                  })
                }
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Save Cloud &amp; Offline
              </Button>
            </CardContent>
          </Card>
        </div>
      )}

      {/* AI ROUTE BUILDER TAB */}
      {tab === "ai" && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-8">
            <RouteMap
              coordinates={aiPreview?.geometry ?? []}
              activeMarker={startPoint ? [startPoint.lng, startPoint.lat] : null}
              onMapClick={handleDrawClick}
              color={sportColor(sportType)}
              className="h-[380px] w-full border border-border-strong sm:h-[440px]"
            />
            {aiPreview && aiPreview.turnNotes.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm uppercase tracking-wider text-muted-foreground">
                    Turn-by-Turn Guide ({aiPreview.turnNotes.length} steps)
                  </CardTitle>
                </CardHeader>
                <CardContent className="max-h-48 space-y-1.5 overflow-y-auto text-xs">
                  {aiPreview.turnNotes.map((n, i) => (
                    <div key={i} className="flex justify-between gap-2 border-b border-border/50 pb-1">
                      <span className="text-foreground/90">{n.instruction}</span>
                      <span className="shrink-0 text-muted-foreground tabular-nums">{n.distanceMeters} m</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>

          <Card className="lg:col-span-4 border-primary/35">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 font-display text-2xl uppercase">
                <Sparkles className="h-5 w-5 text-primary" />
                AI Route Generator
              </CardTitle>
              <CardDescription>
                Real street-snapped loops &amp; out-and-back courses around your location.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Button variant="secondary" className="w-full" onClick={handleUseCurrentGps}>
                <MapPin className="h-4 w-4 text-accent" />
                {startPoint ? `Start set (${startPoint.lat.toFixed(3)}, ${startPoint.lng.toFixed(3)})` : "Use My Current GPS"}
              </Button>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="ai-dist">Target (km)</Label>
                  <Input
                    id="ai-dist"
                    type="number"
                    min="0.5"
                    max="60"
                    step="0.5"
                    value={targetKm}
                    onChange={(e) => setTargetKm(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ai-shape">Shape</Label>
                  <select
                    id="ai-shape"
                    value={shape}
                    onChange={(e) => setShape(e.target.value as "loop" | "out_and_back")}
                    className="flex h-11 w-full rounded-xl border border-border-strong bg-surface px-3 text-sm text-foreground"
                  >
                    <option value="loop">Loop</option>
                    <option value="out_and_back">Out &amp; Back</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ai-sport">Sport</Label>
                <select
                  id="ai-sport"
                  value={sportType}
                  onChange={(e) => setSportType(e.target.value as SportType)}
                  className="flex h-11 w-full rounded-xl border border-border-strong bg-surface px-3 text-sm text-foreground"
                >
                  <option value="walking">Walking</option>
                  <option value="running">Running</option>
                  <option value="hiking">Hiking</option>
                  <option value="cycling">Cycling</option>
                </select>
              </div>

              <Button className="w-full" onClick={handleGenerateAiRoute} disabled={generating}>
                {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Generate Route
              </Button>

              {aiPreview && (
                <div className="space-y-3 rounded-xl border border-accent/30 bg-accent/10 p-3 text-xs">
                  <p className="font-semibold text-white">{aiPreview.name}</p>
                  <p className="text-emerald-200/80">
                    {formatDistance(aiPreview.distanceMeters, unit)} · Est. {formatDuration(aiPreview.estimatedDurationSec)}
                  </p>
                  <Button
                    size="sm"
                    variant="accent"
                    className="w-full"
                    disabled={saving}
                    onClick={() =>
                      void persistRoute({
                        name: aiPreview.name,
                        description: aiPreview.description,
                        sportType: aiPreview.sportType,
                        source: "ai_generated",
                        distanceMeters: aiPreview.distanceMeters,
                        estimatedDurationSec: aiPreview.estimatedDurationSec,
                        waypoints: aiPreview.waypoints,
                        geometry: aiPreview.geometry,
                        summaryPolyline: aiPreview.summaryPolyline,
                        turnNotes: aiPreview.turnNotes,
                      })
                    }
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save &amp; Cache Offline
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* SAVED & OFFLINE TAB */}
      {tab === "saved" && (
        <div className="space-y-3">
          {mergedSaved.length === 0 ? (
            <Card>
              <CardContent className="p-10 text-center text-sm text-muted-foreground">
                No saved routes yet. Draw one or generate an AI route to save it offline and
                use live turn-by-turn guidance during workouts!
              </CardContent>
            </Card>
          ) : (
            mergedSaved.map((r) => {
              const isOff = offlineIds.has(r.id);
              return (
                <Card key={r.id} className="border-border-strong">
                  <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
                    <RouteThumbnail
                      polyline={r.summary_polyline}
                      color={sportColor(r.sport_type)}
                      className="h-20 w-32 shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="default" className="text-[10px] uppercase">
                          {sportLabel(r.sport_type)}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px] capitalize">
                          {r.source.replace("_", " ")}
                        </Badge>
                        {isOff && (
                          <Badge variant="accent" className="text-[10px]">
                            <WifiOff className="h-3 w-3" />
                            Saved Offline
                          </Badge>
                        )}
                      </div>
                      <h3 className="truncate text-base font-semibold text-white">{r.name}</h3>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {formatDistance(r.distance_meters, unit)} · Est. {formatDuration(r.estimated_duration_sec)}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button asChild size="sm">
                        <Link href={`/track?routeId=${r.id}`}>
                          <Navigation className="h-3.5 w-3.5" />
                          Guide Me
                        </Link>
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => void handleToggleOffline(r)}>
                        <Download className="h-3.5 w-3.5" />
                        {isOff ? "Remove Offline" : "Save Offline"}
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => void handleDeleteRoute(r.id)}
                        aria-label={`Delete ${r.name}`}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
