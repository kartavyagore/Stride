"use client";

import * as React from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { getMapStyleUrl } from "@/lib/env";
import { cn } from "@/lib/utils";

export interface RouteMapProps {
  /** Primary route coordinates in GeoJSON [lng, lat] order */
  coordinates: Array<[number, number]>;
  /** Optional dashed cyan guide route (used for live on-route guidance) */
  guideCoordinates?: Array<[number, number]>;
  /** Optional Live Ghost Pacer moving dot ([lng, lat]) */
  ghostMarker?: [number, number] | null;
  /** Optional current live/replay marker position [lng, lat] */
  activeMarker?: [number, number] | null;
  /** Optional highlight prefix index for route replay */
  replayIndex?: number | null;
  /** Optional smooth interpolated replay position [lng, lat] (60 FPS 2D replay) */
  replayMarker?: [number, number] | null;
  /** Optional smooth interpolated replay trail coords ending at replayMarker */
  replayTrail?: Array<[number, number]> | null;
  /** Optional pinned journal photos shown as interactive markers on the route */
  photoPins?: Array<{ id: string; url: string; caption?: string | null; lat: number | null; lng: number | null }>;
  /** Optional click callback for interactive route drawing ([lng, lat]) */
  onMapClick?: (lngLat: [number, number]) => void;
  /** Line accent color */
  color?: string;
  /** Center map automatically on updates */
  followUser?: boolean;
  className?: string;
  showControls?: boolean;
}

