"use client";

import * as React from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { getMapStyleUrl } from "@/lib/env";
import { cn } from "@/lib/utils";

export interface RouteMapProps {
  /** Route coordinates in GeoJSON [lng, lat] order */
  coordinates: Array<[number, number]>;
  /** Optional current live/replay marker position [lng, lat] */
  activeMarker?: [number, number] | null;
  /** Optional highlight prefix index for route replay */
  replayIndex?: number | null;
  /** Line accent color */
  color?: string;
  /** Center map automatically on updates */
  followUser?: boolean;
  className?: string;
  showControls?: boolean;
}

export function RouteMap({
  coordinates,
  activeMarker = null,
  replayIndex = null,
  color = "#EA580C",
  followUser = false,
  className,
  showControls = true,
}: RouteMapProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<MapLibreMap | null>(null);
  const activeMarkerRef = React.useRef<Marker | null>(null);
  const startMarkerRef = React.useRef<Marker | null>(null);
  const endMarkerRef = React.useRef<Marker | null>(null);
  const [mapReady, setMapReady] = React.useState(false);
  const [mapError, setMapError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let disposed = false;
    let map: MapLibreMap | null = null;

    async function init() {
      if (!containerRef.current) return;
      try {
        const maplibregl = (await import("maplibre-gl")).default;
        if (disposed || !containerRef.current) return;

        const initialCenter: [number, number] =
          activeMarker ?? coordinates[coordinates.length - 1] ?? [0, 20];
        const initialZoom = coordinates.length > 0 || activeMarker ? 14 : 1.5;

        map = new maplibregl.Map({
          container: containerRef.current,
          style: getMapStyleUrl(),
          center: initialCenter,
          zoom: initialZoom,
          attributionControl: { compact: true },
        });

        if (showControls) {
          map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
        }

        map.on("load", () => {
          if (disposed || !map) return;

          map.addSource("stride-route-base", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
          });

          map.addLayer({
            id: "stride-route-glow",
            type: "line",
            source: "stride-route-base",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": color,
              "line-width": 9,
              "line-opacity": 0.25,
            },
          });

          map.addLayer({
            id: "stride-route-line",
            type: "line",
            source: "stride-route-base",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": color,
              "line-width": 4,
              "line-opacity": 0.95,
            },
          });

          map.addSource("stride-route-replay", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
          });

          map.addLayer({
            id: "stride-route-replay-line",
            type: "line",
            source: "stride-route-replay",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": "#10B981",
              "line-width": 5,
              "line-opacity": 1,
            },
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

    init();

    return () => {
      disposed = true;
      activeMarkerRef.current?.remove();
      startMarkerRef.current?.remove();
      endMarkerRef.current?.remove();
      map?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const update = async () => {
      const maplibregl = (await import("maplibre-gl")).default;
      const baseSrc = map.getSource("stride-route-base") as
        | { setData: (data: GeoJSON.FeatureCollection) => void }
        | undefined;
      const replaySrc = map.getSource("stride-route-replay") as
        | { setData: (data: GeoJSON.FeatureCollection) => void }
        | undefined;

      if (baseSrc) {
        baseSrc.setData({
          type: "FeatureCollection",
          features:
            coordinates.length >= 2
              ? [
                  {
                    type: "Feature",
                    properties: {},
                    geometry: { type: "LineString", coordinates },
                  },
                ]
              : [],
        });
      }

      if (replaySrc) {
        const sliced =
          replayIndex !== null && replayIndex >= 1
            ? coordinates.slice(0, replayIndex + 1)
            : [];
        replaySrc.setData({
          type: "FeatureCollection",
          features:
            sliced.length >= 2
              ? [
                  {
                    type: "Feature",
                    properties: {},
                    geometry: { type: "LineString", coordinates: sliced },
                  },
                ]
              : [],
        });
      }

      // Start & end pins
      if (coordinates.length >= 1) {
        if (!startMarkerRef.current) {
          const el = document.createElement("div");
          el.className = "h-3.5 w-3.5 rounded-full bg-emerald-400 border-2 border-slate-950 shadow";
          startMarkerRef.current = new maplibregl.Marker({ element: el })
            .setLngLat(coordinates[0])
            .addTo(map);
        } else {
          startMarkerRef.current.setLngLat(coordinates[0]);
        }
      }

      if (coordinates.length >= 2 && !followUser) {
        if (!endMarkerRef.current) {
          const el = document.createElement("div");
          el.className = "h-3.5 w-3.5 rounded-full bg-orange-500 border-2 border-white shadow";
          endMarkerRef.current = new maplibregl.Marker({ element: el })
            .setLngLat(coordinates[coordinates.length - 1])
            .addTo(map);
        } else {
          endMarkerRef.current.setLngLat(coordinates[coordinates.length - 1]);
        }
      }

      // Active live/replay dot
      const markerPos =
        activeMarker ??
        (replayIndex !== null && coordinates[replayIndex]
          ? coordinates[replayIndex]
          : null);

      if (markerPos) {
        if (!activeMarkerRef.current) {
          const el = document.createElement("div");
          el.className =
            "h-4 w-4 rounded-full bg-sky-400 border-2 border-white shadow-[0_0_0_6px_rgba(56,189,248,0.28)]";
          activeMarkerRef.current = new maplibregl.Marker({ element: el })
            .setLngLat(markerPos)
            .addTo(map);
        } else {
          activeMarkerRef.current.setLngLat(markerPos);
        }
      }

      if (followUser && markerPos) {
        map.easeTo({ center: markerPos, zoom: Math.max(map.getZoom(), 15), duration: 400 });
      } else if (!followUser && coordinates.length >= 2 && replayIndex === null) {
        const bounds = new maplibregl.LngLatBounds(coordinates[0], coordinates[0]);
        for (const c of coordinates) bounds.extend(c);
        map.fitBounds(bounds, { padding: 48, maxZoom: 16, duration: 500 });
      }
    };

    void update();
  }, [coordinates, activeMarker, replayIndex, followUser, mapReady]);

  if (mapError) {
    return (
      <div
        className={cn(
          "flex items-center justify-center rounded-2xl border border-border bg-surface p-6 text-center text-sm text-muted-foreground",
          className
        )}
      >
        <div>
          <p className="font-medium text-foreground">Map preview unavailable</p>
          <p className="mt-1 text-xs">{mapError} — GPS coordinates are still recorded.</p>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn("relative overflow-hidden rounded-2xl bg-surface", className)}
      role="region"
      aria-label="Interactive GPS route map"
    />
  );
}
