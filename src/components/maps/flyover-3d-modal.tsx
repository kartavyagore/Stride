"use client";

import * as React from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  Camera,
  Pause,
  Play,
  RotateCcw,
  Video,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { GPS_GAP_THRESHOLD_SEC, haversineDistanceMeters } from "@/features/gps/engine";
import { getMapStyleUrl } from "@/lib/env";
import type { GpsPoint, JournalPhotoPin, UnitSystem } from "@/types/domain";
import {
  formatDistance,
  formatDuration,
  formatElevation,
  formatPace,
  formatSpeed,
} from "@/utils/format";

interface FlyoverFrame {
  lng: number;
  lat: number;
  cumDistM: number;
  elapsedSec: number;
  speedMps: number;
  paceSecPerKm: number | null;
  altitudeM: number | null;
  heartRate: number | null;
  bearingDeg: number;
}

function computeBearingDeg(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLng = toRad(lng2 - lng1);
  const y = Math.sin(dLng) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function lerpBearing(fromDeg: number, toDeg: number, t: number): number {
  let diff = ((toDeg - fromDeg + 540) % 360) - 180;
  return (fromDeg + diff * t + 360) % 360;
}

const EMPTY_PHOTOS: JournalPhotoPin[] = [];

function buildFlyoverFrames(points: GpsPoint[], fallbackCoords: Array<[number, number]>): FlyoverFrame[] {
  const accepted = points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq);
  const source: Array<{
    lng: number;
    lat: number;
    ts: number;
    seg: number;
    alt: number | null;
    spd: number | null;
    hr: number | null;
  }> =
    accepted.length >= 2
      ? accepted.map((p) => ({
          lng: p.lng,
          lat: p.lat,
          ts: p.timestampMs,
          seg: p.segmentIndex,
          alt: p.altitudeM,
          spd: p.speedMps,
          hr: p.heartRate,
        }))
      : fallbackCoords.map(([lng, lat], i) => ({
          lng,
          lat,
          ts: i * 1000,
          seg: 0,
          alt: null,
          spd: null,
          hr: null,
        }));

  if (source.length < 2) return [];

  // Downsample gently so drone camera remains buttery smooth even on 10,000+ pt workouts
  const maxFrames = 360;
  const step = Math.max(1, Math.ceil(source.length / maxFrames));
  const sampled = source.filter((_, idx) => idx % step === 0 || idx === source.length - 1);

  // Derive raw gap boundary timestamps from un-sampled points so downsampling never hides real gaps
  const gapStarts = new Set<number>();
  for (let i = 1; i < source.length; i++) {
    const dtSec = (source[i].ts - source[i - 1].ts) / 1000;
    if (source[i].seg !== source[i - 1].seg || dtSec > GPS_GAP_THRESHOLD_SEC) {
      gapStarts.add(source[i].ts);
    }
  }

  const frames: FlyoverFrame[] = [];
  let cumDist = 0;
  let lastBearing = 0;
  const startTs = sampled[0].ts;
  const maxSampledDtSec = Math.max(GPS_GAP_THRESHOLD_SEC, step * 5);

  for (let i = 0; i < sampled.length; i++) {
    const curr = sampled[i];
    const prev = i > 0 ? sampled[i - 1] : null;
    const rawDtSec = prev ? Math.max(0, (curr.ts - prev.ts) / 1000) : 0;
    const isGap =
      prev !== null &&
      (curr.seg !== prev.seg || gapStarts.has(curr.ts) || rawDtSec > maxSampledDtSec);

    const segDist =
      prev && !isGap ? haversineDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng) : 0;
    const segDt = prev ? Math.max(0.5, rawDtSec) : 1;
    if (prev && !isGap) cumDist += segDist;

    const lookAhead = sampled[Math.min(sampled.length - 1, i + 2)];
    const rawBearing =
      lookAhead && (lookAhead.lat !== curr.lat || lookAhead.lng !== curr.lng)
        ? computeBearingDeg(curr.lat, curr.lng, lookAhead.lat, lookAhead.lng)
        : lastBearing;
    const bearingDeg = i === 0 ? rawBearing : lerpBearing(lastBearing, rawBearing, 0.28);
    lastBearing = bearingDeg;

    const speedMps =
      curr.spd !== null && Number.isFinite(curr.spd) && curr.spd >= 0
        ? curr.spd
        : prev && !isGap && segDt > 0
          ? segDist / segDt
          : 0;
    const paceSecPerKm = speedMps > 0.25 ? 1000 / speedMps : null;

    frames.push({
      lng: curr.lng,
      lat: curr.lat,
      cumDistM: cumDist,
      elapsedSec: Math.max(0, (curr.ts - startTs) / 1000),
      speedMps,
      paceSecPerKm,
      altitudeM: curr.alt,
      heartRate: curr.hr,
      bearingDeg,
    });
  }

  return frames;
}

