"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bike,
  Bluetooth,
  BluetoothConnected,
  CheckCircle2,
  CloudOff,
  CloudUpload,
  Copy,
  Footprints,
  Ghost,
  HeartPulse,
  Loader2,
  Lock,
  Mountain,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Square,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  Wifi,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { RouteMap } from "@/components/maps/route-map";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import { getHeartRateZone } from "@/features/analytics/sports-science";
import {
  appendLocalGpsPoint,
  deleteLocalSession,
  getLocalSessionPoints,
  getRecoverableSessions,
  saveLocalSession,
} from "@/features/gps/db";
import { evaluateGpsPoint, haversineDistanceMeters } from "@/features/gps/engine";
import { GpsKalmanFilter } from "@/features/gps/kalman";
import {
  finalizeRemoteActivity,
  registerBackgroundSyncTag,
  syncSessionBatch,
} from "@/features/gps/sync";
import { TelemetryShieldPill } from "@/components/tracking/telemetry-shield-pill";
import {
  isNativeBackgroundGpsAvailable,
  openNativeLocationSettings,
  startNativeBackgroundGps,
  stopNativeBackgroundGps,
} from "@/features/gps/native-bg";
import { getOfflineRoute } from "@/features/routes/offline-db";
import { computeRouteGuidance } from "@/features/routes/routing";
import { computeGhostPacerState } from "@/features/routes/segments";
import { decodePolyline } from "@/features/gps/engine";
import { announceSplitCue, speakCue } from "@/features/sensors/audio-cues";
import { triggerHaptic } from "@/features/sensors/haptics";
import {
  BluetoothHeartRateMonitor,
  isWebBluetoothSupported,
  type BleSensorState,
} from "@/features/sensors/bluetooth-hr";
import { useTrackingStore } from "@/stores/tracking-store";
import type {
  GpsPoint,
  SportType,
  TrackingSessionSnapshot,
  UnitSystem,
  VisibilityLevel,
} from "@/types/domain";
import {
  formatDistanceValue,
  formatDuration,
  formatElevation,
  formatPace,
  formatSpeed,
} from "@/utils/format";

const SPORTS: Array<{ id: SportType; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "running", label: "Run", icon: Zap },
  { id: "walking", label: "Walk", icon: Footprints },
  { id: "hiking", label: "Hike", icon: Mountain },
  { id: "cycling", label: "Ride", icon: Bike },
];

