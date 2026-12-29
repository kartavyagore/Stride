"use client";

import * as React from "react";
import Link from "next/link";
import type { Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  Cpu,
  Flame,
  Gauge,
  Layers,
  MapPin,
  SlidersHorizontal,
  Sparkles,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { decodePolyline } from "@/features/gps/engine";
import {
  GpuKdeHeatmapEngine,
  buildKdePointCloud,
  type KdeBackend,
  type KdeColorRamp,
  type KdeMode,
  type KdePaceBand,
  type KdeRenderStats,
} from "@/features/maps/kde-gpu-engine";
import {
  AdaptiveRouteIndex,
  computePolylineBounds,
  type AdaptiveQueryResult,
  type SpatialRouteEntry,
} from "@/features/maps/spatial-index";
import { getMapStyleUrl } from "@/lib/env";
import type { ActivitySummary, SportType, UnitSystem } from "@/types/domain";
import { formatDistance, formatDuration, sportColor, sportLabel } from "@/utils/format";

type ViewMode = "hybrid" | "kde" | "vector";

interface RouteMeta {
  id: string;
  title: string;
  sportType: SportType;
  color: string;
  distance: string;
  duration: string;
  avgSpeedMps: number;
}

function backendLabel(backend: KdeBackend | null): string {
  if (backend === "webgpu") return "WebGPU Compute";
  if (backend === "webgl2") return "WebGL2 Shader";
  if (backend === "canvas2d") return "Canvas 2D";
  return "Initializing…";
}

export function CityHeatmapClient({
  activities,
  unit = "km",
}: {
  activities: ActivitySummary[];
  unit?: UnitSystem;
}) {
  const [sportFilter, setSportFilter] = React.useState<"all" | SportType>("all");
  const [viewMode, setViewMode] = React.useState<ViewMode>("hybrid");
  const [kdeMode, setKdeMode] = React.useState<KdeMode>("density");
  const [paceBand, setPaceBand] = React.useState<KdePaceBand>("all");
  const [colorRamp, setColorRamp] = React.useState<KdeColorRamp>("ember");
  const [bandwidthPx, setBandwidthPx] = React.useState(14);
  const [exposure, setExposure] = React.useState(1.25);
  const [opacity, setOpacity] = React.useState(0.85);
  const [rdpEnabled, setRdpEnabled] = React.useState(true);
  const [controlsOpen, setControlsOpen] = React.useState(true);

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const kdeCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const mapRef = React.useRef<MapLibreMap | null>(null);
  const libRef = React.useRef<typeof import("maplibre-gl") | null>(null);
  const kdeEngineRef = React.useRef<GpuKdeHeatmapEngine | null>(null);
  const frameRafRef = React.useRef<number | null>(null);
  const lastStatsEmitRef = React.useRef(0);

  const [mapReady, setMapReady] = React.useState(false);
  const [kdeReady, setKdeReady] = React.useState(false);
  const [mapError, setMapError] = React.useState<string | null>(null);
  const [spatialStats, setSpatialStats] = React.useState<AdaptiveQueryResult<RouteMeta>["stats"] | null>(null);
  const [kdeStats, setKdeStats] = React.useState<KdeRenderStats | null>(null);

  const filtered = React.useMemo(
    () =>
      activities.filter((a) => {
        if (!a.summaryPolyline) return false;
        if (sportFilter !== "all" && a.sportType !== sportFilter) return false;
        return true;
      }),
    [activities, sportFilter]
  );

  // Decode routes once per sport filter and build both SpatialQuadtree + packed GPU KDE cloud
  const decodedRoutes = React.useMemo(() => {
    const entries: SpatialRouteEntry<RouteMeta>[] = [];
    for (const a of filtered) {
      const pts = decodePolyline(a.summaryPolyline!);
      if (pts.length < 2) continue;
      const coords = pts.map(([lat, lng]) => [lng, lat] as [number, number]);
      entries.push({
        id: a.id,
        bounds: computePolylineBounds(coords),
        coords,
        data: {
          id: a.id,
          title: a.title,
          sportType: a.sportType,
          color: sportColor(a.sportType),
          distance: formatDistance(a.distanceMeters, unit),
          duration: formatDuration(a.movingTimeSec),
          avgSpeedMps: a.avgSpeedMps,
        },
      });
    }
    return entries;
  }, [filtered, unit]);

  const spatialIndex = React.useMemo(
    () => new AdaptiveRouteIndex<RouteMeta>(decodedRoutes),
    [decodedRoutes]
  );

  const kdePointCloud = React.useMemo(
    () =>
      buildKdePointCloud(
        decodedRoutes.map((r) => ({
          coords: r.coords,
          avgSpeedMps: r.data.avgSpeedMps,
          sportType: r.data.sportType,
        }))
      ),
    [decodedRoutes]
  );

  const totalDistance = React.useMemo(
    () => filtered.reduce((s, a) => s + a.distanceMeters, 0),
    [filtered]
  );

  // Keep latest render parameters accessible from MapLibre move listeners without re-binding
  const stateRef = React.useRef({
    spatialIndex,
    viewMode,
    kdeMode,
    paceBand,
    colorRamp,
    bandwidthPx,
    exposure,
    opacity,
    rdpEnabled,
  });
  React.useEffect(() => {
    stateRef.current = {
      spatialIndex,
      viewMode,
      kdeMode,
      paceBand,
      colorRamp,
      bandwidthPx,
      exposure,
      opacity,
      rdpEnabled,
    };
  }, [spatialIndex, viewMode, kdeMode, paceBand, colorRamp, bandwidthPx, exposure, opacity, rdpEnabled]);

  // Core 60 FPS frame updater: Spatial Quadtree + RDP cull -> MapLibre source + GPU KDE dispatch
  const flushFrame = React.useCallback((emitTelemetry: boolean) => {
    const map = mapRef.current;
    if (!map) return;

    const s = stateRef.current;
    const b = map.getBounds();
    const zoom = map.getZoom();
    const center = map.getCenter();
    const container = map.getContainer();
    const widthPx = container.clientWidth || 1;
    const heightPx = container.clientHeight || 1;

    // 1. Spatial Quadtree viewport query + adaptive RDP simplification
    const qResult = s.spatialIndex.queryViewport(
      {
        minLng: b.getWest(),
        minLat: b.getSouth(),
        maxLng: b.getEast(),
        maxLat: b.getNorth(),
      },
      zoom,
      { simplificationEnabled: s.rdpEnabled, pixelTolerance: 1.25 }
    );

    const src = map.getSource("stride-heatmap-lines") as
      | { setData: (data: GeoJSON.FeatureCollection) => void }
      | undefined;
    if (src) {
      const features: GeoJSON.Feature[] = qResult.entries.map(({ entry, simplifiedCoords }) => ({
        type: "Feature",
        properties: {
          id: entry.data.id,
          title: entry.data.title,
          sport: entry.data.sportType,
          color: entry.data.color,
          distance: entry.data.distance,
          duration: entry.data.duration,
        },
        geometry: {
          type: "LineString",
          coordinates: simplifiedCoords,
        },
      }));
      src.setData({ type: "FeatureCollection", features });
    }

    // 2. GPU Compute KDE Heatmap dispatch
    let nextKdeStats: KdeRenderStats | null = null;
    const engine = kdeEngineRef.current;
    if (engine && (s.viewMode === "kde" || s.viewMode === "hybrid")) {
      nextKdeStats = engine.render(
        {
          widthPx,
          heightPx,
          centerLng: center.lng,
          centerLat: center.lat,
          zoom,
        },
        {
          bandwidthPx: s.bandwidthPx,
          exposure: s.exposure,
          opacity: s.viewMode === "hybrid" ? s.opacity * 0.9 : s.opacity,
          ramp: s.colorRamp,
          paceBand: s.paceBand,
          mode: s.kdeMode,
        }
      );
    } else if (engine && engine.backend === "canvas2d" && kdeCanvasRef.current) {
      const c = kdeCanvasRef.current;
      const ctx = c.getContext("2d");
      ctx?.clearRect(0, 0, c.width, c.height);
    }

    const now = performance.now();
    if (emitTelemetry || now - lastStatsEmitRef.current > 120) {
      lastStatsEmitRef.current = now;
      setSpatialStats(qResult.stats);
      if (nextKdeStats) setKdeStats(nextKdeStats);
    }
  }, []);

  const scheduleFrame = React.useCallback(
    (emitTelemetry = false) => {
      if (frameRafRef.current !== null) return;
      frameRafRef.current = requestAnimationFrame(() => {
        frameRafRef.current = null;
        flushFrame(emitTelemetry);
      });
    },
    [flushFrame]
  );

  // Initialize MapLibre (locked flat so GPU KDE Web Mercator overlay stays pixel-exact)
  React.useEffect(() => {
    let disposed = false;
    let map: MapLibreMap | null = null;

    async function initMap() {
      if (!containerRef.current) return;
      try {
        const maplibregl = (await import("maplibre-gl")).default;
        libRef.current = maplibregl;
        if (disposed || !containerRef.current) return;

        map = new maplibregl.Map({
          container: containerRef.current,
          style: getMapStyleUrl(),
          center: [73.8567, 18.5204],
          zoom: 12,
          pitchWithRotate: false,
          dragRotate: false,
          maxPitch: 0,
          attributionControl: { compact: true },
        });

        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

        map.on("load", () => {
          if (disposed || !map) return;

          map.addSource("stride-heatmap-lines", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
          });

          map.addLayer({
            id: "stride-heat-glow",
            type: "line",
            source: "stride-heatmap-lines",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": ["get", "color"],
              "line-width": 8,
              "line-blur": 6,
              "line-opacity": 0.14,
            },
          });

          map.addLayer({
            id: "stride-heat-core",
            type: "line",
            source: "stride-heatmap-lines",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": ["get", "color"],
              "line-width": 2.2,
              "line-opacity": 0.55,
            },
          });

          map.on("click", "stride-heat-core", (e) => {
            const props = e.features?.[0]?.properties;
            if (!props || !map) return;

            const container = document.createElement("div");
            container.style.fontSize = "12px";

            const titleEl = document.createElement("strong");
            titleEl.textContent = String(props.title ?? "Activity");
            container.appendChild(titleEl);
            container.appendChild(document.createElement("br"));

            const metaEl = document.createElement("span");
            metaEl.style.color = "#94A3B8";
            metaEl.textContent = `${String(props.distance ?? "")} · ${String(props.duration ?? "")}`;
            container.appendChild(metaEl);

            if (props.id) {
              container.appendChild(document.createElement("br"));
              const linkEl = document.createElement("a");
              linkEl.href = `/activities/${encodeURIComponent(String(props.id))}`;
              linkEl.style.color = "#F97316";
              linkEl.style.fontWeight = "600";
              linkEl.style.textDecoration = "underline";
              linkEl.textContent = "Open Activity →";
              container.appendChild(linkEl);
            }

            new maplibregl.Popup()
              .setLngLat(e.lngLat)
              .setDOMContent(container)
              .addTo(map);
          });

          map.on("mouseenter", "stride-heat-core", () => {
            if (map) map.getCanvas().style.cursor = "pointer";
          });
          map.on("mouseleave", "stride-heat-core", () => {
            if (map) map.getCanvas().style.cursor = "";
          });

          map.on("move", () => scheduleFrame(false));
          map.on("moveend", () => scheduleFrame(true));
          map.on("resize", () => scheduleFrame(true));

          mapRef.current = map;
          setMapReady(true);
        });

        map.on("error", () => {
          // Keep gracefully rendered if tile server is unreachable offline
        });
      } catch (err) {
        if (!disposed) {
          setMapError(err instanceof Error ? err.message : "Map renderer unavailable.");
        }
      }
    }

    void initMap();
    return () => {
      disposed = true;
      if (frameRafRef.current !== null) cancelAnimationFrame(frameRafRef.current);
      map?.remove();
      mapRef.current = null;
    };
  }, [scheduleFrame]);

  // Initialize WebGPU Compute -> WebGL2 Shader -> Canvas 2D KDE engine
  React.useEffect(() => {
    let disposed = false;
    const canvas = kdeCanvasRef.current;
    if (!canvas) return;

    async function initGpu() {
      if (!canvas) return;
      const engine = await GpuKdeHeatmapEngine.create(canvas);
      if (disposed) {
        engine.dispose();
        return;
      }
      kdeEngineRef.current = engine;
      setKdeReady(true);
    }

    void initGpu();
    return () => {
      disposed = true;
      kdeEngineRef.current?.dispose();
      kdeEngineRef.current = null;
      setKdeReady(false);
    };
  }, []);

  // Upload point cloud whenever sport filter / route list changes
  React.useEffect(() => {
    const engine = kdeEngineRef.current;
    if (!engine || !kdeReady) return;
    engine.setPoints(kdePointCloud);
    scheduleFrame(true);
  }, [kdeReady, kdePointCloud, scheduleFrame]);

  // Fit bounds on sport filter / route dataset changes
  React.useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib || !mapReady) return;

    if (decodedRoutes.length > 0) {
      const bounds = new lib.LngLatBounds();
      for (const r of decodedRoutes) {
        bounds.extend([r.bounds.minLng, r.bounds.minLat]);
        bounds.extend([r.bounds.maxLng, r.bounds.maxLat]);
      }
      if (!bounds.isEmpty()) {
        map.fitBounds(bounds, { padding: 52, maxZoom: 15, duration: 500 });
      }
    }
    scheduleFrame(true);
  }, [decodedRoutes, mapReady, scheduleFrame]);

  // Toggle vector layer visibility & opacity smoothly on mode changes
  React.useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const showVector = viewMode === "vector" || viewMode === "hybrid";
    const glowOp = viewMode === "vector" ? 0.32 : viewMode === "hybrid" ? 0.1 : 0;
    const coreOp = viewMode === "vector" ? 0.88 : viewMode === "hybrid" ? 0.45 : 0;

    if (map.getLayer("stride-heat-glow")) {
      map.setLayoutProperty("stride-heat-glow", "visibility", showVector ? "visible" : "none");
      map.setPaintProperty("stride-heat-glow", "line-opacity", glowOp);
    }
    if (map.getLayer("stride-heat-core")) {
      map.setLayoutProperty("stride-heat-core", "visibility", showVector ? "visible" : "none");
      map.setPaintProperty("stride-heat-core", "line-opacity", coreOp);
    }
    scheduleFrame(true);
  }, [viewMode, mapReady, scheduleFrame]);

  // Live 60 FPS GPU re-dispatch on every slider/filter tweak (zero CPU buffer rebuild!)
  React.useEffect(() => {
    if (!mapReady) return;
    scheduleFrame(true);
  }, [mapReady, kdeMode, paceBand, colorRamp, bandwidthPx, exposure, opacity, rdpEnabled, scheduleFrame]);

  const activeBackend = kdeStats?.backend ?? kdeEngineRef.current?.backend ?? null;

  return (
    <div className="space-y-4">
      {/* Top Sport Filters & Renderer Status */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {(["all", "running", "walking", "hiking", "cycling"] as const).map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => setSportFilter(sp)}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold capitalize transition-all ${
                sportFilter === sp
                  ? "bg-primary text-white shadow-md shadow-primary/20"
                  : "border border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              {sp === "all" ? "All Sports" : sportLabel(sp)}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="default" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
            <Cpu className="h-3.5 w-3.5" />
            {backendLabel(activeBackend)}
          </Badge>
          <Badge variant="accent">
            <Layers className="h-3.5 w-3.5" />
            {filtered.length} routes · {formatDistance(totalDistance, unit, 1)}
          </Badge>
          <button
            type="button"
            onClick={() => setControlsOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-surface"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
            KDE Controls
          </button>
        </div>
      </div>

      {/* GPU KDE + Quadtree/RDP Tuning Bar */}
      {controlsOpen && (
        <Card className="border-border-strong bg-card/80">
          <CardContent className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* Render Layer & Mode */}
            <div className="space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Render Mode
              </p>
              <div className="flex rounded-xl border border-border bg-surface p-0.5 text-[11px] font-semibold">
                {([
                  ["hybrid", "Hybrid"],
                  ["kde", "KDE GPU"],
                  ["vector", "Vectors"],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setViewMode(key)}
                    className={`flex-1 rounded-lg px-2 py-1 transition-colors ${
                      viewMode === key ? "bg-primary text-white" : "text-muted-foreground hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5">
                {([
                  ["density", "Corridor Density"],
                  ["dwell", "Dwell Blobs"],
                ] as const).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setKdeMode(m)}
                    className={`flex-1 rounded-lg border px-2 py-1 text-[10px] font-semibold ${
                      kdeMode === m
                        ? "border-primary/60 bg-primary/15 text-primary"
                        : "border-border bg-surface text-muted-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Pace Band & Color Ramp */}
            <div className="space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Pace Band (GPU Filter)
              </p>
              <div className="flex rounded-xl border border-border bg-surface p-0.5 text-[11px] font-semibold">
                {(["all", "fast", "steady", "easy"] as const).map((band) => (
                  <button
                    key={band}
                    type="button"
                    onClick={() => setPaceBand(band)}
                    className={`flex-1 rounded-lg px-2 py-1 capitalize ${
                      paceBand === band ? "bg-accent text-slate-950" : "text-muted-foreground hover:text-white"
                    }`}
                  >
                    {band}
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5">
                {(["ember", "plasma", "cyan", "thermal"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setColorRamp(r)}
                    className={`flex-1 rounded-lg border px-1.5 py-1 text-[10px] font-semibold capitalize ${
                      colorRamp === r
                        ? "border-white/50 bg-white/15 text-white"
                        : "border-border bg-surface text-muted-foreground"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            {/* Bandwidth & Exposure Sliders */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                <span className="flex items-center gap-1">
                  <Sparkles className="h-3 w-3 text-primary" />
                  Gaussian σ
                </span>
                <span className="font-mono text-white">{bandwidthPx} px</span>
              </div>
              <input
                type="range"
                min={4}
                max={38}
                step={1}
                value={bandwidthPx}
                onChange={(e) => setBandwidthPx(Number(e.target.value))}
                aria-label="Gaussian kernel bandwidth"
                className="w-full accent-primary"
              />
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                <span className="flex items-center gap-1">
                  <Flame className="h-3 w-3 text-amber-400" />
                  Exposure
                </span>
                <span className="font-mono text-white">{exposure.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={3.5}
                step={0.05}
                value={exposure}
                onChange={(e) => setExposure(Number(e.target.value))}
                aria-label="KDE tone-map exposure"
                className="w-full accent-amber-400"
              />
            </div>

            {/* Opacity & Spatial RDP Simplifier Toggle */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                <span>KDE Opacity</span>
                <span className="font-mono text-white">{Math.round(opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.15}
                max={1}
                step={0.05}
                value={opacity}
                onChange={(e) => setOpacity(Number(e.target.value))}
                aria-label="KDE overlay opacity"
                className="w-full accent-primary"
              />
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] font-semibold text-muted-foreground">
                  Adaptive RDP Simplifier
                </span>
                <button
                  type="button"
                  onClick={() => setRdpEnabled((v) => !v)}
                  className={`rounded-lg px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                    rdpEnabled ? "bg-accent text-slate-950" : "bg-surface text-muted-foreground"
                  }`}
                >
                  {rdpEnabled ? "On" : "Off"}
                </button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Full-Width Glowing City Heatmap + Synced GPU KDE Overlay */}
      <Card className="relative overflow-hidden border-border-strong">
        {mapError ? (
          <div className="flex h-[460px] w-full items-center justify-center bg-surface p-6 text-center text-sm text-muted-foreground sm:h-[560px]">
            <div>
              <p className="font-semibold text-white">Heatmap renderer unavailable</p>
              <p className="mt-1 text-xs">{mapError}</p>
            </div>
          </div>
        ) : (
          <div className="relative h-[460px] w-full bg-surface sm:h-[560px]">
            <div
              ref={containerRef}
              className="h-full w-full"
              role="region"
              aria-label="Personal all-routes city heatmap"
            />
            <canvas
              ref={kdeCanvasRef}
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-150 ${
                viewMode === "vector" ? "opacity-0" : "opacity-100"
              }`}
            />
          </div>
        )}
      </Card>

      {/* Live Engine Telemetry (Real Measured Numbers) */}
      {(spatialStats || kdeStats) && (
        <div className="grid gap-2 text-[11px] text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex items-center justify-between rounded-xl border border-border bg-card px-3 py-2">
            <span className="flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-primary" />
              Quadtree Culled
            </span>
            <span className="font-mono font-semibold text-white">
              {spatialStats
                ? `${spatialStats.visibleRoutes}/${spatialStats.totalRoutes} (${spatialStats.nodeCount} nodes)`
                : "—"}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-border bg-card px-3 py-2">
            <span className="flex items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5 text-accent" />
              RDP Vertices
            </span>
            <span className="font-mono font-semibold text-white">
              {spatialStats
                ? `${spatialStats.simplifiedVertices.toLocaleString()} / ${spatialStats.rawVertices.toLocaleString()} (-${spatialStats.reductionPct.toFixed(0)}%)`
                : "—"}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-border bg-card px-3 py-2">
            <span className="flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 text-emerald-400" />
              KDE Samples
            </span>
            <span className="font-mono font-semibold text-white">
              {kdePointCloud.count.toLocaleString()} pts
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-border bg-card px-3 py-2">
            <span>Query / Dispatch</span>
            <span className="font-mono font-semibold text-white">
              {`${(spatialStats?.queryTimeMs ?? 0).toFixed(2)} ms · ${(kdeStats?.dispatchMs ?? 0).toFixed(2)} ms`}
            </span>
          </div>
        </div>
      )}

      {kdeMode === "dwell" && (
        <p className="text-[11px] text-muted-foreground">
          Dwell blobs &amp; pace bands are <strong>calculated</strong> from polyline vertex spacing,
          turn angles, and activity average speed (per-second raw timestamps are only loaded on individual activity pages).
        </p>
      )}

      {filtered.length === 0 && (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            <MapPin className="mx-auto h-7 w-7 text-muted-foreground" />
            <p className="mt-2 font-semibold text-white">No GPS routes to illuminate yet</p>
            <p className="mt-1 text-xs">
              Complete a walk, run, or ride with GPS (or import GPX/TCX/FIT) to watch your
              city light up here.
            </p>
            <Link href="/track" className="mt-3 inline-block text-xs font-semibold text-primary hover:underline">
              Start Tracking →
            </Link>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