export function Flyover3DModal({
  title,
  points,
  fallbackCoords,
  photos = EMPTY_PHOTOS,
  unit = "km",
  accentColor = "#EA580C",
  open,
  onClose,
}: {
  title: string;
  points: GpsPoint[];
  fallbackCoords: Array<[number, number]>;
  photos?: JournalPhotoPin[];
  unit?: UnitSystem;
  accentColor?: string;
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

  const frames = React.useMemo(
    () => buildFlyoverFrames(points, fallbackCoords),
    [points, fallbackCoords]
  );

  const [mapReady, setMapReady] = React.useState(false);
  const [mapError, setMapError] = React.useState<string | null>(null);
  const [playing, setPlaying] = React.useState(true);
  const [speedMult, setSpeedMult] = React.useState<1 | 2 | 4>(1);
  const [progressIdx, setProgressIdx] = React.useState(0);
  const [recordingVideo, setRecordingVideo] = React.useState(false);

  const progressFloatRef = React.useRef(0);
  const lastRenderedIdxRef = React.useRef(0);
  const cancelRecordingRef = React.useRef(false);
  const currentFrame = frames[Math.min(frames.length - 1, Math.max(0, progressIdx))] ?? null;

  // Escape key & body scroll lock while modal is open
  React.useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        cancelRecordingRef.current = true;
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  // Initialize tilted 3D MapLibre scene
  React.useEffect(() => {
    if (!open || frames.length < 2) return;
    let disposed = false;
    let map: MapLibreMap | null = null;
    let loadFallbackTimer: number | null = null;

    setMapReady(false);
    setMapError(null);
    setProgressIdx(0);
    progressFloatRef.current = 0;
    lastRenderedIdxRef.current = 0;
    cancelRecordingRef.current = false;
    setPlaying(true);

    async function init() {
      if (!containerRef.current) return;
      try {
        const maplibregl = (await import("maplibre-gl")).default;
        if (disposed || !containerRef.current) return;

        map = new maplibregl.Map({
          container: containerRef.current,
          style: getMapStyleUrl(),
          center: [frames[0].lng, frames[0].lat],
          zoom: 16.2,
          pitch: 64,
          bearing: frames[0].bearingDeg,
          attributionControl: { compact: true },
          canvasContextAttributes: { preserveDrawingBuffer: true },
        });

        loadFallbackTimer = window.setTimeout(() => {
          if (!disposed && !mapRef.current) {
            setMapError("Map tiles took too long to load (offline or blocked).");
          }
        }, 12_000);

        map.on("error", (e) => {
          if (!disposed && !mapRef.current && e?.error) {
            setMapError("Unable to load 3D map style. Check your connection and try again.");
          }
        });

        map.on("load", () => {
          if (loadFallbackTimer !== null) {
            window.clearTimeout(loadFallbackTimer);
            loadFallbackTimer = null;
          }
          if (disposed || !map) return;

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

          const allCoords = frames.map((f) => [f.lng, f.lat] as [number, number]);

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
            .setLngLat([frames[0].lng, frames[0].lat])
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
      if (loadFallbackTimer !== null) window.clearTimeout(loadFallbackTimer);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      recorderRef.current = null;
      photoMarkersRef.current.forEach((m) => m.remove());
      photoMarkersRef.current = [];
      markerRef.current?.remove();
      markerRef.current = null;
      map?.remove();
      mapRef.current = null;
    };
  }, [open, frames, photos, accentColor]);

  // Smooth drone camera + trail updater
  const applyFrame = React.useCallback(
    (idx: number) => {
      const map = mapRef.current;
      const frame = frames[idx];
      if (!map || !frame) return;

      const trailSrc = map.getSource("flyover-trail") as
        | { setData: (data: GeoJSON.FeatureCollection) => void }
        | undefined;
      if (trailSrc) {
        const sliced = frames.slice(0, idx + 1).map((f) => [f.lng, f.lat]);
        trailSrc.setData({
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

      markerRef.current?.setLngLat([frame.lng, frame.lat]);

      map.jumpTo({
        center: [frame.lng, frame.lat],
        bearing: frame.bearingDeg,
        pitch: 64,
        zoom: 16.2,
      });
    },
    [frames]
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
    if (!open || !mapReady || !playing || frames.length < 2) return;
    lastTickRef.current = performance.now();

    const framesPerSec = 10 * speedMult; // ~15-35s cinematic flyover at 1x
    const step = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTickRef.current) / 1000);
      lastTickRef.current = now;

      const next = progressFloatRef.current + dtSec * framesPerSec;
      if (next >= frames.length - 1) {
        progressFloatRef.current = frames.length - 1;
        lastRenderedIdxRef.current = frames.length - 1;
        setProgressIdx(frames.length - 1);
        applyFrame(frames.length - 1);
        setPlaying(false);
        if (recorderRef.current && recorderRef.current.state !== "inactive") {
          recorderRef.current.stop();
        }
        return;
      }

      progressFloatRef.current = next;
      const idx = Math.floor(next);
      if (idx !== lastRenderedIdxRef.current) {
        lastRenderedIdxRef.current = idx;
        setProgressIdx(idx);
        applyFrame(idx);
      }
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [open, mapReady, playing, speedMult, frames.length, applyFrame]);

  const handleRestart = () => {
    progressFloatRef.current = 0;
    lastRenderedIdxRef.current = 0;
    setProgressIdx(0);
    applyFrame(0);
    setPlaying(true);
  };

  const handleScrub = (val: number) => {
    setPlaying(false);
    progressFloatRef.current = val;
    lastRenderedIdxRef.current = val;
    setProgressIdx(val);
    applyFrame(val);
  };

  const handleRecordVideo = () => {
    const map = mapRef.current;
    if (!map) return;
    const canvas = map.getCanvas();
    if (typeof canvas.captureStream !== "function" || typeof MediaRecorder === "undefined") {
      toast.error("Video recording isn't supported in this browser — use screen record instead.");
      return;
    }

    if (recordingVideo && recorderRef.current && recorderRef.current.state !== "inactive") {
      cancelRecordingRef.current = false;
      recorderRef.current.stop();
      return;
    }

    try {
      const stream = canvas.captureStream(30);
      const candidates = [
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
        "video/mp4",
      ];
      const supportedMime = candidates.find(
        (m) => typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(m)
      );
      const options = supportedMime ? { mimeType: supportedMime } : undefined;
      const recorder = new MediaRecorder(stream, options);
      const resolvedType = recorder.mimeType || supportedMime || "video/webm";
      const fileExt = resolvedType.includes("mp4") ? "mp4" : "webm";
      const chunks: BlobPart[] = [];
      cancelRecordingRef.current = false;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      recorder.onerror = () => {
        setRecordingVideo(false);
        recorderRef.current = null;
        toast.error("Video recording encountered an error and stopped.");
      };
      recorder.onstop = () => {
        setRecordingVideo(false);
        recorderRef.current = null;
        // Skip downloading partial video if modal closed/reset mid-recording
        if (cancelRecordingRef.current || chunks.length === 0) return;
        const blob = new Blob(chunks, { type: resolvedType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `stride-ai-3d-flyover.${fileExt}`;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
        toast.success(`3D Flyover video saved (.${fileExt})!`);
      };

      recorderRef.current = recorder;
      progressFloatRef.current = 0;
      lastRenderedIdxRef.current = 0;
      setProgressIdx(0);
      applyFrame(0);
      setSpeedMult(2);
      setPlaying(true);
      setRecordingVideo(true);
      recorder.start();
      toast.info(
        `Recording 3D map trail (.${fileExt}) — overlay HUD & photo pins aren't captured by canvas export.`
      );
    } catch {
      setRecordingVideo(false);
      recorderRef.current = null;
      toast.error("Could not start video recording on this device.");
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
            variant={recordingVideo ? "destructive" : "secondary"}
            onClick={handleRecordVideo}
            disabled={!mapReady}
          >
            <Video className="h-3.5 w-3.5" />
            {recordingVideo ? "Stop & Save" : "Save Video"}
          </Button>
          <Button
            size="icon"
            variant="secondary"
            onClick={() => {
              cancelRecordingRef.current = true;
              onClose();
            }}
            aria-label="Close 3D flyover"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>
      </div>

      {/* 3D MapLibre Canvas */}
      {frames.length < 2 ? (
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

      {/* Bottom Live Telemetry HUD + Controls */}
      <div className="pb-safe absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-4 pb-5 pt-10">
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
            onClick={() => (playing ? setPlaying(false) : progressIdx >= frames.length - 1 ? handleRestart() : setPlaying(true))}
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
            max={Math.max(1, frames.length - 1)}
            value={progressIdx}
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
