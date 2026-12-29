"use client";

import * as React from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  Camera,
  Download,
  Loader2,
  Mountain,
  Pause,
  Play,
  RotateCcw,
  Share2,
  Sun,
  Video,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  buildSmoothReplayTrack,
  damp,
  dampAngleDeg,
  sampleReplayAtDistance,
  type ReplaySample,
} from "@/features/gps/replay";
import {
  TERRARIUM_DEM_SOURCE_ID,
  TERRARIUM_DEM_SOURCE_SPEC,
  TERRARIUM_HILLSHADE_LAYER_ID,
  buildSunLightingConfig,
  computeSolarPosition,
  formatDecimalHour,
  solarMinutesToUtcDate,
} from "@/features/maps/solar-terrain";
import { saveMediaFile } from "@/features/share/native-share";
import { getMapStyleUrl } from "@/lib/env";
import type { GpsPoint, JournalPhotoPin, UnitSystem } from "@/types/domain";
import {
  formatDistance,
  formatDuration,
  formatElevation,
  formatPace,
  formatSpeed,
} from "@/utils/format";

function slugifyFilename(title: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned ? `stride-${cleaned}-3d-flyover` : "stride-ai-3d-flyover";
}

function stopMediaStream(stream: MediaStream | null) {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => track.stop());
  } catch {
    // ignore track cleanup errors
  }
}

interface ReadyVideo {
  blob: Blob;
  filename: string;
  mimeType: string;
  fileExt: string;
  sizeLabel: string;
}

const EMPTY_PHOTOS: JournalPhotoPin[] = [];