export function RouteMap({
  coordinates,
  guideCoordinates = [],
  ghostMarker = null,
  activeMarker = null,
  replayIndex = null,
  replayMarker = null,
  replayTrail = null,
  photoPins = [],
  onMapClick,
  color = "#EA580C",
  followUser = false,
  className,
  showControls = true,
}: RouteMapProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<MapLibreMap | null>(null);
  const libRef = React.useRef<typeof import("maplibre-gl") | null>(null);
  const activeMarkerRef = React.useRef<Marker | null>(null);
  const ghostMarkerRef = React.useRef<Marker | null>(null);
  const startMarkerRef = React.useRef<Marker | null>(null);
  const endMarkerRef = React.useRef<Marker | null>(null);
  const photoMarkersRef = React.useRef<Map<string, Marker>>(new Map());
  const onMapClickRef = React.useRef(onMapClick);
  const replayActiveRef = React.useRef(false);
  replayActiveRef.current = replayMarker !== null || replayTrail !== null;
  const [mapReady, setMapReady] = React.useState(false);
  const [mapError, setMapError] = React.useState<string | null>(null);

  React.useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  React.useEffect(() => {
    let disposed = false;
    let map: MapLibreMap | null = null;

    async function init() {
      if (!containerRef.current) return;
      try {
        const maplibregl = (await import("maplibre-gl")).default;
        libRef.current = maplibregl;
        if (disposed || !containerRef.current) return;

        const seedCoords = coordinates.length > 0 ? coordinates : guideCoordinates;
        const initialCenter: [number, number] =
          activeMarker ?? seedCoords[seedCoords.length - 1] ?? [73.8567, 18.5204];
        const initialZoom = seedCoords.length > 0 || activeMarker ? 14 : 11;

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

        map.on("click", (e) => {
          onMapClickRef.current?.([e.lngLat.lng, e.lngLat.lat]);
        });

        map.on("load", () => {
          if (disposed || !map) return;

          // Dashed cyan guide route layer (rendered beneath active GPS trail)
          map.addSource("stride-guide-route", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
          });

          map.addLayer({
            id: "stride-guide-line",
            type: "line",
            source: "stride-guide-route",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": "#38BDF8",
              "line-width": 4,
              "line-dasharray": [2, 2],
              "line-opacity": 0.85,
            },
          });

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
      ghostMarkerRef.current?.remove();
      startMarkerRef.current?.remove();
      endMarkerRef.current?.remove();
      photoMarkersRef.current.forEach((m) => m.remove());
      photoMarkersRef.current.clear();
      activeMarkerRef.current = null;
      ghostMarkerRef.current = null;
      startMarkerRef.current = null;
      endMarkerRef.current = null;
      map?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    const map = mapRef.current;
    const maplibregl = libRef.current;
    if (!map || !maplibregl || !mapReady) return;

    const guideSrc = map.getSource("stride-guide-route") as
      | { setData: (data: GeoJSON.FeatureCollection) => void }
      | undefined;
    const baseSrc = map.getSource("stride-route-base") as
      | { setData: (data: GeoJSON.FeatureCollection) => void }
      | undefined;
    const replaySrc = map.getSource("stride-route-replay") as
      | { setData: (data: GeoJSON.FeatureCollection) => void }
      | undefined;

    if (guideSrc) {
      guideSrc.setData({
        type: "FeatureCollection",
        features:
          guideCoordinates.length >= 2
            ? [
                {
                  type: "Feature",
                  properties: {},
                  geometry: { type: "LineString", coordinates: guideCoordinates },
                },
              ]
            : [],
      });
    }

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

    if (replaySrc && !replayActiveRef.current) {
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

    const pinSource = coordinates.length > 0 ? coordinates : guideCoordinates;
    if (pinSource.length >= 1) {
      if (!startMarkerRef.current) {
        const el = document.createElement("div");
        el.className = "h-3.5 w-3.5 rounded-full bg-emerald-400 border-2 border-slate-950 shadow";
        startMarkerRef.current = new maplibregl.Marker({ element: el })
          .setLngLat(pinSource[0])
          .addTo(map);
      } else {
        startMarkerRef.current.setLngLat(pinSource[0]);
      }
    } else if (startMarkerRef.current) {
      startMarkerRef.current.remove();
      startMarkerRef.current = null;
    }

    if (pinSource.length >= 2 && !followUser) {
      if (!endMarkerRef.current) {
        const el = document.createElement("div");
        el.className = "h-3.5 w-3.5 rounded-full bg-orange-500 border-2 border-white shadow";
        endMarkerRef.current = new maplibregl.Marker({ element: el })
          .setLngLat(pinSource[pinSource.length - 1])
          .addTo(map);
      } else {
        endMarkerRef.current.setLngLat(pinSource[pinSource.length - 1]);
      }
    } else if (endMarkerRef.current) {
      endMarkerRef.current.remove();
      endMarkerRef.current = null;
    }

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
    } else if (activeMarkerRef.current && !replayActiveRef.current) {
      activeMarkerRef.current.remove();
      activeMarkerRef.current = null;
    }

    if (ghostMarker) {
      if (!ghostMarkerRef.current) {
        const el = document.createElement("div");
        el.className =
          "h-4 w-4 rounded-full bg-violet-400 border-2 border-white shadow-[0_0_0_6px_rgba(167,139,250,0.3)]";
        ghostMarkerRef.current = new maplibregl.Marker({ element: el })
          .setLngLat(ghostMarker)
          .addTo(map);
      } else {
        ghostMarkerRef.current.setLngLat(ghostMarker);
      }
    } else if (ghostMarkerRef.current) {
      ghostMarkerRef.current.remove();
      ghostMarkerRef.current = null;
    }

    if (followUser && markerPos) {
      map.easeTo({ center: markerPos, zoom: Math.max(map.getZoom(), 15), duration: 400 });
    } else if (
      !followUser &&
      pinSource.length >= 2 &&
      replayIndex === null &&
      !replayActiveRef.current &&
      !onMapClickRef.current
    ) {
      const bounds = new maplibregl.LngLatBounds(pinSource[0], pinSource[0]);
      for (const c of pinSource) bounds.extend(c);
      map.fitBounds(bounds, { padding: 48, maxZoom: 16, duration: 500 });
    }
  }, [coordinates, guideCoordinates, ghostMarker, activeMarker, replayIndex, followUser, mapReady]);

  // Dedicated high-frequency 60 FPS replay trail & dot updater (zero map rebuild/re-bounds!)
  React.useEffect(() => {
    const map = mapRef.current;
    const maplibregl = libRef.current;
    if (!map || !maplibregl || !mapReady) return;
    if (replayTrail === null && replayMarker === null) return;

    const replaySrc = map.getSource("stride-route-replay") as
      | { setData: (data: GeoJSON.FeatureCollection) => void }
      | undefined;
    if (replaySrc && replayTrail !== null) {
      replaySrc.setData({
        type: "FeatureCollection",
        features:
          replayTrail.length >= 2
            ? [
                {
                  type: "Feature",
                  properties: {},
                  geometry: { type: "LineString", coordinates: replayTrail },
                },
              ]
            : [],
      });
    }

    if (replayMarker) {
      if (!activeMarkerRef.current) {
        const el = document.createElement("div");
        el.className =
          "h-4 w-4 rounded-full bg-sky-400 border-2 border-white shadow-[0_0_0_6px_rgba(56,189,248,0.28)]";
        activeMarkerRef.current = new maplibregl.Marker({ element: el })
          .setLngLat(replayMarker)
          .addTo(map);
      } else {
        activeMarkerRef.current.setLngLat(replayMarker);
      }
    }
  }, [replayMarker, replayTrail, mapReady]);

  // Keep route line/glow color synchronized when `color` prop updates after mount
  React.useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer("stride-route-glow")) {
      map.setPaintProperty("stride-route-glow", "line-color", color);
    }
    if (map.getLayer("stride-route-line")) {
      map.setPaintProperty("stride-route-line", "line-color", color);
    }
  }, [color, mapReady]);

  // Diff photo pin markers by ID so 1 Hz GPS ticks/replay frames never flicker images or close popups
  React.useEffect(() => {
    const map = mapRef.current;
    const maplibregl = libRef.current;
    if (!map || !maplibregl || !mapReady) return;

    const existing = photoMarkersRef.current;
    const nextIds = new Set<string>();

    for (const pin of photoPins) {
      if (pin.lat === null || pin.lng === null) continue;
      nextIds.add(pin.id);
      const currentMarker = existing.get(pin.id);
      if (currentMarker) {
        currentMarker.setLngLat([pin.lng, pin.lat]);
        continue;
      }
      const el = document.createElement("div");
      el.className =
        "h-8 w-8 overflow-hidden rounded-full border-2 border-white shadow-lg ring-2 ring-primary/60 cursor-pointer";
      const img = document.createElement("img");
      img.src = pin.url;
      img.alt = pin.caption || "Journal photo";
      img.className = "h-full w-full object-cover";
      el.appendChild(img);
      const marker = new maplibregl.Marker({ element: el }).setLngLat([pin.lng, pin.lat]);
      if (pin.caption) {
        marker.setPopup(new maplibregl.Popup({ offset: 18 }).setText(pin.caption));
      }
      marker.addTo(map);
      existing.set(pin.id, marker);
    }

    for (const [id, marker] of existing.entries()) {
      if (!nextIds.has(id)) {
        marker.remove();
        existing.delete(id);
      }
    }
  }, [photoPins, mapReady]);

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
      className={cn("relative overflow-hidden rounded-2xl bg-surface", className, onMapClick && "cursor-crosshair")}
      role="region"
      aria-label="Interactive GPS route map"
    />
  );
}
