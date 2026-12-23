"use client";

import * as React from "react";
import Link from "next/link";
import type { Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Flame, Layers, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { decodePolyline } from "@/features/gps/engine";
import { getMapStyleUrl } from "@/lib/env";
import type { ActivitySummary, SportType, UnitSystem } from "@/types/domain";
import { formatDistance, formatDuration, sportColor, sportLabel } from "@/utils/format";

export function CityHeatmapClient({
  activities,
  unit = "km",
}: {
  activities: ActivitySummary[];
  unit?: UnitSystem;
}) {
  const [sportFilter, setSportFilter] = React.useState<"all" | SportType>("all");
  const [intensity, setIntensity] = React.useState(0.55);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<MapLibreMap | null>(null);
  const libRef = React.useRef<typeof import("maplibre-gl") | null>(null);
  const [mapReady, setMapReady] = React.useState(false);
  const [mapError, setMapError] = React.useState<string | null>(null);

  const filtered = React.useMemo(
    () =>
      activities.filter((a) => {
        if (!a.summaryPolyline) return false;
        if (sportFilter !== "all" && a.sportType !== sportFilter) return false;
        return true;
      }),
    [activities, sportFilter]
  );

  const featureCollection = React.useMemo(() => {
    const features: GeoJSON.Feature[] = [];
    for (const a of filtered) {
      const pts = decodePolyline(a.summaryPolyline!);
      if (pts.length < 2) continue;
      features.push({
        type: "Feature",
        properties: {
          id: a.id,
          title: a.title,
          sport: a.sportType,
          color: sportColor(a.sportType),
          distance: formatDistance(a.distanceMeters, unit),
          duration: formatDuration(a.movingTimeSec),
        },
        geometry: {
          type: "LineString",
          coordinates: pts.map(([lat, lng]) => [lng, lat]),
        },
      });
    }
    return { type: "FeatureCollection" as const, features };
  }, [filtered, unit]);

  const totalDistance = React.useMemo(
    () => filtered.reduce((s, a) => s + a.distanceMeters, 0),
    [filtered]
  );

  React.useEffect(() => {
    let disposed = false;
    let map: MapLibreMap | null = null;

    async function init() {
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
          attributionControl: { compact: true },
        });

        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

        map.on("load", () => {
          if (disposed || !map) return;

          map.addSource("stride-heatmap-lines", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
          });

          // Wide additive-feel outer thermal glow layer
          map.addLayer({
            id: "stride-heat-glow",
            type: "line",
            source: "stride-heatmap-lines",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": ["get", "color"],
              "line-width": 12,
              "line-blur": 8,
              "line-opacity": 0.25,
            },
          });

          // Crisp glowing core line
          map.addLayer({
            id: "stride-heat-core",
            type: "line",
            source: "stride-heatmap-lines",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": ["get", "color"],
              "line-width": 3,
              "line-opacity": 0.8,
            },
          });

          map.on("click", "stride-heat-core", (e) => {
            const props = e.features?.[0]?.properties;
            if (!props || !map) return;

            // Build popup with safe DOM nodes (never raw HTML interpolation) to prevent stored XSS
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

    void init();
    return () => {
      disposed = true;
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  React.useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib || !mapReady) return;

    const src = map.getSource("stride-heatmap-lines") as
      | { setData: (data: GeoJSON.FeatureCollection) => void }
      | undefined;
    src?.setData(featureCollection);

    if (featureCollection.features.length > 0) {
      const bounds = new lib.LngLatBounds();
      for (const f of featureCollection.features) {
        if (f.geometry.type === "LineString") {
          for (const c of f.geometry.coordinates) {
            bounds.extend(c as [number, number]);
          }
        }
      }
      if (!bounds.isEmpty()) {
        map.fitBounds(bounds, { padding: 52, maxZoom: 15, duration: 600 });
      }
    }
  }, [featureCollection, mapReady]);

  React.useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setPaintProperty("stride-heat-glow", "line-opacity", Math.min(0.6, intensity * 0.5));
    map.setPaintProperty("stride-heat-core", "line-opacity", Math.min(1, 0.35 + intensity * 0.65));
  }, [intensity, mapReady]);

  return (
    <div className="space-y-4">
      {/* Controls & KPI Bar */}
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

        <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-primary" />
            <span>Glow</span>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={intensity}
              onChange={(e) => setIntensity(Number(e.target.value))}
              aria-label="Heatmap glow intensity"
              className="w-24 accent-primary"
            />
          </div>
          <Badge variant="accent">
            <Layers className="h-3.5 w-3.5" />
            {filtered.length} routes · {formatDistance(totalDistance, unit, 1)}
          </Badge>
        </div>
      </div>

      {/* Full-Width Glowing City Heatmap */}
      <Card className="overflow-hidden border-border-strong">
        {mapError ? (
          <div className="flex h-[460px] w-full items-center justify-center bg-surface p-6 text-center text-sm text-muted-foreground sm:h-[560px]">
            <div>
              <p className="font-semibold text-white">Heatmap renderer unavailable</p>
              <p className="mt-1 text-xs">{mapError}</p>
            </div>
          </div>
        ) : (
          <div
            ref={containerRef}
            className="h-[460px] w-full bg-surface sm:h-[560px]"
            role="region"
            aria-label="Personal all-routes city heatmap"
          />
        )}
      </Card>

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