export function Flyover3DModal({
  title,
  points,
  fallbackCoords,
  photos = EMPTY_PHOTOS,
  unit = "km",
  accentColor = "#EA580C",
  startedAt,
  open,
  onClose,
}: {
  title: string;
  points: GpsPoint[];
  fallbackCoords: Array<[number, number]>;
  photos?: JournalPhotoPin[];
  unit?: UnitSystem;
  accentColor?: string;
  startedAt?: string;
  open: boolean;
  onClose: () => void;
}) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<MapLibreMap | null>(null);
  const markerRef = React.useRef<Marker | null>(null);
  const photoMarkersRef = React.useRef<Marker[]>([]);
  const rafRef = React.useRef<number | null>(null);
  const lastTickRef = React.useRef<number>(0);
  const recorderRef = React.useRef<MediaRecorder | null>(null);
  const captureStreamRef = React.useRef<MediaStream | null>(null);
  const recordDurationSecRef = React.useRef<number | null>(null);
  const finishStopTimerRef = React.useRef<number | null>(null);

  const track = React.useMemo(
    () => buildSmoothReplayTrack(points, fallbackCoords, { smoothingIterations: 2 }),
    [points, fallbackCoords]
  );
  const hasTrack = track.vertices.length >= 2 && track.totalDistanceM > 0;

  // Base cinematic duration (~16–28s at 1x) scaled gently by route length
  const baseDurationSec = React.useMemo(
    () => Math.min(28, Math.max(12, track.totalDistanceM / 140)),
    [track.totalDistanceM]
  );

  const [mapReady, setMapReady] = React.useState(false);
  const [mapError, setMapError] = React.useState<string | null>(null);
  const [playing, setPlaying] = React.useState(true);
  const [speedMult, setSpeedMult] = React.useState<1 | 2 | 4>(1);
  const [progressPermille, setProgressPermille] = React.useState(0); // 0..1000
  const [hudSample, setHudSample] = React.useState<ReplaySample | null>(null);
  const [recordingVideo, setRecordingVideo] = React.useState(false);
  const [savingVideo, setSavingVideo] = React.useState(false);
  const [readyVideo, setReadyVideo] = React.useState<ReadyVideo | null>(null);
  const [terrainEnabled, setTerrainEnabled] = React.useState(true);
  const [terrainExaggeration, setTerrainExaggeration] = React.useState<1 | 1.6 | 2.5>(1.6);
  const [showSunPanel, setShowSunPanel] = React.useState(false);
  const [customSolarMin, setCustomSolarMin] = React.useState<number | null>(null);

  // Route centroid + base UTC timestamp for exact NOAA solar geometry
  const routeCentroid = React.useMemo(() => {
    if (track.vertices.length === 0) return { lat: 18.5204, lng: 73.8567 };
    let latSum = 0;
    let lngSum = 0;
    for (const v of track.vertices) {
      latSum += v.lat;
      lngSum += v.lng;
    }
    return {
      lat: latSum / track.vertices.length,
      lng: lngSum / track.vertices.length,
    };
  }, [track.vertices]);

  const baseTimestampMs = React.useMemo(() => {
    if (startedAt) {
      const parsed = Date.parse(startedAt);
      if (Number.isFinite(parsed)) return parsed;
    }
    const firstAcceptedTs = points.find((p) => !p.isFilteredOut && Number.isFinite(p.timestampMs))?.timestampMs;
    const firstPtTs = points.find((p) => Number.isFinite(p.timestampMs))?.timestampMs;
    return firstAcceptedTs ?? firstPtTs ?? Date.now();
  }, [startedAt, points]);

  // Exact astronomical solar position at either real workout time (synced to replay progress)
  // or user-scrubbed local solar time slider
  const activeSolar = React.useMemo(() => {
    const activeDate =
      customSolarMin !== null
        ? solarMinutesToUtcDate(baseTimestampMs, customSolarMin, routeCentroid.lng)
        : new Date(baseTimestampMs + (hudSample?.elapsedSec ?? 0) * 1000);
    return computeSolarPosition(activeDate, routeCentroid.lat, routeCentroid.lng);
  }, [baseTimestampMs, customSolarMin, hudSample?.elapsedSec, routeCentroid.lat, routeCentroid.lng]);

  const lightingConfig = React.useMemo(
    () => buildSunLightingConfig(activeSolar, terrainExaggeration),
    [activeSolar, terrainExaggeration]
  );

  // Keep refs to initial lighting/terrain config so map load applies them immediately
  const terrainEnabledRef = React.useRef(terrainEnabled);
  const lightingConfigRef = React.useRef(lightingConfig);
  terrainEnabledRef.current = terrainEnabled;
  lightingConfigRef.current = lightingConfig;

  const progressRef = React.useRef(0); // continuous 0..1
  const camRef = React.useRef<{ lng: number; lat: number; bearing: number; pitch: number; zoom: number } | null>(null);
  const lastHudEmitMsRef = React.useRef(0);
  const cancelRecordingRef = React.useRef(false);
  const currentFrame = hudSample;

  const stopRecorderCleanly = React.useCallback((cancel: boolean) => {
    if (finishStopTimerRef.current !== null) {
      window.clearTimeout(finishStopTimerRef.current);
      finishStopTimerRef.current = null;
    }
    cancelRecordingRef.current = cancel;
    recordDurationSecRef.current = null;
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        if (rec.state === "recording" && typeof rec.requestData === "function") {
          rec.requestData();
        }
      } catch {
        // ignore requestData errors on older WebViews
      }
      try {
        rec.stop();
      } catch {
        stopMediaStream(captureStreamRef.current);
        captureStreamRef.current = null;
        recorderRef.current = null;
        setRecordingVideo(false);
      }
    } else if (cancel) {
      stopMediaStream(captureStreamRef.current);
      captureStreamRef.current = null;
      recorderRef.current = null;
      setRecordingVideo(false);
    }
  }, []);

  // Escape key & body scroll lock while modal is open
  React.useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        stopRecorderCleanly(true);
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose, stopRecorderCleanly]);

  // Initialize tilted 3D MapLibre scene
  React.useEffect(() => {
    if (!open || !hasTrack) return;
    let disposed = false;
    let map: MapLibreMap | null = null;
    let loadFallbackTimer: number | null = null;

    const first = track.vertices[0];
    setMapReady(false);
    setMapError(null);
    setProgressPermille(0);
    setHudSample(sampleReplayAtDistance(track, 0));
    setReadyVideo(null);
    setRecordingVideo(false);
    setSavingVideo(false);
    progressRef.current = 0;
    lastHudEmitMsRef.current = 0;
    cancelRecordingRef.current = false;
    recordDurationSecRef.current = null;
    camRef.current = {
      lng: first.lng,
      lat: first.lat,
      bearing: first.bearingDeg,
      pitch: 58,
      zoom: 15.6,
    };
    setPlaying(true);

    async function init() {
      if (!containerRef.current) return;
      try {
        const maplibregl = (await import("maplibre-gl")).default;
        if (disposed || !containerRef.current) return;

        map = new maplibregl.Map({
          container: containerRef.current,
          style: getMapStyleUrl(),
          center: [first.lng, first.lat],
          zoom: 15.6,
          pitch: 58,
          bearing: first.bearingDeg,
          attributionControl: { compact: true },
          canvasContextAttributes: { preserveDrawingBuffer: true },
        });

        loadFallbackTimer = window.setTimeout(() => {
          if (!disposed && !mapRef.current) {
            setMapError("Map tiles took too long to load (offline or blocked).");
          }
        }, 15_000);

        // Only abort if the style itself fails catastrophically (ignore individual missing tiles)
        map.on("style.error", () => {
          if (!disposed && !mapRef.current) {
            setMapError("Unable to load 3D map style. Check your connection and try again.");
          }
        });

        map.on("error", () => {
          // Keep rendering gracefully if an individual tile/glyph fails offline
        });

        map.on("load", () => {
          if (loadFallbackTimer !== null) {
            window.clearTimeout(loadFallbackTimer);
            loadFallbackTimer = null;
          }
          if (disposed || !map) return;

          // Real 3D Terrarium DEM elevation + directional hillshade + NOAA solar lighting
          try {
            if (!map.getSource(TERRARIUM_DEM_SOURCE_ID)) {
              map.addSource(TERRARIUM_DEM_SOURCE_ID, TERRARIUM_DEM_SOURCE_SPEC);
            }
            const styleLayers = map.getStyle()?.layers || [];
            const firstSymbolLayerId = styleLayers.find((l) => l.type === "symbol")?.id;
            if (!map.getLayer(TERRARIUM_HILLSHADE_LAYER_ID)) {
              map.addLayer(
                {
                  id: TERRARIUM_HILLSHADE_LAYER_ID,
                  type: "hillshade",
                  source: TERRARIUM_DEM_SOURCE_ID,
                  paint: {
                    ...lightingConfigRef.current.hillshade,
                  },
                },
                firstSymbolLayerId
              );
            }
            if (terrainEnabledRef.current) {
              map.setTerrain({
                source: TERRARIUM_DEM_SOURCE_ID,
                exaggeration: lightingConfigRef.current.terrainExaggeration,
              });
            }
            map.setLight(lightingConfigRef.current.light);
            map.setSky(lightingConfigRef.current.sky);
          } catch {
            // Safe ignore if terrain/sky unsupported on restricted WebGL drivers
          }

          // Add subtle 3D building extrusions whenever the vector style includes a building layer
          try {
            const style = map.getStyle();
            const hasBuildingSource = Object.entries(style.sources || {}).find(
              ([, src]) => src.type === "vector"
            );
            if (hasBuildingSource && !map.getLayer("stride-3d-buildings")) {
              const sourceId = hasBuildingSource[0];
              map.addLayer({
                id: "stride-3d-buildings",
                source: sourceId,
                "source-layer": "building",
                type: "fill-extrusion",
                minzoom: 14,
                paint: {
                  "fill-extrusion-color": "#1E293B",
                  "fill-extrusion-height": ["coalesce", ["get", "render_height"], ["get", "height"], 10],
                  "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
                  "fill-extrusion-opacity": 0.65,
                },
              });
            }
          } catch {
            // Safe ignore if style doesn't expose vector building source-layer
          }

          const allCoords = track.coords;

          map.addSource("flyover-base", {
            type: "geojson",
            data: {
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  properties: {},
                  geometry: { type: "LineString", coordinates: allCoords },
                },
              ],
            },
          });

          map.addLayer({
            id: "flyover-base-line",
            type: "line",
            source: "flyover-base",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": "#475569",
              "line-width": 4,
              "line-opacity": 0.55,
            },
          });

          map.addSource("flyover-trail", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
          });

          map.addLayer({
            id: "flyover-trail-glow",
            type: "line",
            source: "flyover-trail",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": accentColor,
              "line-width": 16,
              "line-opacity": 0.3,
            },
          });

          map.addLayer({
            id: "flyover-trail-core",
            type: "line",
            source: "flyover-trail",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": accentColor,
              "line-width": 6,
              "line-opacity": 1,
            },
          });

          // Glowing runner/drone marker
          const el = document.createElement("div");
          el.className =
            "h-5 w-5 rounded-full bg-white border-[3px] border-primary shadow-[0_0_24px_8px_rgba(234,88,12,0.55)]";
          markerRef.current = new maplibregl.Marker({ element: el })
            .setLngLat([first.lng, first.lat])
            .addTo(map);

          // Add pinned photo markers along the 3D flyover
          photoMarkersRef.current = [];
          for (const pin of photos) {
            if (pin.lat === null || pin.lng === null) continue;
            const pEl = document.createElement("div");
            pEl.className =
              "h-9 w-9 overflow-hidden rounded-full border-2 border-white shadow-lg ring-2 ring-primary/60";
            const img = document.createElement("img");
            img.src = pin.url;
            img.alt = pin.caption || "Journal photo";
            img.className = "h-full w-full object-cover";
            pEl.appendChild(img);
            const m = new maplibregl.Marker({ element: pEl })
              .setLngLat([pin.lng, pin.lat])
              .addTo(map);
            photoMarkersRef.current.push(m);
          }

          mapRef.current = map;
          setMapReady(true);
        });
      } catch (err) {
        if (!disposed) {
          setMapError(err instanceof Error ? err.message : "3D map renderer unavailable.");
        }
      }
    }

    void init();

    return () => {
      disposed = true;
      cancelRecordingRef.current = true;
      recordDurationSecRef.current = null;
      if (loadFallbackTimer !== null) window.clearTimeout(loadFallbackTimer);
      if (finishStopTimerRef.current !== null) {
        window.clearTimeout(finishStopTimerRef.current);
        finishStopTimerRef.current = null;
      }
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      recorderRef.current = null;
      stopMediaStream(captureStreamRef.current);
      captureStreamRef.current = null;
      photoMarkersRef.current.forEach((m) => m.remove());
      photoMarkersRef.current = [];
      markerRef.current?.remove();
      markerRef.current = null;
      map?.remove();
      mapRef.current = null;
      camRef.current = null;
    };
  }, [open, hasTrack, track, photos, accentColor]);

  // Live-update Terrarium 3D terrain exaggeration, sky atmosphere, light vector & hillshade shadows
  React.useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    try {
      if (terrainEnabled && map.getSource(TERRARIUM_DEM_SOURCE_ID)) {
        map.setTerrain({
          source: TERRARIUM_DEM_SOURCE_ID,
          exaggeration: lightingConfig.terrainExaggeration,
        });
      } else {
        map.setTerrain(null);
      }
      if (map.getLayer(TERRARIUM_HILLSHADE_LAYER_ID)) {
        map.setLayoutProperty(
          TERRARIUM_HILLSHADE_LAYER_ID,
          "visibility",
          terrainEnabled ? "visible" : "none"
        );
        const hs = lightingConfig.hillshade;
        map.setPaintProperty(
          TERRARIUM_HILLSHADE_LAYER_ID,
          "hillshade-illumination-direction",
          hs["hillshade-illumination-direction"]
        );
        map.setPaintProperty(
          TERRARIUM_HILLSHADE_LAYER_ID,
          "hillshade-exaggeration",
          hs["hillshade-exaggeration"]
        );
        map.setPaintProperty(
          TERRARIUM_HILLSHADE_LAYER_ID,
          "hillshade-shadow-color",
          hs["hillshade-shadow-color"]
        );
        map.setPaintProperty(
          TERRARIUM_HILLSHADE_LAYER_ID,
          "hillshade-highlight-color",
          hs["hillshade-highlight-color"]
        );
        map.setPaintProperty(
          TERRARIUM_HILLSHADE_LAYER_ID,
          "hillshade-accent-color",
          hs["hillshade-accent-color"]
        );
      }
      map.setLight(lightingConfig.light);
      map.setSky(lightingConfig.sky);
    } catch {
      // ignore if style is mid-teardown
    }
  }, [mapReady, terrainEnabled, lightingConfig]);

  // Buttery-smooth 60 FPS damped cinema-drone camera + interpolated glowing trail updater
  const applyProgress = React.useCallback(
    (progress01: number, dtSec: number, instant: boolean) => {
      const map = mapRef.current;
      if (!map || !hasTrack) return;

      const clamped = Math.max(0, Math.min(1, progress01));
      const targetDistM = clamped * track.totalDistanceM;
      const sample = sampleReplayAtDistance(track, targetDistM);
      if (!sample) return;

      // Update glowing trail ending right at the exact interpolated runner tip
      const trailSrc = map.getSource("flyover-trail") as
        | { setData: (data: GeoJSON.FeatureCollection) => void }
        | undefined;
      if (trailSrc) {
        trailSrc.setData({
          type: "FeatureCollection",
          features:
            sample.trailCoords.length >= 2
              ? [
                  {
                    type: "Feature",
                    properties: {},
                    geometry: { type: "LineString", coordinates: sample.trailCoords },
                  },
                ]
              : [],
        });
      }

      markerRef.current?.setLngLat([sample.lng, sample.lat]);

      // Lead-ahead camera target keeps the upcoming road clearly visible (like a real DJI drone!)
      const leadDistM = Math.min(45, Math.max(12, track.totalDistanceM * 0.02));
      const lookTarget = sampleReplayAtDistance(
        track,
        Math.min(track.totalDistanceM, targetDistM + leadDistM)
      ) ?? sample;

      // Gentle intro/outro zoom & pitch curve for a polished cinematic feel
      const introEase = Math.min(1, clamped / 0.08);
      const outroEase = Math.min(1, (1 - clamped) / 0.08);
      const cinematicFactor = Math.min(introEase, outroEase);
      const targetZoom = 15.5 + 0.75 * cinematicFactor;
      const targetPitch = 54 + 9 * cinematicFactor;

      const prevCam = camRef.current;
      if (!prevCam || instant) {
        camRef.current = {
          lng: lookTarget.lng,
          lat: lookTarget.lat,
          bearing: sample.bearingDeg,
          pitch: targetPitch,
          zoom: targetZoom,
        };
      } else {
        // Frame-rate-independent exponential spring damping eliminates ALL camera whip & shake
        camRef.current = {
          lng: damp(prevCam.lng, lookTarget.lng, 5.5, dtSec),
          lat: damp(prevCam.lat, lookTarget.lat, 5.5, dtSec),
          bearing: dampAngleDeg(prevCam.bearing, sample.bearingDeg, 2.4, dtSec),
          pitch: damp(prevCam.pitch, targetPitch, 3.0, dtSec),
          zoom: damp(prevCam.zoom, targetZoom, 3.0, dtSec),
        };
      }

      const cam = camRef.current;
      map.jumpTo({
        center: [cam.lng, cam.lat],
        bearing: cam.bearing,
        pitch: cam.pitch,
        zoom: cam.zoom,
      });

      // Explicitly nudge WebGL compositor so captureStream(30) receives every smooth frame
      if (typeof map.triggerRepaint === "function") {
        map.triggerRepaint();
      }

      // Throttle React HUD re-renders to ~15 Hz (WebGL canvas stays locked at full 60 FPS!)
      const nowMs = performance.now();
      if (instant || nowMs - lastHudEmitMsRef.current >= 66) {
        lastHudEmitMsRef.current = nowMs;
        setProgressPermille(Math.round(clamped * 1000));
        setHudSample(sample);
      }
    },
    [hasTrack, track]
  );

  // Pause/resume active MediaRecorder in sync with playback so paused frames aren't recorded
  React.useEffect(() => {
    const rec = recorderRef.current;
    if (!rec) return;
    try {
      if (!playing && rec.state === "recording") {
        rec.pause();
      } else if (playing && rec.state === "paused") {
        rec.resume();
      }
    } catch {
      // ignore on browsers without pause/resume support
    }
  }, [playing]);

  React.useEffect(() => {
    if (!open || !mapReady || !playing || !hasTrack) return;
    lastTickRef.current = performance.now();

    const step = (now: number) => {
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTickRef.current) / 1000));
      lastTickRef.current = now;

      const totalSec = recordDurationSecRef.current ?? baseDurationSec / speedMult;
      const next = progressRef.current + dtSec / Math.max(1, totalSec);

      if (next >= 1) {
        progressRef.current = 1;
        applyProgress(1, dtSec, true);
        setPlaying(false);
        if (recorderRef.current && recorderRef.current.state !== "inactive") {
          if (finishStopTimerRef.current !== null) {
            window.clearTimeout(finishStopTimerRef.current);
          }
          finishStopTimerRef.current = window.setTimeout(() => {
            finishStopTimerRef.current = null;
            stopRecorderCleanly(false);
          }, 300);
        }
        return;
      }

      progressRef.current = next;
      applyProgress(next, dtSec, false);
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [open, mapReady, playing, speedMult, hasTrack, baseDurationSec, applyProgress, stopRecorderCleanly]);

  const handleRestart = () => {
    if (finishStopTimerRef.current !== null) {
      window.clearTimeout(finishStopTimerRef.current);
      finishStopTimerRef.current = null;
    }
    progressRef.current = 0;
    applyProgress(0, 0, true);
    setPlaying(true);
  };

  const handleScrub = (permille: number) => {
    setPlaying(false);
    const p = Math.max(0, Math.min(1, permille / 1000));
    progressRef.current = p;
    applyProgress(p, 0, true);
  };

  const exportVideoBlob = React.useCallback(
    async (video: ReadyVideo, fromAutoStop: boolean) => {
      setSavingVideo(true);
      try {
        const res = await saveMediaFile({
          blob: video.blob,
          filename: video.filename,
          mimeType: video.mimeType,
          title: `${title} · 3D Flyover`,
          text: `3D route flyover for ${title} recorded with STRIDE AI`,
        });

        if (res.method === "cancelled") {
          toast.info("Video save cancelled — tap Download Video below to retry anytime.");
          return;
        }
        if (!res.ok) {
          toast.error(
            res.error ||
              "Could not auto-save video. Tap Download Video below to save it manually."
          );
          return;
        }

        if (res.method === "capacitor_native") {
          toast.success(`3D Flyover ready (${video.sizeLabel}) — save or share from sheet.`);
        } else if (fromAutoStop) {
          toast.success(
            `3D Flyover video ready (${video.sizeLabel}, .${video.fileExt})! Tap Download if blocked.`
          );
        } else {
          toast.success(`3D Flyover saved (${video.sizeLabel}, .${video.fileExt})!`);
        }
      } catch (err) {
        toast.error(
          err instanceof Error
            ? `Failed to save video: ${err.message}`
            : "Failed to save video. Tap Download Video below to retry."
        );
      } finally {
        setSavingVideo(false);
      }
    },
    [title]
  );

  const handleRecordVideo = () => {
    const map = mapRef.current;
    if (!map) return;

    if (recordingVideo && recorderRef.current && recorderRef.current.state !== "inactive") {
      stopRecorderCleanly(false);
      return;
    }

    const canvas = map.getCanvas();
    if (typeof canvas.captureStream !== "function" || typeof MediaRecorder === "undefined") {
      toast.error("Video recording isn't supported in this browser — use screen record instead.");
      return;
    }

    let stream: MediaStream;
    try {
      stream = canvas.captureStream(30);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === "SecurityError"
          ? "Map tiles blocked canvas recording (CORS SecurityError). Use screen record instead."
          : "Could not capture 3D map canvas on this device.";
      toast.error(msg);
      return;
    }

    if (stream.getVideoTracks().length === 0) {
      stopMediaStream(stream);
      toast.error("No video track available from the 3D map canvas.");
      return;
    }

    try {
      const candidates = [
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
        "video/mp4;codecs=avc1",
        "video/mp4",
      ];
      const supportedMime = candidates.find(
        (m) => typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(m)
      );
      const options = supportedMime ? { mimeType: supportedMime } : undefined;
      const recorder = new MediaRecorder(stream, options);
      const resolvedType = (recorder.mimeType || supportedMime || "video/webm").split(";")[0];
      const fileExt = resolvedType.includes("mp4") ? "mp4" : "webm";
      const filename = `${slugifyFilename(title)}.${fileExt}`;
      const chunks: BlobPart[] = [];
      cancelRecordingRef.current = false;
      setReadyVideo(null);

      captureStreamRef.current = stream;
      recorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      recorder.onerror = (event) => {
        stopMediaStream(captureStreamRef.current);
        captureStreamRef.current = null;
        recorderRef.current = null;
        recordDurationSecRef.current = null;
        setRecordingVideo(false);
        const detail =
          (event as Event & { error?: { message?: string } }).error?.message ||
          "Video encoder failed.";
        toast.error(`Recording failed: ${detail}`);
      };
      recorder.onstop = () => {
        stopMediaStream(captureStreamRef.current);
        captureStreamRef.current = null;
        recorderRef.current = null;
        recordDurationSecRef.current = null;
        setRecordingVideo(false);

        // Skip downloading partial video if modal closed/reset mid-recording
        if (cancelRecordingRef.current) return;

        const blob = new Blob(chunks, { type: resolvedType });
        if (blob.size === 0) {
          toast.error(
            "Recording produced an empty 0-byte video on this device. Try again or use screen record."
          );
          return;
        }

        const sizeMb = blob.size / (1024 * 1024);
        const sizeLabel =
          sizeMb >= 1 ? `${sizeMb.toFixed(1)} MB` : `${Math.max(1, Math.round(blob.size / 1024))} KB`;
        const video: ReadyVideo = { blob, filename, mimeType: resolvedType, fileExt, sizeLabel };
        setReadyVideo(video);
        void exportVideoBlob(video, true);
      };

      // Silky ~6–16s cinematic recording duration regardless of GPS point count
      recordDurationSecRef.current = Math.min(16, Math.max(6, track.totalDistanceM / 220));

      progressRef.current = 0;
      applyProgress(0, 0, true);
      setSpeedMult(1);
      setPlaying(true);
      setRecordingVideo(true);

      // 250ms timeslice prevents empty/0-byte recordings on mobile Chrome & Android WebView
      recorder.start(250);
      toast.info(
        `Recording smooth 3D flyover (.${fileExt}) — overlay HUD & photo pins aren't captured by canvas export.`
      );
    } catch (err) {
      stopMediaStream(stream);
      captureStreamRef.current = null;
      recorderRef.current = null;
      recordDurationSecRef.current = null;
      setRecordingVideo(false);
      toast.error(
        err instanceof Error && err.name === "SecurityError"
          ? "Map tiles blocked video export (CORS SecurityError). Use screen record instead."
          : "Could not start video recording on this device."
      );
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label="3D Flyover Replay"
    >
      {/* Top Overlay Header */}
      <div className="pt-safe absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/80 via-black/40 to-transparent px-4 pb-6 pt-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest text-primary">
            3D Drone Flyover
          </p>
          <h2 className="font-display text-2xl font-bold uppercase tracking-wide text-white">
            {title}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={showSunPanel ? "default" : "secondary"}
            onClick={() => setShowSunPanel((v) => !v)}
            disabled={!mapReady}
            aria-label="Toggle 3D terrain and sun controls"
          >
            <Sun className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sun &amp; DEM</span>
          </Button>
          <Button
            size="sm"
            variant={recordingVideo ? "destructive" : "secondary"}
            onClick={handleRecordVideo}
            disabled={!mapReady || savingVideo}
          >
            {savingVideo ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Video className="h-3.5 w-3.5" />
            )}
            {savingVideo
              ? "Saving…"
              : recordingVideo
                ? "Stop & Save"
                : "Save Video"}
          </Button>
          <Button
            size="icon"
            variant="secondary"
            onClick={() => {
              stopRecorderCleanly(true);
              onClose();
            }}
            aria-label="Close 3D flyover"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>
      </div>

      {/* 3D MapLibre Canvas */}
      {!hasTrack ? (
        <div className="flex h-full w-full items-center justify-center p-6 text-center text-sm text-slate-300">
          <div>
            <p className="font-semibold text-white">Not enough GPS points for a 3D flyover</p>
            <p className="mt-1 text-xs text-slate-400">
              Record at least two valid coordinates to preview the animated route replay.
            </p>
          </div>
        </div>
      ) : mapError ? (
        <div className="flex h-full w-full items-center justify-center p-6 text-center text-sm text-slate-300">
          <div>
            <p className="font-semibold text-white">3D Flyover unavailable</p>
            <p className="mt-1 text-xs text-slate-400">{mapError}</p>
          </div>
        </div>
      ) : (
        <div ref={containerRef} className="h-full w-full" />
      )}

      {/* Collapsible 3D Terrain DEM & NOAA Solar Lighting Panel */}
      {showSunPanel && mapReady && !recordingVideo && (
        <div className="absolute right-4 top-20 z-30 w-72 max-w-[calc(100vw-2rem)] space-y-3 rounded-2xl border border-white/15 bg-slate-950/90 p-3.5 text-xs text-slate-200 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-white">
              <Mountain className="h-3.5 w-3.5 text-primary" />
              3D Terrarium DEM
            </span>
            <button
              type="button"
              onClick={() => setTerrainEnabled((v) => !v)}
              className={`rounded-lg px-2 py-0.5 text-[10px] font-bold uppercase ${
                terrainEnabled ? "bg-accent text-slate-950" : "bg-white/10 text-slate-300"
              }`}
            >
              {terrainEnabled ? "On" : "Off"}
            </button>
          </div>

          {terrainEnabled && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">Elevation Scale</span>
              <div className="flex rounded-lg border border-white/10 bg-black/50 p-0.5 text-[10px] font-bold">
                {([1, 1.6, 2.5] as const).map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => setTerrainExaggeration(ex)}
                    className={`rounded px-2 py-0.5 ${
                      terrainExaggeration === ex ? "bg-primary text-white" : "text-slate-300"
                    }`}
                  >
                    {ex}×
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="h-px bg-white/10" />

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold text-white">
                <Sun className="h-3.5 w-3.5 text-amber-400" />
                Solar Shadow Math
              </span>
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                {lightingConfig.label}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 text-center text-[10px]">
              <div className="rounded-lg bg-white/5 p-1.5">
                <p className="text-slate-400">Elev</p>
                <p className="font-mono font-bold text-white">
                  {activeSolar.elevationDeg.toFixed(1)}°
                </p>
              </div>
              <div className="rounded-lg bg-white/5 p-1.5">
                <p className="text-slate-400">Azimuth</p>
                <p className="font-mono font-bold text-white">
                  {activeSolar.azimuthDeg.toFixed(0)}°
                </p>
              </div>
              <div className="rounded-lg bg-white/5 p-1.5">
                <p className="text-slate-400">Solar</p>
                <p className="font-mono font-bold text-white">
                  {formatDecimalHour(activeSolar.localSolarHour)}
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[10px] text-slate-400">
              <span>Scrub Sun Time</span>
              <span>
                {customSolarMin === null ? "Actual Workout Time" : formatDecimalHour(customSolarMin / 60)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1439}
              step={5}
              value={customSolarMin ?? Math.round(activeSolar.localSolarHour * 60)}
              onChange={(e) => setCustomSolarMin(Number(e.target.value))}
              aria-label="Solar time of day"
              className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-white/20 accent-amber-400"
            />
            <div className="flex flex-wrap gap-1 pt-1">
              <button
                type="button"
                onClick={() => setCustomSolarMin(null)}
                className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                  customSolarMin === null ? "bg-amber-400 text-slate-950" : "bg-white/10 text-slate-300"
                }`}
              >
                Workout
              </button>
              <button
                type="button"
                onClick={() => setCustomSolarMin(6 * 60 + 20)}
                className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-slate-300 hover:bg-white/20"
              >
                Dawn
              </button>
              <button
                type="button"
                onClick={() => setCustomSolarMin(12 * 60)}
                className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-slate-300 hover:bg-white/20"
              >
                Noon
              </button>
              <button
                type="button"
                onClick={() => setCustomSolarMin(17 * 60 + 45)}
                className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-slate-300 hover:bg-white/20"
              >
                Golden Hr
              </button>
            </div>
          </div>

          <p className="text-[10px] text-slate-500">
            DEM: AWS Terrarium · Sun: NOAA solar equations (calculated from route centroid &amp; timestamp)
          </p>
        </div>
      )}

      {/* Bottom Live Telemetry HUD + Controls */}
      <div className="pb-safe absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-4 pb-5 pt-10">
        {readyVideo && !recordingVideo && (
          <div className="mx-auto mb-3 flex max-w-2xl flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/40 bg-accent/15 px-3 py-2 text-xs text-emerald-100 backdrop-blur-md">
            <span className="font-semibold">
              Video ready ({readyVideo.sizeLabel}, .{readyVideo.fileExt})
            </span>
            <Button
              size="sm"
              variant="accent"
              disabled={savingVideo}
              onClick={() => void exportVideoBlob(readyVideo, false)}
            >
              {savingVideo ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" />
                  <Share2 className="h-3.5 w-3.5" />
                </>
              )}
              {savingVideo ? "Saving…" : "Download / Share Ready Video"}
            </Button>
          </div>
        )}

        {currentFrame && (
          <div className="mx-auto mb-4 grid max-w-2xl grid-cols-4 gap-2 text-center">
            <div className="rounded-xl border border-white/10 bg-black/50 p-2 backdrop-blur-md">
              <p className="text-[9px] uppercase tracking-wider text-slate-400">Dist</p>
              <p className="metric-value text-lg font-bold text-white">
                {formatDistance(currentFrame.cumDistM, unit)}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/50 p-2 backdrop-blur-md">
              <p className="text-[9px] uppercase tracking-wider text-slate-400">Pace</p>
              <p className="metric-value text-lg font-bold text-accent">
                {formatPace(currentFrame.paceSecPerKm, unit)}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/50 p-2 backdrop-blur-md">
              <p className="text-[9px] uppercase tracking-wider text-slate-400">
                {currentFrame.altitudeM !== null ? "Elev" : "Speed"}
              </p>
              <p className="metric-value text-lg font-bold text-white">
                {currentFrame.altitudeM !== null
                  ? formatElevation(currentFrame.altitudeM, unit)
                  : formatSpeed(currentFrame.speedMps, unit)}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/50 p-2 backdrop-blur-md">
              <p className="text-[9px] uppercase tracking-wider text-slate-400">
                {currentFrame.heartRate !== null ? "HR" : "Time"}
              </p>
              <p className="metric-value text-lg font-bold text-orange-300">
                {currentFrame.heartRate !== null
                  ? `${currentFrame.heartRate}`
                  : formatDuration(currentFrame.elapsedSec)}
              </p>
            </div>
          </div>
        )}

        <div className="mx-auto flex max-w-2xl items-center gap-3">
          <Button
            size="icon"
            onClick={() => (playing ? setPlaying(false) : progressRef.current >= 0.999 ? handleRestart() : setPlaying(true))}
            disabled={!mapReady}
            aria-label={playing ? "Pause flyover" : "Play flyover"}
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </Button>
          <Button size="icon" variant="secondary" onClick={handleRestart} disabled={!mapReady} aria-label="Restart flyover">
            <RotateCcw className="h-4 w-4" />
          </Button>

          <input
            type="range"
            min={0}
            max={1000}
            value={progressPermille}
            onChange={(e) => handleScrub(Number(e.target.value))}
            aria-label="Flyover progress"
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-lg bg-white/20 accent-primary"
          />

          <div className="flex rounded-xl border border-white/15 bg-black/60 p-0.5 text-[11px] font-bold">
            {([1, 2, 4] as const).map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => setSpeedMult(spd)}
                className={`rounded-lg px-2 py-1 ${
                  speedMult === spd ? "bg-primary text-white" : "text-slate-300"
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>
        </div>

        {photos.length > 0 && (
          <p className="mt-2 flex items-center justify-center gap-1.5 text-[11px] text-slate-300">
            <Camera className="h-3 w-3 text-primary" />
            {photos.length} pinned journal photo{photos.length === 1 ? "" : "s"} shown along the 3D route
          </p>
        )}
      </div>
    </div>
  );
}