export function LiveTracker({
  unit = "km",
  defaultVisibility = "followers",
  canSyncCloud = true,
  maxHeartRate = 190,
  guideRouteId,
  ghostActivityId,
  initialSport,
}: {
  unit?: UnitSystem;
  defaultVisibility?: VisibilityLevel;
  canSyncCloud?: boolean;
  maxHeartRate?: number;
  guideRouteId?: string;
  ghostActivityId?: string;
  initialSport?: SportType;
}) {
  const router = useRouter();
  const store = useTrackingStore();

  // Apply ?sport= query param cleanly on mount only while idle (never mid-workout)
  React.useEffect(() => {
    if (!initialSport) return;
    if (useTrackingStore.getState().status === "idle") {
      useTrackingStore.getState().setSportType(initialSport);
    }
  }, [initialSport]);

  const watchIdRef = React.useRef<number | null>(null);
  const nativeWatcherIdRef = React.useRef<string | null>(null);
  const nativeWatchGenRef = React.useRef(0);
  const [isNativeBg, setIsNativeBg] = React.useState(false);
  const wakeLockRef = React.useRef<{
    release: () => Promise<void>;
    addEventListener?: (type: string, cb: () => void) => void;
  } | null>(null);
  const syncTimerRef = React.useRef<number | null>(null);
  const beaconTimerRef = React.useRef<number | null>(null);
  const beaconToggleBusyRef = React.useRef(false);
  const heartbeatTimerRef = React.useRef<number | null>(null);
  const lastFixAtMsRef = React.useRef<number>(0);
  const gpsQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const syncingRef = React.useRef(false);
  const kalmanRef = React.useRef(new GpsKalmanFilter(1.5));
  const bleMonitorRef = React.useRef<BluetoothHeartRateMonitor | null>(null);
  const latestBpmRef = React.useRef<number | null>(null);
  const bleLastUpdatedRef = React.useRef<number | null>(null);
  const lastSplitAnnouncedRef = React.useRef(0);
  const slowTicksRef = React.useRef(0);
  const autoPausedRef = React.useRef(false);
  const lastAutoPauseFixRef = React.useRef<{ lat: number; lng: number; timestampMs: number } | null>(null);
  const pocketUnlockTapRef = React.useRef<number>(0);
  const pocketHoldTimerRef = React.useRef<number | null>(null);
  const guidanceIndexRef = React.useRef<number>(0);
  const [pocketUnlockHolding, setPocketUnlockHolding] = React.useState(false);

  const [recoverable, setRecoverable] = React.useState<TrackingSessionSnapshot | null>(null);
  const [showSaveModal, setShowSaveModal] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [visibility, setVisibility] = React.useState<VisibilityLevel>(defaultVisibility);
  const [rpe, setRpe] = React.useState<number | null>(null);
  const [saving, setSaving] = React.useState(false);

  // Advanced live features
  const [bleSupported, setBleSupported] = React.useState(false);
  const [bleState, setBleState] = React.useState<BleSensorState>({
    connected: false,
    deviceName: null,
    batteryPct: null,
    bpm: null,
    lastUpdatedMs: null,
    error: null,
  });
  const [audioCues, setAudioCues] = React.useState(true);
  const [autoPause, setAutoPause] = React.useState(false);
  const [useKalman, setUseKalman] = React.useState(true);
  const [beaconToken, setBeaconToken] = React.useState<string | null>(null);
  const [beaconEnabled, setBeaconEnabled] = React.useState(false);
  const [pocketMode, setPocketMode] = React.useState(false);
  const [wakeLockActive, setWakeLockActive] = React.useState(false);
  const [guideRoute, setGuideRoute] = React.useState<{
    name: string;
    geometry: Array<[number, number]>;
  } | null>(null);
  const [ghostActivity, setGhostActivity] = React.useState<{
    title: string;
    distanceMeters: number;
    movingTimeSec: number;
    geometry: Array<[number, number]>;
  } | null>(null);

  // Load Ghost Pacer target activity when `?ghostActivityId=` is provided
  React.useEffect(() => {
    if (!ghostActivityId || !canSyncCloud) return;
    let active = true;
    void (async () => {
      try {
        const res = await fetch(`/api/activities/${encodeURIComponent(ghostActivityId)}`);
        if (!res.ok || !active) return;
        const data = await res.json();
        const act = data.activity;
        if (!act) return;
        const acceptedGeom: Array<[number, number]> = Array.isArray(act.points)
          ? act.points
              .filter((p: { isFilteredOut?: boolean }) => !p.isFilteredOut)
              .map((p: { lng: number; lat: number }) => [p.lng, p.lat])
          : [];
        const geom: Array<[number, number]> =
          acceptedGeom.length >= 2
            ? acceptedGeom
            : act.summaryPolyline
              ? decodePolyline(act.summaryPolyline).map(([lat, lng]) => [lng, lat])
              : [];
        if (geom.length >= 2 && act.movingTimeSec > 0 && active) {
          setGhostActivity({
            title: act.title,
            distanceMeters: Number(act.distanceMeters),
            movingTimeSec: Number(act.movingTimeSec),
            geometry: geom,
          });
          setGuideRoute((prev) => prev ?? { name: `Ghost: ${act.title}`, geometry: geom });
          toast.success(`Ghost Pacer loaded: racing "${act.title}"!`);
        }
      } catch {
        // non-fatal
      }
    })();
    return () => {
      active = false;
    };
  }, [ghostActivityId, canSyncCloud]);

  const ghostState = React.useMemo(() => {
    if (!ghostActivity || store.status === "idle") return null;
    return computeGhostPacerState({
      activeTimeSec: store.activeTimeSec,
      currentDistanceMeters: store.distanceMeters,
      ghostTotalDistanceMeters: ghostActivity.distanceMeters,
      ghostTotalMovingTimeSec: ghostActivity.movingTimeSec,
      ghostGeometry: ghostActivity.geometry,
    });
  }, [ghostActivity, store.status, store.activeTimeSec, store.distanceMeters]);

  // Load offline or cloud guided route if `?routeId=` was provided from Routes Studio
  React.useEffect(() => {
    if (!guideRouteId) return;
    let active = true;
    void (async () => {
      const offline = await getOfflineRoute(guideRouteId);
      if (offline && active) {
        setGuideRoute({ name: offline.name, geometry: offline.geometry });
        toast.success(`Loaded offline guide route: ${offline.name}`);
        return;
      }
      if (!canSyncCloud) return;
      try {
        const res = await fetch(`/api/routes/${encodeURIComponent(guideRouteId)}`);
        if (res.ok && active) {
          const data = await res.json();
          if (data.route?.geometry) {
            setGuideRoute({ name: data.route.name, geometry: data.route.geometry });
            toast.success(`Loaded guide route: ${data.route.name}`);
          }
        }
      } catch {
        // non-fatal offline
      }
    })();
    return () => {
      active = false;
    };
  }, [guideRouteId, canSyncCloud]);

  const guidance = React.useMemo(() => {
    if (!guideRoute || !store.lastPoint) return null;
    const res = computeRouteGuidance(
      store.lastPoint.lat,
      store.lastPoint.lng,
      guideRoute.geometry,
      { previousIndex: guidanceIndexRef.current }
    );
    guidanceIndexRef.current = res.nearestIndex;
    return res;
  }, [guideRoute, store.lastPoint]);

  // Live refs so watchPosition never reads stale closure values when toggled mid-workout
  const audioCuesRef = React.useRef(audioCues);
  const autoPauseSettingRef = React.useRef(autoPause);
  const useKalmanRef = React.useRef(useKalman);
  const unitRef = React.useRef(unit);
  React.useEffect(() => {
    audioCuesRef.current = audioCues;
  }, [audioCues]);
  React.useEffect(() => {
    autoPauseSettingRef.current = autoPause;
  }, [autoPause]);
  React.useEffect(() => {
    useKalmanRef.current = useKalman;
  }, [useKalman]);
  React.useEffect(() => {
    unitRef.current = unit;
  }, [unit]);

  React.useEffect(() => {
    setBleSupported(isWebBluetoothSupported());
    setIsNativeBg(isNativeBackgroundGpsAvailable());
    bleMonitorRef.current = new BluetoothHeartRateMonitor();
    return () => {
      bleMonitorRef.current?.disconnect();
    };
  }, []);

  React.useEffect(() => {
    let mounted = true;
    getRecoverableSessions().then((sessions) => {
      if (mounted && sessions.length > 0 && !useTrackingStore.getState().sessionId) {
        setRecoverable(sessions[0]);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  React.useEffect(() => {
    const updateOnline = () => {
      useTrackingStore.getState().setOnline(navigator.onLine);
      if (navigator.onLine) {
        void flushSyncQueue();
      }
    };
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === "STRIDE_FLUSH_GPS_QUEUE") {
        void flushSyncQueue();
      }
    };
    navigator.serviceWorker?.addEventListener("message", handleSwMessage);

    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      navigator.serviceWorker?.removeEventListener("message", handleSwMessage);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSyncCloud]);

  // Warn before accidentally closing/reloading tab during an active workout
  React.useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const s = useTrackingStore.getState();
      if (s.status === "recording" || s.status === "paused" || s.status === "interrupted") {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  React.useEffect(() => {
    const onVisibilityChange = () => {
      const s = useTrackingStore.getState();
      if (s.status !== "recording" && s.status !== "interrupted") return;
      // Inside the Capacitor Android APK, the OS Foreground Location Service keeps
      // recording while the screen is locked — do not mark the session interrupted!
      if (isNativeBackgroundGpsAvailable() && nativeWatcherIdRef.current) {
        if (!document.hidden) {
          void flushSyncQueue();
        }
        return;
      }
      if (document.hidden) {
        s.markInterrupted(Date.now(), "visibility_hidden");
        s.setVisibilityWarning(true);
        const snap = s.getSnapshot();
        if (snap) void saveLocalSession(snap);
      } else {
        // Re-acquire Wake Lock and probe GPS immediately upon returning to Chrome!
        void requestWakeLock();
        void flushSyncQueue();
        if (Date.now() - lastFixAtMsRef.current > 8_000) {
          startGpsWatch();
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    const interval = window.setInterval(() => {
      useTrackingStore.getState().tickClock(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  React.useEffect(() => {
    return () => {
      nativeWatchGenRef.current += 1;
      if (watchIdRef.current !== null && typeof navigator !== "undefined") {
        navigator.geolocation?.clearWatch(watchIdRef.current);
      }
      if (nativeWatcherIdRef.current) {
        void stopNativeBackgroundGps(nativeWatcherIdRef.current);
        nativeWatcherIdRef.current = null;
      }
      if (syncTimerRef.current !== null) window.clearInterval(syncTimerRef.current);
      if (beaconTimerRef.current !== null) window.clearInterval(beaconTimerRef.current);
      if (heartbeatTimerRef.current !== null) window.clearInterval(heartbeatTimerRef.current);
      if (pocketHoldTimerRef.current !== null) window.clearTimeout(pocketHoldTimerRef.current);
      void wakeLockRef.current?.release().catch(() => {});
    };
  }, []);

  const handleToggleBle = async () => {
    if (!bleMonitorRef.current) return;
    if (bleState.connected) {
      bleMonitorRef.current.disconnect();
      latestBpmRef.current = null;
      bleLastUpdatedRef.current = null;
      toast.info("Heart rate sensor disconnected.");
      return;
    }

    const res = await bleMonitorRef.current.connect(
      (reading) => {
        latestBpmRef.current = reading.bpm;
        bleLastUpdatedRef.current = reading.timestampMs;
      },
      (state) => {
        if (!state.connected) {
          latestBpmRef.current = null;
          bleLastUpdatedRef.current = null;
        }
        setBleState(state);
      }
    );
    if (res.connected) {
      toast.success(`Paired ${res.deviceName || "Mi Band 3"}! Recording live BPM.`);
      speakCue("Heart rate sensor connected", audioCuesRef.current);
    } else if (res.error) {
      toast.error(res.error);
    }
  };

  const pushBeaconUpdate = React.useCallback(async () => {
    const s = useTrackingStore.getState();
    if (!canSyncCloud || !s.sessionId) return;
    try {
      const res = await fetch("/api/beacon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: s.sessionId,
          sportType: s.sportType,
          title: `${s.sportType.charAt(0).toUpperCase() + s.sportType.slice(1)} Live`,
          lat: s.lastPoint?.lat ?? null,
          lng: s.lastPoint?.lng ?? null,
          distanceMeters: s.distanceMeters,
          elapsedSec: s.elapsedTimeSec,
          paceSecPerKm: s.avgPaceSecPerKm,
          heartRate: latestBpmRef.current,
          trailCoords: s.acceptedCoords.slice(-250),
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setBeaconToken(data.token);
      }
    } catch {
      // Non-fatal while offline
    }
  }, [canSyncCloud]);

  const handleToggleBeacon = async () => {
    if (!canSyncCloud) {
      toast.error("Supabase must be configured to share a Live Safety Beacon link.");
      return;
    }
    if (beaconToggleBusyRef.current) return;
    beaconToggleBusyRef.current = true;
    try {
      if (beaconEnabled) {
        setBeaconEnabled(false);
        if (beaconTimerRef.current !== null) {
          window.clearInterval(beaconTimerRef.current);
          beaconTimerRef.current = null;
        }
        if (store.sessionId) {
          await fetch(`/api/beacon?sessionId=${encodeURIComponent(store.sessionId)}`, {
            method: "DELETE",
          }).catch(() => {});
        }
        setBeaconToken(null);
        toast.info("Live Safety Beacon stopped.");
        return;
      }

      if (beaconTimerRef.current !== null) {
        window.clearInterval(beaconTimerRef.current);
        beaconTimerRef.current = null;
      }
      setBeaconEnabled(true);
      await pushBeaconUpdate();
      beaconTimerRef.current = window.setInterval(() => {
        void pushBeaconUpdate();
      }, 10_000);
      toast.success("Live Safety Beacon enabled! Share the link with family or friends.");
    } finally {
      beaconToggleBusyRef.current = false;
    }
  };

  const requestWakeLock = async () => {
    try {
      if ("wakeLock" in navigator) {
        const nav = navigator as Navigator & {
          wakeLock?: {
            request: (type: "screen") => Promise<{
              release: () => Promise<void>;
              addEventListener: (type: string, cb: () => void) => void;
            }>;
          };
        };
        const sentinel = await nav.wakeLock?.request("screen");
        if (sentinel) {
          wakeLockRef.current = sentinel;
          setWakeLockActive(true);
          sentinel.addEventListener("release", () => {
            setWakeLockActive(false);
          });
        }
      }
    } catch {
      setWakeLockActive(false);
    }
  };

  const releaseWakeLock = async () => {
    try {
      await wakeLockRef.current?.release();
    } catch {
      // ignore
    } finally {
      wakeLockRef.current = null;
      setWakeLockActive(false);
    }
  };

  const flushSyncQueue = React.useCallback(async () => {
    const s = useTrackingStore.getState();
    if (!canSyncCloud || !s.sessionId || !s.startedAtMs || syncingRef.current) return;
    if (s.points.length === 0) return;

    syncingRef.current = true;
    const writeVersionAtStart = s.localWriteVersion;
    s.setSyncState("syncing", s.unsyncedCount);
    try {
      const result = await syncSessionBatch(
        s.sessionId,
        s.sportType,
        new Date(s.startedAtMs).toISOString()
      );
      if (result.error) {
        s.setSyncState("error", result.remainingCount, result.error, writeVersionAtStart);
        if (result.offline) {
          await registerBackgroundSyncTag();
        }
      } else {
        s.setSyncState("synced", result.remainingCount, null, writeVersionAtStart);
      }
    } finally {
      syncingRef.current = false;
    }
  }, [canSyncCloud]);

  const stopGpsWatch = () => {
    nativeWatchGenRef.current += 1;
    if (watchIdRef.current !== null) {
      navigator.geolocation?.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (nativeWatcherIdRef.current) {
      void stopNativeBackgroundGps(nativeWatcherIdRef.current);
      nativeWatcherIdRef.current = null;
    }
    if (syncTimerRef.current !== null) {
      window.clearInterval(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    if (heartbeatTimerRef.current !== null) {
      window.clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
    void releaseWakeLock();
  };

  const handleGpsPosition = (position: GeolocationPosition) => {
    // Serialize async processing so concurrent ticks never collide on nextSeq or lastPoint.
    // Always catch errors so a single transient failure (e.g. IndexedDB Abort/Quota)
    // can never permanently break the promise chain and kill GPS tracking.
    gpsQueueRef.current = gpsQueueRef.current.then(async () => {
      try {
        const s = useTrackingStore.getState();
        const isAutoPaused = s.status === "paused" && autoPausedRef.current;
        if (s.status !== "recording" && s.status !== "interrupted" && !isAutoPaused) return;

        const nowMs = position.timestamp || Date.now();
        lastFixAtMsRef.current = Date.now();

        const rawLat = position.coords.latitude;
        const rawLng = position.coords.longitude;
        const rawAccuracyM = Number.isFinite(position.coords.accuracy)
          ? position.coords.accuracy
          : null;
        // Clamp accuracy/altitude/speed sent to storage & sync so a single outlier fix
        // can never trigger HTTP 400 and poison an entire batch.
        const accuracyM =
          rawAccuracyM !== null ? Math.max(0, Math.min(10_000, rawAccuracyM)) : null;

        const prevAccepted = s.lastPoint
          ? {
              lat: s.lastPoint.rawLat ?? s.lastPoint.lat,
              lng: s.lastPoint.rawLng ?? s.lastPoint.lng,
              timestampMs: s.lastPoint.timestampMs,
              accuracyM: s.lastPoint.accuracyM,
              segmentIndex: s.lastPoint.segmentIndex,
            }
          : null;

        // 1. FILTER RAW FIX FIRST so teleports/(0,0)/poor-accuracy (>25m) glitches NEVER poison Kalman!
        const rawDecision = evaluateGpsPoint(
          {
            lat: rawLat,
            lng: rawLng,
            timestampMs: nowMs,
            accuracyM: rawAccuracyM,
            segmentIndex: s.currentSegmentIndex,
          },
          prevAccepted,
          s.sportType
        );

        // Compute displacement-based speed fallback when device reports coords.speed === null.
        // While auto-paused, track speed against the most recent auto-pause fix so resuming
        // after a >25s stop never deadlocks on rawDecision.isGap === true.
        const sensorSpeedMps =
          position.coords.speed !== null &&
          Number.isFinite(position.coords.speed) &&
          position.coords.speed >= 0 &&
          position.coords.speed <= 200
            ? position.coords.speed
            : null;
        const dtFromPrevSec = prevAccepted
          ? Math.max(0, (nowMs - prevAccepted.timestampMs) / 1000)
          : 0;

        let derivedSpeedMps: number | null = sensorSpeedMps;
        if (derivedSpeedMps === null) {
          if (autoPausedRef.current && Number.isFinite(rawLat) && Number.isFinite(rawLng)) {
            const refFix = lastAutoPauseFixRef.current;
            if (refFix) {
              const apDt = (nowMs - refFix.timestampMs) / 1000;
              if (apDt > 0) {
                const apDist = haversineDistanceMeters(refFix.lat, refFix.lng, rawLat, rawLng);
                const apSpeed = apDist / apDt;
                // Accept only physically plausible speed to avoid resuming on teleports
                if (apSpeed <= 32) {
                  derivedSpeedMps = apSpeed;
                }
              }
            }
          } else if (rawDecision.accepted && !rawDecision.isGap && dtFromPrevSec > 0) {
            derivedSpeedMps = rawDecision.distanceFromPrevMeters / dtFromPrevSec;
          }
        }

        // Update auto-pause reference fix while stationary so dt stays fresh across long stops
        if (
          autoPausedRef.current &&
          Number.isFinite(rawLat) &&
          Number.isFinite(rawLng) &&
          (rawAccuracyM === null || rawAccuracyM <= 25)
        ) {
          lastAutoPauseFixRef.current = { lat: rawLat, lng: rawLng, timestampMs: nowMs };
        }

        // 2. Smart Auto-Pause: actually pause timers & bump segmentIndex on resume!
        let didAutoResumeThisFix = false;
        if (autoPauseSettingRef.current && derivedSpeedMps !== null) {
          if (derivedSpeedMps < 0.45) {
            slowTicksRef.current += 1;
            if (slowTicksRef.current >= 4 && !autoPausedRef.current && s.status === "recording") {
              autoPausedRef.current = true;
              lastAutoPauseFixRef.current =
                Number.isFinite(rawLat) && Number.isFinite(rawLng)
                  ? { lat: rawLat, lng: rawLng, timestampMs: nowMs }
                  : null;
              s.pauseSession(nowMs);
              kalmanRef.current.reset();
              triggerHaptic("pause");
              speakCue("Auto paused", audioCuesRef.current);
              const snap = useTrackingStore.getState().getSnapshot();
              if (snap) await saveLocalSession(snap);
              return;
            }
          } else if (derivedSpeedMps > 0.85) {
            slowTicksRef.current = 0;
            if (autoPausedRef.current) {
              autoPausedRef.current = false;
              lastAutoPauseFixRef.current = null;
              didAutoResumeThisFix = true;
              s.resumeSession(nowMs);
              kalmanRef.current.reset();
              triggerHaptic("resume");
              speakCue("Auto resumed", audioCuesRef.current);
            }
          }
        }

        // If still auto-paused, do not record stationary points or advance timers
        if (autoPausedRef.current) {
          return;
        }

        const activeState = useTrackingStore.getState();

        // 3. Smooth only accepted fixes with 2D velocity Kalman filter (preserving rawLat/rawLng!)
        const finalCoords =
          rawDecision.accepted && useKalmanRef.current
            ? kalmanRef.current.process(rawLat, rawLng, accuracyM, nowMs)
            : { lat: rawLat, lng: rawLng };

        if (rawDecision.isGap && prevAccepted && !didAutoResumeThisFix) {
          kalmanRef.current.reset();
          activeState.markInterrupted(
            nowMs,
            "gps_timeout",
            Math.round((nowMs - prevAccepted.timestampMs) / 1000)
          );
        }

        // Reject stale HR readings older than 15 seconds
        const currentHr =
          bleLastUpdatedRef.current && Date.now() - bleLastUpdatedRef.current < 15_000
            ? latestBpmRef.current
            : null;

        const altitudeM =
          position.coords.altitude !== null &&
          Number.isFinite(position.coords.altitude) &&
          position.coords.altitude >= -500 &&
          position.coords.altitude <= 10_000
            ? position.coords.altitude
            : null;
        const altitudeAccuracyM =
          position.coords.altitudeAccuracy !== null &&
          Number.isFinite(position.coords.altitudeAccuracy)
            ? Math.max(0, Math.min(10_000, position.coords.altitudeAccuracy))
            : null;
        const headingDeg =
          position.coords.heading !== null &&
          Number.isFinite(position.coords.heading) &&
          position.coords.heading >= 0 &&
          position.coords.heading <= 360
            ? position.coords.heading
            : null;

        const point: GpsPoint = {
          clientPointId: `${activeState.sessionId}-pt-${activeState.nextSeq}-${nowMs}`,
          sessionId: activeState.sessionId!,
          seq: activeState.nextSeq,
          segmentIndex: activeState.currentSegmentIndex,
          recordedAt: new Date(nowMs).toISOString(),
          timestampMs: nowMs,
          lat: finalCoords.lat,
          lng: finalCoords.lng,
          rawLat,
          rawLng,
          altitudeM,
          accuracyM,
          altitudeAccuracyM,
          speedMps: sensorSpeedMps,
          headingDeg,
          heartRate: currentHr,
          cadence: null,
          isFilteredOut: !rawDecision.accepted,
          filterReason: rawDecision.reason ? rawDecision.reason.slice(0, 120) : null,
          synced: false,
        };

        // Never bridge pre-pause distance onto the first point of a newly resumed segment
        const distanceDelta =
          !point.isFilteredOut && !rawDecision.isGap && !didAutoResumeThisFix
            ? rawDecision.distanceFromPrevMeters
            : 0;
        activeState.addPoint(point, distanceDelta);
        await appendLocalGpsPoint(point);

        // Hands-free audio split announcement every 1 km / 1 mi using live refs
        const nextState = useTrackingStore.getState();
        const activeUnit = unitRef.current;
        const splitUnitMeters = activeUnit === "mi" ? 1609.344 : 1000;
        const completedSplits = Math.floor(nextState.distanceMeters / splitUnitMeters);
        if (completedSplits > lastSplitAnnouncedRef.current) {
          lastSplitAnnouncedRef.current = completedSplits;
          triggerHaptic("split");
          announceSplitCue({
            splitNumber: completedSplits,
            unit: activeUnit,
            paceSecPerKm: nextState.avgPaceSecPerKm,
            heartRate: currentHr,
            enabled: audioCuesRef.current,
          });
        }

        const snap = nextState.getSnapshot();
        if (snap) await saveLocalSession(snap);
      } catch (err) {
        console.error("[live-tracker] GPS point processing error:", err);
      }
    });
  };

  const startGpsWatch = () => {
    stopGpsWatch();
    store.setGpsStatus("searching");
    lastFixAtMsRef.current = Date.now();

    // NATIVE ANDROID/iOS FOREGROUND LOCATION SERVICE (works 100% with screen locked!)
    if (isNativeBackgroundGpsAvailable()) {
      const watchGen = ++nativeWatchGenRef.current;
      const sport = useTrackingStore.getState().sportType;
      const sportName = sport.charAt(0).toUpperCase() + sport.slice(1);
      void startNativeBackgroundGps({
        title: `STRIDE AI · Recording ${sportName}`,
        message: "GPS tracking stays active even when your screen is locked.",
        distanceFilterMeters: 2,
        dropSimulated: true,
        onLocation: (loc) => {
          // Adapt native location to GeolocationPosition shape so both paths share the exact same pipeline
          const adapted = {
            timestamp: loc.time || Date.now(),
            coords: {
              latitude: loc.latitude,
              longitude: loc.longitude,
              accuracy: loc.accuracy,
              altitude: loc.altitude,
              altitudeAccuracy: loc.altitudeAccuracy,
              heading: loc.bearing,
              speed: loc.speed,
            },
          } as GeolocationPosition;
          handleGpsPosition(adapted);
        },
        onError: (err) => {
          const s = useTrackingStore.getState();
          if (err.code === "NOT_AUTHORIZED") {
            s.setGpsStatus(
              "denied",
              "Location permission required. Allow 'All the time' location access in Android Settings."
            );
            s.pauseSession(Date.now());
            stopGpsWatch();
            toast.error("Grant background location permission in Settings.");
            void openNativeLocationSettings();
          } else {
            s.setGpsStatus("weak", err.message || "Waiting for native GPS fix...");
          }
        },
      })
        .then((watcherId) => {
          // If paused/stopped/unmounted while addWatcher was pending, tear it down immediately!
          if (watchGen !== nativeWatchGenRef.current) {
            void stopNativeBackgroundGps(watcherId);
            return;
          }
          nativeWatcherIdRef.current = watcherId;
        })
        .catch((err) => {
          if (watchGen !== nativeWatchGenRef.current) return;
          store.setGpsStatus(
            "error",
            err instanceof Error ? err.message : "Could not start native background GPS."
          );
        });

      syncTimerRef.current = window.setInterval(() => {
        void flushSyncQueue();
      }, 15_000);
      return;
    }

    if (!("geolocation" in navigator)) {
      store.setGpsStatus("error", "This browser does not support the Geolocation API.");
      toast.error("Geolocation API is not available on this device.");
      return;
    }

    void requestWakeLock();

    watchIdRef.current = navigator.geolocation.watchPosition(
      handleGpsPosition,
      (err) => {
        const s = useTrackingStore.getState();
        if (err.code === err.PERMISSION_DENIED) {
          s.setGpsStatus(
            "denied",
            "Location permission denied. Enable GPS access in your browser/site settings."
          );
          s.pauseSession(Date.now());
          stopGpsWatch();
          toast.error("GPS permission denied.");
        } else if (err.code === err.TIMEOUT) {
          s.setGpsStatus("weak", "Waiting for satellite fix (GPS timeout).");
        } else {
          s.setGpsStatus("error", err.message || "Position unavailable.");
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 15000,
      }
    );

    // 12-second heartbeat recovery: if Chrome throttles/stalls watchPosition, probe manually
    heartbeatTimerRef.current = window.setInterval(() => {
      const s = useTrackingStore.getState();
      if ((s.status === "recording" || s.status === "interrupted") && !document.hidden) {
        if (Date.now() - lastFixAtMsRef.current > 12_000) {
          navigator.geolocation.getCurrentPosition(handleGpsPosition, () => {}, {
            enableHighAccuracy: true,
            maximumAge: 5000,
            timeout: 10000,
          });
        }
        if (!wakeLockRef.current) {
          void requestWakeLock();
        }
      }
    }, 12_000);

    syncTimerRef.current = window.setInterval(() => {
      void flushSyncQueue();
    }, 15_000);
  };

  const handleStart = async () => {
    kalmanRef.current.reset();
    lastSplitAnnouncedRef.current = 0;
    slowTicksRef.current = 0;
    autoPausedRef.current = false;
    lastAutoPauseFixRef.current = null;
    guidanceIndexRef.current = 0;

    // Ask browser to protect IndexedDB GPS queue from automatic storage eviction
    try {
      await navigator.storage?.persist?.();
    } catch {
      // non-fatal
    }

    const sessionId =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `sess-${Date.now()}`;
    const nowMs = Date.now();
    store.startSession(sessionId, store.sportType, nowMs);
    const snap = useTrackingStore.getState().getSnapshot();
    if (snap) await saveLocalSession(snap);
    startGpsWatch();
    triggerHaptic("start");
    speakCue(`Starting ${store.sportType}`, audioCues);
    toast.success(`Tracking ${store.sportType} — acquiring GPS signal...`);
  };

  const handlePause = async () => {
    autoPausedRef.current = false;
    slowTicksRef.current = 0;
    store.pauseSession(Date.now());
    stopGpsWatch();
    triggerHaptic("pause");
    speakCue("Workout paused", audioCues);
    const snap = useTrackingStore.getState().getSnapshot();
    if (snap) await saveLocalSession(snap);
    void flushSyncQueue();
  };

  const handleResume = async () => {
    autoPausedRef.current = false;
    store.resumeSession(Date.now());
    triggerHaptic("resume");
    speakCue("Workout resumed", audioCues);
    const snap = useTrackingStore.getState().getSnapshot();
    if (snap) await saveLocalSession(snap);
    startGpsWatch();
  };

  const handleOpenFinish = () => {
    void handlePause();
    const hour = new Date().getHours();
    const timeLabel = hour < 12 ? "Morning" : hour < 17 ? "Afternoon" : "Evening";
    const sportLabel = store.sportType.charAt(0).toUpperCase() + store.sportType.slice(1);
    setTitle(`${timeLabel} ${sportLabel}`);
    setShowSaveModal(true);
  };

  const handleSaveActivity = async () => {
    const s = useTrackingStore.getState();
    if (!s.sessionId || !s.startedAtMs) return;
    if (s.points.filter((p) => !p.isFilteredOut).length === 0) {
      toast.error("No valid GPS points recorded yet. Wait for a GPS fix or discard.");
      return;
    }

    setSaving(true);
    try {
      if (!canSyncCloud) {
        toast.error("Supabase is not configured. Your route remains safely saved in IndexedDB.");
        setSaving(false);
        return;
      }

      const syncRes = await syncSessionBatch(
        s.sessionId,
        s.sportType,
        new Date(s.startedAtMs).toISOString(),
        title.trim() || "Recorded Activity"
      );

      if (syncRes.error) {
        toast.error(`Sync incomplete: ${syncRes.error}. Activity remains safely queued locally.`);
        setSaving(false);
        return;
      }

      const finalized = await finalizeRemoteActivity({
        sessionId: s.sessionId,
        title: title.trim() || "Recorded Activity",
        description: description.trim() || null,
        sportType: s.sportType,
        visibility,
        pausedTimeSec: s.pausedTimeSec,
        wasInterrupted: s.interruptionEvents.length > 0,
        startedAt: new Date(s.startedAtMs).toISOString(),
        endedAt: new Date().toISOString(),
        rpe,
      });

      if ("error" in finalized) {
        toast.error(finalized.error);
        setSaving(false);
        return;
      }

      if (beaconTimerRef.current !== null) {
        window.clearInterval(beaconTimerRef.current);
        beaconTimerRef.current = null;
      }
      setBeaconEnabled(false);
      setBeaconToken(null);
      kalmanRef.current.reset();
      lastSplitAnnouncedRef.current = 0;
      slowTicksRef.current = 0;
      autoPausedRef.current = false;
      lastAutoPauseFixRef.current = null;
      guidanceIndexRef.current = 0;

      await deleteLocalSession(s.sessionId);
      triggerHaptic("finish");
      store.reset();
      setShowSaveModal(false);
      toast.success("Activity saved with weather & debrief! Opening details...");
      router.push(`/activities/${finalized.id}`);
      router.refresh();
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = async () => {
    stopGpsWatch();
    if (beaconTimerRef.current !== null) {
      window.clearInterval(beaconTimerRef.current);
      beaconTimerRef.current = null;
    }
    if (beaconEnabled && canSyncCloud && store.sessionId) {
      await fetch(`/api/beacon?sessionId=${encodeURIComponent(store.sessionId)}`, {
        method: "DELETE",
      }).catch(() => {});
    }
    setBeaconEnabled(false);
    setBeaconToken(null);
    kalmanRef.current.reset();
    lastSplitAnnouncedRef.current = 0;
    slowTicksRef.current = 0;
    autoPausedRef.current = false;
    lastAutoPauseFixRef.current = null;
    guidanceIndexRef.current = 0;
    if (store.sessionId) {
      await deleteLocalSession(store.sessionId);
    }
    store.reset();
    setShowSaveModal(false);
    toast.info("Tracking session discarded.");
  };

  const handleRecoverSession = async () => {
    if (!recoverable) return;
    const pts = await getLocalSessionPoints(recoverable.sessionId);
    kalmanRef.current.reset();
    slowTicksRef.current = 0;
    autoPausedRef.current = false;
    lastAutoPauseFixRef.current = null;
    guidanceIndexRef.current = 0;
    store.restoreSnapshot(recoverable, pts);
    const restoredDist = useTrackingStore.getState().distanceMeters;
    const splitUnitMeters = unitRef.current === "mi" ? 1609.344 : 1000;
    lastSplitAnnouncedRef.current = Math.floor(restoredDist / splitUnitMeters);
    setRecoverable(null);
    toast.success(`Recovered ${pts.length} GPS points from local storage.`);
  };

  const handleDiscardRecoverable = async () => {
    if (!recoverable) return;
    await deleteLocalSession(recoverable.sessionId);
    setRecoverable(null);
    toast.info("Recovered session cleared.");
  };

  const isActive = store.status !== "idle";
  const currentZone = bleState.bpm ? getHeartRateZone(bleState.bpm, maxHeartRate) : null;

  const gpsBadgeVariant =
    store.gpsStatus === "strong"
      ? "accent"
      : store.gpsStatus === "moderate"
        ? "warning"
        : store.gpsStatus === "denied" || store.gpsStatus === "error"
          ? "destructive"
          : "secondary";

  const gpsLabel =
    store.gpsStatus === "strong"
      ? `GPS Strong (±${Math.round(store.accuracyM ?? 0)}m)`
      : store.gpsStatus === "moderate"
        ? `GPS Moderate (±${Math.round(store.accuracyM ?? 0)}m)`
        : store.gpsStatus === "weak"
          ? `GPS Weak${store.accuracyM ? ` (±${Math.round(store.accuracyM)}m)` : ""}`
          : store.gpsStatus === "searching"
            ? "Acquiring GPS..."
            : store.gpsStatus === "denied"
              ? "Permission Denied"
              : store.gpsStatus === "error"
                ? "GPS Unavailable"
                : "GPS Standby";

  return (
    <div className="space-y-4">
      {/* Recoverable Session Banner */}
      {recoverable && !isActive && (
        <Card className="border-warning/40 bg-warning/10">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <RefreshCw className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
              <div>
                <p className="text-sm font-semibold text-white">
                  Unfinished {recoverable.sportType} session found locally
                </p>
                <p className="text-xs text-amber-200/80">
                  {recoverable.pointCount} GPS points preserved ·{" "}
                  {formatDistanceValue(recoverable.distanceMeters, unit)} {unit} recorded
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={handleRecoverSession}>Recover</Button>
              <Button size="sm" variant="ghost" onClick={handleDiscardRecoverable}>Discard</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Status & Sensor Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={gpsBadgeVariant} className="px-3 py-1">
            {gpsLabel}
          </Badge>

          <Badge variant={store.isOnline ? "secondary" : "warning"} className="px-2.5 py-1">
            {store.isOnline ? <Wifi className="h-3.5 w-3.5 text-accent" /> : <CloudOff className="h-3.5 w-3.5" />}
            {store.isOnline ? "Online" : "Offline"}
          </Badge>

          {isNativeBg && (
            <Badge variant="accent" className="px-2.5 py-1">
              <Lock className="h-3 w-3" />
              Native BG GPS
            </Badge>
          )}

          <TelemetryShieldPill active={isActive} />

          {isActive && (
            <Badge variant={store.unsyncedCount > 0 ? "warning" : "accent"} className="px-2.5 py-1">
              <CloudUpload className="h-3.5 w-3.5" />
              {store.unsyncedCount > 0 ? `${store.unsyncedCount} queued` : "Synced"}
            </Badge>
          )}
        </div>

        <span className="text-xs text-muted-foreground tabular-nums">
          {store.points.length} pts · {store.filteredCount} filtered
        </span>
      </div>

      {/* Live Sensor & Assistant Controls */}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={bleState.connected ? "accent" : "secondary"}
          onClick={handleToggleBle}
          disabled={!bleSupported}
          title={bleSupported ? "Pair Mi Band 3 or BLE Heart Rate Strap" : "Web Bluetooth requires Chrome/Edge on Android or desktop"}
        >
          {bleState.connected ? (
            <BluetoothConnected className="h-3.5 w-3.5" />
          ) : (
            <Bluetooth className="h-3.5 w-3.5" />
          )}
          {bleState.connected
            ? `${bleState.deviceName || "HR"} · ${bleState.bpm ?? "--"} bpm`
            : "Pair Mi Band 3 / HR"}
        </Button>

        <Button
          size="sm"
          variant={audioCues ? "secondary" : "outline"}
          onClick={() => setAudioCues((v) => !v)}
        >
          {audioCues ? <Volume2 className="h-3.5 w-3.5 text-accent" /> : <VolumeX className="h-3.5 w-3.5" />}
          Audio Cues
        </Button>

        <Button
          size="sm"
          variant={autoPause ? "secondary" : "outline"}
          onClick={() => setAutoPause((v) => !v)}
        >
          Auto-Pause {autoPause ? "On" : "Off"}
        </Button>

        <Button
          size="sm"
          variant={useKalman ? "secondary" : "outline"}
          onClick={() => setUseKalman((v) => !v)}
        >
          Kalman {useKalman ? "On" : "Off"}
        </Button>

        {isActive && (
          <>
            <Button
              size="sm"
              variant={wakeLockActive ? "accent" : "secondary"}
              onClick={() => {
                void requestWakeLock();
                setPocketMode(true);
              }}
              title="Pure-black OLED screen saver keeps Chrome & GPS alive in your pocket without accidental taps"
            >
              <Lock className="h-3.5 w-3.5" />
              Pocket Mode
            </Button>
            <Button
              size="sm"
              variant={beaconEnabled ? "default" : "outline"}
              onClick={handleToggleBeacon}
            >
              <Radio className={`h-3.5 w-3.5 ${beaconEnabled ? "animate-pulse" : ""}`} />
              {beaconEnabled ? "Beacon Live" : "Share Live Link"}
            </Button>
          </>
        )}
      </div>

      {/* Active Live Safety Beacon Copy Banner */}
      {beaconToken && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-accent/40 bg-accent/10 px-3.5 py-2 text-xs text-emerald-100">
          <span className="truncate">
            Live Beacon URL: <code>{`/live/${beaconToken}`}</code>
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const url = `${window.location.origin}/live/${beaconToken}`;
              void navigator.clipboard.writeText(url);
              toast.success("Live safety beacon link copied!");
            }}
          >
            <Copy className="h-3.5 w-3.5" />
            Copy
          </Button>
        </div>
      )}

      {store.visibilityHiddenWarning && isActive && (
        <div className="flex items-start gap-2.5 rounded-xl border border-warning/35 bg-warning/10 p-3 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <p>
            Tab moved to background or screen locked. Mobile browsers often pause GPS
            when locked — keep this screen open for continuous tracking.
          </p>
        </div>
      )}

      {store.gpsError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <p>{store.gpsError}</p>
        </div>
      )}

      {/* Sport Selector */}
      {!isActive && (
        <div className="grid grid-cols-4 gap-2.5">
          {SPORTS.map((sp) => {
            const Icon = sp.icon;
            const selected = store.sportType === sp.id;
            return (
              <button
                key={sp.id}
                type="button"
                onClick={() => store.setSportType(sp.id)}
                className={`flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-2xl border p-3 text-xs font-semibold transition-all ${
                  selected
                    ? "border-primary bg-primary/15 text-white shadow-lg shadow-primary/15"
                    : "border-border bg-card text-muted-foreground hover:border-border-strong hover:text-foreground"
                }`}
              >
                <Icon className={`h-5 w-5 ${selected ? "text-primary" : ""}`} />
                {sp.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Live Route Guidance Banner */}
      {guideRoute && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            guidance?.isOffRoute
              ? "border-destructive/50 bg-destructive/15 text-red-200"
              : "border-info/40 bg-info/10 text-sky-200"
          }`}
        >
          <span className="font-semibold">
            {guidance?.isOffRoute
              ? `Off route by ${guidance.distanceOffRouteMeters} m!`
              : `Guiding: ${guideRoute.name}`}
          </span>
          {guidance && (
            <span className="tabular-nums">
              {(guidance.remainingDistanceMeters / 1000).toFixed(2)} km remaining
            </span>
          )}
        </div>
      )}

      {/* Live Ghost Pacer Delta HUD */}
      {ghostActivity && ghostState && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            ghostState.deltaMeters >= 0
              ? "border-accent/45 bg-accent/10 text-emerald-100"
              : "border-warning/45 bg-warning/10 text-amber-100"
          }`}
        >
          <span className="flex items-center gap-2 font-semibold">
            <Ghost className="h-4 w-4 text-violet-300" />
            vs {ghostActivity.title}
          </span>
          <span className="font-bold tabular-nums">
            {ghostState.deltaMeters >= 0
              ? `+${ghostState.deltaMeters} m AHEAD (${Math.abs(ghostState.deltaSeconds)}s)`
              : `${ghostState.deltaMeters} m BEHIND (${Math.abs(ghostState.deltaSeconds)}s)`}
          </span>
        </div>
      )}

      {/* Live MapLibre Map */}
      <RouteMap
        coordinates={store.acceptedCoords}
        guideCoordinates={guideRoute?.geometry ?? []}
        ghostMarker={ghostState?.ghostPosition ?? null}
        activeMarker={store.lastPoint ? [store.lastPoint.lng, store.lastPoint.lat] : null}
        followUser={store.status === "recording"}
        className="h-[290px] w-full border border-border-strong sm:h-[340px]"
      />

      {/* High-Contrast OLED Live Metrics HUD */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Card className="col-span-2 border-border-strong bg-surface sm:col-span-1">
          <CardContent className="p-4 text-center">
            <p className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">
              Distance ({unit})
            </p>
            <p className="metric-value mt-1 text-5xl font-bold text-white sm:text-6xl">
              {formatDistanceValue(store.distanceMeters, unit)}
            </p>
          </CardContent>
        </Card>

        <Card className={`bg-surface ${store.status === "paused" ? "border-warning/60" : "border-border-strong"}`}>
          <CardContent className="p-4 text-center">
            <p className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">
              {store.status === "paused" ? "Paused" : "Active Time"}
            </p>
            <p
              className={`metric-value mt-1 text-4xl font-bold sm:text-5xl ${
                store.status === "paused" ? "text-warning" : "text-white"
              }`}
            >
              {formatDuration(store.activeTimeSec)}
            </p>
            {store.pausedTimeSec > 0 && (
              <p className="mt-0.5 text-[10px] text-muted-foreground tabular-nums">
                Elapsed {formatDuration(store.elapsedTimeSec)} · Paused {formatDuration(store.pausedTimeSec)}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="border-border-strong bg-surface">
          <CardContent className="p-4 text-center">
            <p className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">
              {bleState.connected ? "Heart Rate" : `Current Pace /${unit}`}
            </p>
            {bleState.connected ? (
              <p className="metric-value mt-1 flex items-center justify-center gap-1.5 text-4xl font-bold text-primary sm:text-5xl">
                <HeartPulse className="h-7 w-7 animate-pulse" />
                {bleState.bpm ?? "--"}
                {currentZone && <span className="text-base text-muted-foreground">Z{currentZone}</span>}
              </p>
            ) : (
              <p className="metric-value mt-1 text-4xl font-bold text-accent sm:text-5xl">
                {formatPace(store.currentPaceSecPerKm, unit)}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-3.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
              Avg Pace /{unit}
            </p>
            <p className="metric-value mt-0.5 text-3xl font-bold text-foreground">
              {formatPace(store.avgPaceSecPerKm, unit)}
            </p>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-3.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
              Speed
            </p>
            <p className="metric-value mt-0.5 text-3xl font-bold text-foreground">
              {formatSpeed(store.currentSpeedMps, unit)}
            </p>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-3.5 text-center">
            <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
              Elev. Gain
            </p>
            <p className="metric-value mt-0.5 text-3xl font-bold text-foreground">
              {formatElevation(store.elevationGainM, unit)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Controls */}
      <div className="pt-1">
        {!isActive ? (
          <Button
            size="xl"
            className="h-16 w-full rounded-2xl font-display text-2xl uppercase tracking-wider"
            onClick={handleStart}
          >
            <Play className="h-6 w-6 fill-current" />
            Start {store.sportType}
          </Button>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {store.status === "recording" || store.status === "interrupted" ? (
              <Button
                variant="secondary"
                size="xl"
                className="h-16 rounded-2xl font-display text-xl uppercase tracking-wider"
                onClick={handlePause}
              >
                <Pause className="h-6 w-6" />
                Pause
              </Button>
            ) : (
              <Button
                variant="accent"
                size="xl"
                className="h-16 rounded-2xl font-display text-xl uppercase tracking-wider"
                onClick={handleResume}
              >
                <Play className="h-6 w-6 fill-current" />
                Resume
              </Button>
            )}

            <Button
              size="xl"
              className="h-16 rounded-2xl font-display text-xl uppercase tracking-wider"
              onClick={handleOpenFinish}
            >
              <Square className="h-5 w-5 fill-current" />
              Finish
            </Button>
          </div>
        )}
      </div>

      {/* Save Dialog with Post-Workout RPE */}
      {showSaveModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Save activity"
        >
          <Card className="w-full max-w-md border-border-strong bg-surface shadow-2xl">
            <CardContent className="space-y-4 p-6">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-2xl font-bold uppercase text-white">
                  Save Activity
                </h2>
                <Badge variant="accent">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {formatDistanceValue(store.distanceMeters, unit)} {unit}
                </Badge>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="act-title">Activity Title</Label>
                <Input
                  id="act-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={140}
                />
              </div>

              <div className="space-y-1.5">
                <Label>Perceived Effort (RPE 1–10)</Label>
                <div className="grid grid-cols-10 gap-1">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setRpe(rpe === val ? null : val)}
                      className={`h-9 rounded-lg border text-xs font-bold transition-colors ${
                        rpe === val
                          ? "border-primary bg-primary text-white"
                          : "border-border bg-card text-muted-foreground hover:text-white"
                      }`}
                    >
                      {val}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="act-desc">Notes (optional)</Label>
                <Textarea
                  id="act-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="How did the session feel?"
                  maxLength={2000}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="act-vis">Privacy</Label>
                <select
                  id="act-vis"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as VisibilityLevel)}
                  className="flex h-11 w-full rounded-xl border border-border-strong bg-card px-3 text-sm text-foreground"
                >
                  <option value="private">Only Me (Private)</option>
                  <option value="followers">Followers Only (Privacy-Trimmed)</option>
                  <option value="public">Public (Privacy-Trimmed)</option>
                </select>
              </div>

              <div className="flex flex-col gap-2 pt-2">
                <Button size="lg" onClick={handleSaveActivity} disabled={saving}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  Save, Fetch Weather &amp; Debrief
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={() => setShowSaveModal(false)} disabled={saving}>
                    Back
                  </Button>
                  <Button
                    variant="ghost"
                    className="text-red-400 hover:bg-destructive/10 hover:text-red-300"
                    onClick={handleDiscard}
                    disabled={saving}
                  >
                    <Trash2 className="h-4 w-4" />
                    Discard
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Pocket Mode: Pure-black OLED dimmer keeping Chrome & Wake Lock alive inside your pocket */}
      {pocketMode && isActive && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-black p-8 text-center select-none"
          role="dialog"
          aria-modal="true"
          aria-label="Pocket Mode OLED lock screen"
        >
          <div className="space-y-2 pt-8">
            <p className="text-xs font-semibold uppercase tracking-widest text-neutral-500">
              Pocket Mode · Keep Chrome Open
            </p>
            <div className="inline-flex items-center gap-2 rounded-full border border-neutral-800 px-3 py-1 text-[11px] text-neutral-400">
              <span
                className={`h-2 w-2 rounded-full ${
                  wakeLockActive ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              {wakeLockActive ? "Screen Wake Lock Active" : "Tap screen to keep awake"}
            </div>
          </div>

          <div className="space-y-6">
            <div>
              <p className="text-[11px] uppercase tracking-widest text-neutral-600">
                Active Time
              </p>
              <p className="metric-value text-7xl font-bold text-neutral-300 tabular-nums">
                {formatDuration(store.activeTimeSec)}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-10">
              <div>
                <p className="text-[11px] uppercase tracking-widest text-neutral-600">
                  Distance ({unit})
                </p>
                <p className="metric-value text-5xl font-bold text-neutral-300 tabular-nums">
                  {formatDistanceValue(store.distanceMeters, unit)}
                </p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-widest text-neutral-600">
                  Avg Pace
                </p>
                <p className="metric-value text-5xl font-bold text-emerald-500/80 tabular-nums">
                  {formatPace(store.avgPaceSecPerKm, unit)}
                </p>
              </div>
            </div>
            <p className="text-xs text-neutral-600 tabular-nums">
              {gpsLabel} · {store.points.length} GPS pts saved locally
            </p>
          </div>

          <div className="pb-8 space-y-3 w-full max-w-xs">
            <Button
              variant="outline"
              size="xl"
              onPointerDown={() => {
                setPocketUnlockHolding(true);
                if (pocketHoldTimerRef.current !== null) {
                  window.clearTimeout(pocketHoldTimerRef.current);
                }
                pocketHoldTimerRef.current = window.setTimeout(() => {
                  pocketHoldTimerRef.current = null;
                  setPocketUnlockHolding(false);
                  setPocketMode(false);
                }, 700);
              }}
              onPointerUp={() => {
                setPocketUnlockHolding(false);
                if (pocketHoldTimerRef.current !== null) {
                  window.clearTimeout(pocketHoldTimerRef.current);
                  pocketHoldTimerRef.current = null;
                }
              }}
              onPointerLeave={() => {
                setPocketUnlockHolding(false);
                if (pocketHoldTimerRef.current !== null) {
                  window.clearTimeout(pocketHoldTimerRef.current);
                  pocketHoldTimerRef.current = null;
                }
              }}
              onPointerCancel={() => {
                setPocketUnlockHolding(false);
                if (pocketHoldTimerRef.current !== null) {
                  window.clearTimeout(pocketHoldTimerRef.current);
                  pocketHoldTimerRef.current = null;
                }
              }}
              onClick={() => {
                // Also allow quick double-tap (manual timestamp check works on touch PWAs where dblclick doesn't)
                const now = Date.now();
                if (now - pocketUnlockTapRef.current < 450) {
                  pocketUnlockTapRef.current = 0;
                  setPocketMode(false);
                } else {
                  pocketUnlockTapRef.current = now;
                  toast.info("Hold button or tap twice quickly to unlock Pocket Mode.");
                }
              }}
              className={`w-full rounded-2xl border-neutral-800 bg-neutral-950 text-neutral-300 hover:bg-neutral-900 touch-none select-none transition-transform ${
                pocketUnlockHolding ? "scale-[0.98] border-primary text-white" : ""
              }`}
            >
              <Unlock className="h-5 w-5" />
              {pocketUnlockHolding ? "Keep Holding…" : "Hold or Double-Tap to Unlock"}
            </Button>
            <p className="text-[10px] text-neutral-700">
              Do NOT press the hardware power button — Android/iOS stops browser GPS when the screen locks. This black OLED view saves battery while recording continuously.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
