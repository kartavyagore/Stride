"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  Box,
  CloudSun,
  Download,
  Heart,
  HeartPulse,
  Info,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Send,
  Share2,
  Shield,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { PhotoJournalCard } from "@/components/activities/photo-journal-card";
import { VoiceDiaryCard } from "@/components/activities/voice-diary-card";
import { RouteMap } from "@/components/maps/route-map";
import {
  buildSmoothReplayTrack,
  sampleReplayAtDistance,
} from "@/features/gps/replay";
import { saveMediaFile } from "@/features/share/native-share";

const ShareCardButton = dynamic(
  () => import("@/components/activities/share-card-button").then((m) => m.ShareCardButton),
  {
    ssr: false,
    loading: () => (
      <Button variant="secondary" size="sm" disabled>
        <Share2 className="h-4 w-4" />
        Share Poster
      </Button>
    ),
  }
);

const Flyover3DModal = dynamic(
  () => import("@/components/maps/flyover-3d-modal").then((m) => m.Flyover3DModal),
  { ssr: false }
);
const SdfObsidianModal = dynamic(
  () => import("@/components/maps/sdf-obsidian-modal").then((m) => m.SdfObsidianModal),
  { ssr: false }
);
const PitWallConsole = dynamic(
  () => import("@/components/activities/pit-wall-console").then((m) => m.PitWallConsole),
  { ssr: false }
);
const ActivityTelemetryLab = dynamic(
  () => import("@/components/activities/activity-telemetry-lab").then((m) => m.ActivityTelemetryLab),
  { ssr: false }
);
import {
  computePacingConsistency,
  computeRelativeEffort,
} from "@/features/analytics/effort-score";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { decodePolyline } from "@/features/gps/engine";
import type {
  ActivityComment,
  ActivityDetail,
  JournalPhotoPin,
  UnitSystem,
  VoiceDiaryNote,
} from "@/types/domain";
import {
  formatDateTime,
  formatDistance,
  formatDuration,
  formatElevation,
  formatPace,
  formatSpeed,
  sportColor,
  sportFullLabel,
} from "@/utils/format";

export function ActivityDetailView({
  activity,
  viewerUserId,
  unit = "km",
  privacyZoneMeters = 200,
}: {
  activity: ActivityDetail;
  viewerUserId: string;
  unit?: UnitSystem;
  privacyZoneMeters?: number;
}) {
  const router = useRouter();
  const isOwner = activity.userId === viewerUserId;

  const coords = React.useMemo<[number, number][]>(() => {
    const accepted = activity.points.filter((p) => !p.isFilteredOut);
    if (accepted.length >= 2) {
      return accepted.map((p) => [p.lng, p.lat]);
    }
    if (activity.summaryPolyline) {
      return decodePolyline(activity.summaryPolyline).map(([lat, lng]) => [lng, lat]);
    }
    return [];
  }, [activity.points, activity.summaryPolyline]);

  const elevationSeries = React.useMemo(() => {
    const pts = activity.points.filter((p) => !p.isFilteredOut && p.altitudeM !== null);
    if (pts.length < 2) return [];
    const step = Math.max(1, Math.floor(pts.length / 80));
    const sampled = [];
    for (let i = 0; i < pts.length; i += step) {
      const alt = pts[i].altitudeM!;
      sampled.push({
        idx: i,
        label: pts[i].recordedAt.slice(11, 16),
        altitude: unit === "mi" ? Math.round(alt / 0.3048) : Math.round(alt),
      });
    }
    return sampled;
  }, [activity.points, unit]);

  // Smooth 60 FPS distance-interpolated 2D Route Replay & 3D Flyover state
  const replayTrack = React.useMemo(
    () => buildSmoothReplayTrack(activity.points, coords, { smoothingIterations: 2 }),
    [activity.points, coords]
  );
  const [replayPlaying, setReplayPlaying] = React.useState(false);
  const [replaySpeed, setReplaySpeed] = React.useState<1 | 2 | 4>(1);
  const [replayProgress, setReplayProgress] = React.useState(0); // 0..1 continuous
  const [replayMarker, setReplayMarker] = React.useState<[number, number] | null>(null);
  const [replayTrail, setReplayTrail] = React.useState<Array<[number, number]> | null>(null);
  const [replayDistM, setReplayDistM] = React.useState(0);
  const [replayPaceSec, setReplayPaceSec] = React.useState<number | null>(null);
  const replayProgressRef = React.useRef(0);
  const replayLastTickRef = React.useRef(0);
  const [flyoverOpen, setFlyoverOpen] = React.useState(false);
  const [sdfOpen, setSdfOpen] = React.useState(false);
  const [pitWallOpen, setPitWallOpen] = React.useState(false);
  const handledOpenParamRef = React.useRef<string | null>(null);

  const openOverlay = React.useCallback((overlay: "pitwall" | "sdf" | "flyover" | null) => {
    setPitWallOpen(overlay === "pitwall");
    setSdfOpen(overlay === "sdf");
    setFlyoverOpen(overlay === "flyover");
  }, []);

  // Support Mission Control AI Agent deep-links (?open=pitwall|sdf|flyover)
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const mode = new URLSearchParams(window.location.search).get("open");
    const key = `${activity.id}:${mode ?? ""}`;
    if (!mode || handledOpenParamRef.current === key) return;
    handledOpenParamRef.current = key;
    if (mode === "pitwall") openOverlay("pitwall");
    else if (mode === "sdf" || mode === "obsidian") openOverlay("sdf");
    else if (mode === "flyover" || mode === "3d") openOverlay("flyover");
  }, [activity.id, openOverlay]);
  const [journalPhotos, setJournalPhotos] = React.useState<JournalPhotoPin[]>(
    activity.aiDebrief?.journalPhotos ?? []
  );
  const [voiceNotes, setVoiceNotes] = React.useState<VoiceDiaryNote[]>(
    activity.aiDebrief?.voiceNotes ?? []
  );

  const applyReplayProgress = React.useCallback(
    (progress01: number) => {
      const clamped = Math.max(0, Math.min(1, progress01));
      replayProgressRef.current = clamped;
      const sample = sampleReplayAtDistance(
        replayTrack,
        clamped * replayTrack.totalDistanceM
      );
      if (!sample) return;
      setReplayProgress(clamped);
      setReplayMarker([sample.lng, sample.lat]);
      setReplayTrail(sample.trailCoords);
      setReplayDistM(sample.cumDistM);
      setReplayPaceSec(sample.paceSecPerKm);
    },
    [replayTrack]
  );

  React.useEffect(() => {
    if (!replayPlaying || replayTrack.vertices.length < 2) return;
    let rafId = 0;
    replayLastTickRef.current = performance.now();
    // Smooth ~12–22s glide at 1x speed regardless of GPS point density
    const baseSec = Math.min(22, Math.max(10, replayTrack.totalDistanceM / 180));

    const tick = (now: number) => {
      const dtSec = Math.min(0.05, (now - replayLastTickRef.current) / 1000);
      replayLastTickRef.current = now;
      const next = replayProgressRef.current + (dtSec * replaySpeed) / baseSec;
      if (next >= 1) {
        applyReplayProgress(1);
        setReplayPlaying(false);
        return;
      }
      applyReplayProgress(next);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [replayPlaying, replaySpeed, replayTrack, applyReplayProgress]);

  // Social Likes & Comments state
  const [liked, setLiked] = React.useState(Boolean(activity.likedByMe));
  const [likeCount, setLikeCount] = React.useState(activity.likeCount ?? 0);
  const [togglingLike, setTogglingLike] = React.useState(false);
  const [comments, setComments] = React.useState<ActivityComment[]>(activity.comments ?? []);
  const [commentText, setCommentText] = React.useState("");
  const [postingComment, setPostingComment] = React.useState(false);
  const [deletingActivity, setDeletingActivity] = React.useState(false);
  const [exportingGpx, setExportingGpx] = React.useState(false);

  // Weather, GAP & Auto Post-Activity Debrief state
  const [weather, setWeather] = React.useState(activity.weatherData ?? null);
  const [debrief, setDebrief] = React.useState(activity.aiDebrief ?? null);
  const [gapPace, setGapPace] = React.useState(activity.gradeAdjustedPaceSecPerKm ?? null);
  const [refreshingDebrief, setRefreshingDebrief] = React.useState(false);

  const handleRefreshDebrief = async () => {
    setRefreshingDebrief(true);
    try {
      const res = await fetch(`/api/activities/${activity.id}/debrief`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not refresh weather & debrief.");
        return;
      }
      setWeather(data.weather);
      setDebrief(data.debrief);
      setGapPace(data.gradeAdjustedPaceSecPerKm);
      toast.success("Weather, GAP & coaching debrief updated!");
    } catch {
      toast.error("Network error while refreshing debrief.");
    } finally {
      setRefreshingDebrief(false);
    }
  };

  const hrZoneData = React.useMemo(() => {
    const z = activity.hrZoneSeconds;
    if (!z) return [];
    return [
      { zone: "Z1", mins: Number((z.z1 / 60).toFixed(1)) },
      { zone: "Z2", mins: Number((z.z2 / 60).toFixed(1)) },
      { zone: "Z3", mins: Number((z.z3 / 60).toFixed(1)) },
      { zone: "Z4", mins: Number((z.z4 / 60).toFixed(1)) },
      { zone: "Z5", mins: Number((z.z5 / 60).toFixed(1)) },
    ];
  }, [activity.hrZoneSeconds]);

  const handleToggleLike = async () => {
    if (togglingLike) return;
    setTogglingLike(true);
    try {
      const res = await fetch(`/api/social/activities/${activity.id}/like`, { method: "POST" });
      if (!res.ok) {
        toast.error("Unable to update like.");
        return;
      }
      const data = await res.json();
      setLiked(data.liked);
      setLikeCount((c) => (data.liked ? c + 1 : Math.max(0, c - 1)));
    } catch {
      toast.error("Network error while updating like.");
    } finally {
      setTogglingLike(false);
    }
  };

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || postingComment) return;
    setPostingComment(true);
    try {
      const res = await fetch(`/api/social/activities/${activity.id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: commentText.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not post comment.");
        return;
      }
      setComments((prev) => [...prev, data.comment]);
      setCommentText("");
    } catch {
      toast.error("Network error while posting comment.");
    } finally {
      setPostingComment(false);
    }
  };

  const handleExportGpx = async () => {
    if (exportingGpx) return;
    setExportingGpx(true);
    try {
      const res = await fetch(`/api/activities/${activity.id}/export`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(body.error || "Could not export GPX file.");
        return;
      }
      const blob = await res.blob();
      const disposition = res.headers.get("content-disposition") || "";
      const match = disposition.match(/filename="?([^";\n]+)"?/i);
      const safeSlug = activity.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48);
      const filename = match?.[1] || `${safeSlug || "stride-activity"}.gpx`;

      const result = await saveMediaFile({
        blob,
        filename,
        mimeType: "application/gpx+xml",
        title: `${activity.title} (GPX)`,
        text: `GPX route export for ${activity.title}`,
      });
      if (result.method === "cancelled") {
        return;
      }
      if (!result.ok) {
        toast.error(result.error || "Could not save GPX file.");
        return;
      }
      toast.success(
        result.method === "capacitor_native"
          ? "GPX ready to save or share!"
          : "GPX file downloaded!"
      );
    } catch {
      toast.error("Network error while exporting GPX.");
    } finally {
      setExportingGpx(false);
    }
  };

  const handleDelete = async () => {
    if (deletingActivity) return;
    if (!window.confirm("Delete this activity permanently? All GPS points and splits will be removed.")) {
      return;
    }
    setDeletingActivity(true);
    try {
      const res = await fetch(`/api/activities/${activity.id}`, { method: "DELETE" });
      if (res.ok) {
        toast.success("Activity deleted.");
        router.push("/activities");
        router.refresh();
      } else {
        toast.error("Failed to delete activity.");
      }
    } catch {
      toast.error("Network error while deleting activity.");
    } finally {
      setDeletingActivity(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="space-y-3">
        <Link
          href="/activities"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Activities
        </Link>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default" className="uppercase">
                {sportFullLabel(activity.sportType)}
              </Badge>
              <Badge variant="secondary" className="capitalize">
                {activity.visibility}
              </Badge>
              {activity.gpsQualityScore !== null && (
                <Badge
                  variant={
                    activity.gpsQualityScore >= 80
                      ? "accent"
                      : activity.gpsQualityScore >= 55
                        ? "warning"
                        : "destructive"
                  }
                >
                  GPS Quality {activity.gpsQualityScore}/100
                </Badge>
              )}
              {activity.privacyTrimmed && (
                <Badge variant="info">
                  <Shield className="h-3 w-3" />
                  Privacy Zone Trimmed
                </Badge>
              )}
            </div>
            <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
              {activity.title}
            </h1>
            <p className="text-sm text-muted-foreground">
              {formatDateTime(activity.startedAt)}
              {activity.author ? ` · ${activity.author.displayName}` : ""}
            </p>
            {activity.description && (
              <p className="max-w-2xl pt-1 text-sm text-foreground/90">
                {activity.description}
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm">
              <Link href={`/coach?activityId=${activity.id}`}>
                <Bot className="h-4 w-4" />
                Analyze with AI
              </Link>
            </Button>
            <ShareCardButton
              activity={activity}
              points={activity.points}
              journalPhotos={journalPhotos}
              unit={unit}
              privacyRadiusMeters={privacyZoneMeters}
            />
            {isOwner && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleExportGpx()}
                  disabled={exportingGpx}
                >
                  {exportingGpx ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  {exportingGpx ? "Exporting..." : "Export GPX"}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleDelete}
                  disabled={deletingActivity}
                  className="text-red-400 hover:bg-destructive/10 hover:text-red-300"
                >
                  <Trash2 className="h-4 w-4" />
                  {deletingActivity ? "Deleting..." : "Delete"}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Distance", value: formatDistance(activity.distanceMeters, unit), tag: "Calculated" },
          { label: "Moving Time", value: formatDuration(activity.movingTimeSec), tag: "Calculated" },
          { label: "Avg Pace", value: `${formatPace(activity.avgPaceSecPerKm, unit)}/${unit}`, tag: "Calculated", accent: true },
          { label: gapPace ? "GAP Pace" : "Avg Speed", value: gapPace ? `${formatPace(gapPace, unit)}/${unit}` : formatSpeed(activity.avgSpeedMps, unit), tag: gapPace ? "Grade-Adjusted" : "Calculated" },
          { label: "Elev Gain", value: formatElevation(activity.elevationGainM, unit), tag: activity.minAltitudeM !== null ? "Measured" : "Unavailable" },
          {
            label: activity.avgHeartRate ? "Avg HR" : "Calories",
            value: activity.avgHeartRate
              ? `${activity.avgHeartRate} bpm`
              : activity.estimatedCalories
                ? `~${activity.estimatedCalories} kcal`
                : "—",
            tag: activity.avgHeartRate ? "Measured" : "Estimated",
          },
        ].map((item) => (
          <Card key={item.label} className="border-border-strong">
            <CardContent className="p-4">
              <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
                {item.label}
              </p>
              <p
                className={`metric-value mt-1 text-2xl font-bold ${
                  item.accent ? "text-accent" : "text-white"
                }`}
              >
                {item.value}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">{item.tag}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Weather, RPE & Auto Post-Activity Debrief */}
      <Card className="border-primary/35 bg-gradient-to-br from-primary/10 via-card to-card">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="flex items-center gap-2 font-display text-xl uppercase text-white">
            <Sparkles className="h-5 w-5 text-primary" />
            {debrief?.headline || "Post-Activity Debrief & Environment"}
          </CardTitle>
          <div className="flex items-center gap-2">
            {activity.rpe != null && activity.rpe > 0 && (
              <Badge variant="warning">RPE {activity.rpe}/10</Badge>
            )}
            {activity.trimpLoad ? <Badge variant="info">TRIMP {activity.trimpLoad}</Badge> : null}
            {isOwner && (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleRefreshDebrief}
                disabled={refreshingDebrief}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshingDebrief ? "animate-spin" : ""}`} />
                {debrief ? "Refresh" : "Enrich Weather & Debrief"}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-xs leading-relaxed">
          {weather && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-foreground/90">
              <CloudSun className="h-4 w-4 text-warning" />
              <span className="font-semibold">{weather.condition}</span>
              {weather.temperatureC !== null && (
                <span>
                  {unit === "mi"
                    ? `${Math.round((weather.temperatureC * 9) / 5 + 32)}°F`
                    : `${weather.temperatureC}°C`}
                </span>
              )}
              {weather.humidityPct !== null && <span>· {weather.humidityPct}% RH</span>}
              {weather.windSpeedKmh !== null && (
                <span>
                  ·{" "}
                  {unit === "mi"
                    ? `${(weather.windSpeedKmh / 1.609344).toFixed(1)} mph`
                    : `${weather.windSpeedKmh} km/h`}{" "}
                  wind
                </span>
              )}
              {weather.usAqi !== null && <span>· US AQI {weather.usAqi}</span>}
              <span className="ml-auto text-[10px] text-muted-foreground">Open-Meteo</span>
            </div>
          )}

          {debrief ? (
            <div className="space-y-2 text-foreground/90">
              <p>{debrief.pacingAssessment}</p>
              {debrief.environmentNote && <p className="text-muted-foreground">{debrief.environmentNote}</p>}
              <p className="rounded-lg border border-accent/25 bg-accent/10 px-3 py-2 text-emerald-200">
                {debrief.recoveryAdvice}
              </p>
            </div>
          ) : (
            <p className="text-muted-foreground">
              Click <strong>Enrich Weather &amp; Debrief</strong> to pull real Open-Meteo
              weather/AQI for this route and compute pacing fade, GAP, and recovery advice.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Heart Rate Zone Distribution (only shown when measured HR exists) */}
      {hrZoneData.length > 0 && (
        <Card className="border-border-strong">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 font-display text-xl uppercase">
              <HeartPulse className="h-5 w-5 text-primary" />
              Heart Rate Zones (Minutes)
            </CardTitle>
            {activity.cardiacDriftPct !== null && activity.cardiacDriftPct !== undefined && (
              <Badge variant={activity.cardiacDriftPct > 5 ? "warning" : "accent"}>
                Cardiac Drift {activity.cardiacDriftPct > 0 ? "+" : ""}
                {activity.cardiacDriftPct}%
              </Badge>
            )}
          </CardHeader>
          <CardContent>
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={hrZoneData}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="zone" stroke="#64748B" fontSize={11} />
                  <YAxis stroke="#64748B" fontSize={11} unit="m" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#141D2F",
                      border: "1px solid rgba(255,255,255,0.12)",
                      borderRadius: "10px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="mins" name="Minutes" fill="#EA580C" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Interactive Map + Route Replay Scrubber */}
      <Card className="overflow-hidden border-border-strong">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border py-3">
          <CardTitle className="font-display text-xl uppercase">Route &amp; Replay</CardTitle>
          {coords.length >= 2 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => openOverlay("pitwall")}
              >
                <Activity className="h-3.5 w-3.5 text-accent" />
                Pit-Wall
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => openOverlay("sdf")}
              >
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Obsidian
              </Button>
              <Button
                size="sm"
                variant="default"
                onClick={() => openOverlay("flyover")}
              >
                <Box className="h-3.5 w-3.5" />
                3D Flyover
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (replayProgressRef.current >= 0.999 || replayMarker === null) {
                    applyReplayProgress(0);
                  }
                  setReplayPlaying((p) => !p);
                }}
              >
                {replayPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {replayPlaying ? "Pause" : "Replay"}
              </Button>
            </div>
          )}
        </CardHeader>
        <RouteMap
          coordinates={replayTrack.coords.length >= 2 ? replayTrack.coords : coords}
          replayMarker={replayMarker}
          replayTrail={replayTrail}
          photoPins={journalPhotos}
          color={sportColor(activity.sportType)}
          className="h-[340px] w-full rounded-none sm:h-[420px]"
        />
        {coords.length >= 2 && (
          <div className="flex flex-wrap items-center gap-3 border-t border-border bg-surface px-4 py-3">
            <span className="min-w-[34px] text-[11px] font-medium text-muted-foreground tabular-nums">
              {Math.round(replayProgress * 100)}%
            </span>
            <input
              type="range"
              min={0}
              max={1000}
              value={Math.round(replayProgress * 1000)}
              onChange={(e) => {
                setReplayPlaying(false);
                applyReplayProgress(Number(e.target.value) / 1000);
              }}
              aria-label="Replay route progress"
              className="h-1.5 flex-1 cursor-pointer appearance-none rounded-lg bg-muted accent-primary"
            />
            {replayMarker && (
              <span className="hidden text-[11px] font-medium text-foreground tabular-nums sm:inline">
                {formatDistance(replayDistM, unit)} · {formatPace(replayPaceSec, unit)}/{unit}
              </span>
            )}
            <div className="flex rounded-lg border border-border bg-card p-0.5 text-[10px] font-bold">
              {([1, 2, 4] as const).map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setReplaySpeed(spd)}
                  className={`rounded px-1.5 py-0.5 ${
                    replaySpeed === spd ? "bg-primary text-white" : "text-muted-foreground"
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Splits & Elevation Profile */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-6">
          <CardHeader>
            <CardTitle className="font-display text-2xl uppercase">Kilometer Splits</CardTitle>
          </CardHeader>
          <CardContent>
            {activity.splits.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No splits available for this activity (minimum 25 m required).
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-3">{unit === "mi" ? "Split" : "KM"}</th>
                      <th className="py-2 pr-3">Dist</th>
                      <th className="py-2 pr-3">Pace</th>
                      <th className="py-2 pr-3">Elev</th>
                      <th className="py-2">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {activity.splits.map((s) => (
                      <tr key={s.splitNumber}>
                        <td className="py-2.5 pr-3 font-semibold text-white">
                          {s.splitNumber}
                        </td>
                        <td className="py-2.5 pr-3 text-muted-foreground">
                          {formatDistance(s.distanceMeters, unit, 2)}
                        </td>
                        <td className="py-2.5 pr-3 font-semibold text-accent">
                          {formatPace(s.avgPaceSecPerKm, unit)}/{unit}
                        </td>
                        <td className="py-2.5 pr-3 text-muted-foreground">
                          {s.elevationDeltaM > 0 ? "+" : ""}
                          {formatElevation(s.elevationDeltaM, unit)}
                        </td>
                        <td className="py-2.5 text-muted-foreground">
                          {formatDuration(s.movingTimeSec || s.elapsedTimeSec)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-6">
          <CardHeader>
            <CardTitle className="font-display text-2xl uppercase">Elevation Profile</CardTitle>
          </CardHeader>
          <CardContent>
            {elevationSeries.length < 2 ? (
              <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-border bg-surface/60 p-4 text-center text-xs text-muted-foreground">
                Altitude data was not reported by the recording device for this activity.
              </div>
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={elevationSeries}>
                    <defs>
                      <linearGradient id="elevFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#EA580C" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#EA580C" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="label" stroke="#64748B" fontSize={11} />
                    <YAxis stroke="#64748B" fontSize={11} unit={unit === "mi" ? "ft" : "m"} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#141D2F",
                        border: "1px solid rgba(255,255,255,0.12)",
                        borderRadius: "10px",
                        fontSize: "12px",
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="altitude"
                      stroke="#EA580C"
                      strokeWidth={2}
                      fill="url(#elevFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Transparency / Missing Data Diagnostics */}
      {activity.missingDataNotes.length > 0 && (
        <Card className="border-border bg-surface/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              Data Quality &amp; Sensor Notes
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {activity.missingDataNotes.map((note, idx) => (
              <div
                key={`${note.code}-${idx}`}
                className="flex items-start gap-2.5 text-xs text-muted-foreground"
              >
                {note.severity === "warning" ? (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                ) : (
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-info" />
                )}
                <span>{note.message}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Garmin / Strava-Grade In-Depth Telemetry & Sensor Diagnostics */}
      <Card className="border-border-strong bg-surface/80">
        <CardHeader className="pb-3">
          <CardTitle className="font-display text-2xl uppercase">
            In-Depth Telemetry &amp; Signal Diagnostics
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 text-xs">
            {[
              { label: "Moving Time", value: formatDuration(activity.movingTimeSec), tag: "Calculated" },
              { label: "Elapsed Time", value: formatDuration(activity.elapsedTimeSec), tag: "Wall clock" },
              { label: "Paused Time", value: formatDuration(activity.pausedTimeSec), tag: "Stopped" },
              {
                label: "Best Pace",
                value: activity.bestPaceSecPerKm ? `${formatPace(activity.bestPaceSecPerKm, unit)}/${unit}` : "—",
                tag: "200m+ window",
              },
              {
                label: "Max Speed",
                value: activity.maxSpeedMps > 0 ? formatSpeed(activity.maxSpeedMps, unit) : "—",
                tag: "Filtered peak",
              },
              {
                label: "Elevation Loss",
                value: formatElevation(activity.elevationLossM, unit),
                tag: activity.minAltitudeM !== null ? "Hysteresis" : "Unavailable",
              },
              {
                label: "Altitude Range",
                value:
                  activity.minAltitudeM !== null && activity.maxAltitudeM !== null
                    ? `${formatElevation(activity.minAltitudeM, unit)} – ${formatElevation(activity.maxAltitudeM, unit)}`
                    : "—",
                tag: "Measured",
              },
              {
                label: "Avg / Max HR",
                value:
                  activity.avgHeartRate
                    ? `${activity.avgHeartRate} / ${activity.maxHeartRate ?? activity.avgHeartRate} bpm`
                    : "—",
                tag: activity.avgHeartRate ? "Measured" : "No HR sensor",
              },
              {
                label: "Aerobic Efficiency",
                value: activity.aerobicEfficiency ? `${activity.aerobicEfficiency} m/min/bpm` : "—",
                tag: activity.aerobicEfficiency ? "Pace÷HR" : "Needs HR",
              },
              {
                label: "Raw / Filtered Pts",
                value: `${activity.pointCount} / ${activity.filteredPointCount}`,
                tag: activity.pointCount > 0 ? `${Math.round(((activity.pointCount - activity.filteredPointCount) / activity.pointCount) * 100)}% accepted` : "Empty",
              },
              {
                label: "GPS Quality Score",
                value: activity.gpsQualityScore !== null ? `${activity.gpsQualityScore} / 100` : "—",
                tag: "Signal health",
              },
              {
                label: "Relative Effort",
                value: (() => {
                  const eff = computeRelativeEffort(activity);
                  return `${eff.score} (${eff.label})`;
                })(),
                tag: computeRelativeEffort(activity).method,
              },
              {
                label: "Pacing Consistency",
                value: (() => {
                  const pc = computePacingConsistency(activity.splits);
                  return pc !== null ? `${pc} / 100` : "—";
                })(),
                tag: "Split CV%",
              },
              {
                label: "Recording Source",
                value: activity.source.replace(/_/g, " ").toUpperCase(),
                tag: activity.status.toUpperCase(),
              },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl border border-border bg-card/80 p-3"
              >
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {stat.label}
                </p>
                <p className="metric-value mt-1 text-xl font-bold text-white tabular-nums">
                  {stat.value}
                </p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">{stat.tag}</p>
              </div>
            ))}
          </div>

          {activity.aiDebrief?.gpsEnrichment && (
            <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-3 text-xs">
              <div className="rounded-xl border border-border bg-card/60 p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  Snap-to-Road (OSRM)
                </p>
                <p className="mt-1 font-semibold text-white tabular-nums">
                  {activity.aiDebrief.gpsEnrichment.mapMatchedDistanceMeters !== null
                    ? `${formatDistance(activity.aiDebrief.gpsEnrichment.mapMatchedDistanceMeters, unit)} matched`
                    : "Raw GPS track kept"}
                </p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  Raw GPS: {formatDistance(activity.aiDebrief.gpsEnrichment.rawDistanceMeters, unit)}
                  {activity.aiDebrief.gpsEnrichment.mapMatchedConfidence !== null
                    ? ` · conf ${Math.round(activity.aiDebrief.gpsEnrichment.mapMatchedConfidence * 100)}%`
                    : ""}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card/60 p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  Terrain Elevation (DEM)
                </p>
                <p className="mt-1 font-semibold text-white tabular-nums">
                  {activity.aiDebrief.gpsEnrichment.demElevationGainM !== null
                    ? `+${formatElevation(activity.aiDebrief.gpsEnrichment.demElevationGainM, unit)} / -${formatElevation(activity.aiDebrief.gpsEnrichment.demElevationLossM ?? 0, unit)}`
                    : "Phone GPS altitude used"}
                </p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  Raw GPS:{" "}
                  {activity.aiDebrief.gpsEnrichment.rawElevationGainM !== null
                    ? `+${formatElevation(activity.aiDebrief.gpsEnrichment.rawElevationGainM, unit)}`
                    : "—"}
                  {activity.aiDebrief.gpsEnrichment.demProvider ? " · Open-Meteo DEM" : ""}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card/60 p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  GPS Gap Protection
                </p>
                <p className="mt-1 font-semibold text-white tabular-nums">
                  {activity.aiDebrief.gpsEnrichment.gapBreakCount === 0
                    ? "Continuous fix (0 gaps)"
                    : `${activity.aiDebrief.gpsEnrichment.gapBreakCount} gap${activity.aiDebrief.gpsEnrichment.gapBreakCount === 1 ? "" : "s"} (>25s)`}
                </p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  Long gaps are never straight-line bridged
                </p>
              </div>
            </div>
          )}

          {isOwner && activity.points.length > 0 && (() => {
            const accuracies = activity.points
              .map((p) => p.accuracyM)
              .filter((v): v is number => v !== null && Number.isFinite(v));
            const avgAcc = accuracies.length
              ? (accuracies.reduce((s, v) => s + v, 0) / accuracies.length).toFixed(1)
              : null;
            const minAcc = accuracies.length ? Math.min(...accuracies).toFixed(1) : null;
            const maxAcc = accuracies.length ? Math.max(...accuracies).toFixed(1) : null;
            const altCount = activity.points.filter((p) => p.altitudeM !== null).length;
            const hrCount = activity.points.filter((p) => p.heartRate !== null).length;
            const reasonCounts = new Map<string, number>();
            for (const pt of activity.points) {
              if (pt.isFilteredOut && pt.filterReason) {
                reasonCounts.set(pt.filterReason, (reasonCounts.get(pt.filterReason) ?? 0) + 1);
              }
            }
            const firstPt = activity.points.find((p) => !p.isFilteredOut) ?? activity.points[0];
            const lastPt =
              [...activity.points].reverse().find((p) => !p.isFilteredOut) ??
              activity.points[activity.points.length - 1];

            return (
              <div className="space-y-3 border-t border-border pt-4 text-xs">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-border bg-card/60 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Horizontal Accuracy (±m)
                    </p>
                    <p className="mt-1 font-semibold text-white tabular-nums">
                      {avgAcc ? `Avg ±${avgAcc}m (min ${minAcc}m · max ${maxAcc}m)` : "Not reported by source"}
                    </p>
                  </div>
                  <div className="rounded-xl border border-border bg-card/60 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Sensor Coverage
                    </p>
                    <p className="mt-1 font-semibold text-white tabular-nums">
                      Altitude {Math.round((altCount / activity.points.length) * 100)}% · HR{" "}
                      {Math.round((hrCount / activity.points.length) * 100)}%
                    </p>
                  </div>
                  <div className="rounded-xl border border-border bg-card/60 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Start → End Fix (Owner Only)
                    </p>
                    <p className="mt-1 truncate font-mono text-[11px] text-white">
                      {firstPt.lat.toFixed(5)},{firstPt.lng.toFixed(5)} → {lastPt.lat.toFixed(5)},
                      {lastPt.lng.toFixed(5)}
                    </p>
                  </div>
                </div>

                {reasonCounts.size > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-muted-foreground">Filtered reasons:</span>
                    {Array.from(reasonCounts.entries()).map(([reason, count]) => (
                      <Badge key={reason} variant="warning" className="text-[10px]">
                        {reason.replace(/_/g, " ")}: {count}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {activity.splits.length >= 2 && (
            <div className="border-t border-border pt-4">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Split Pace Comparison (min/{unit})
              </p>
              <div className="h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={activity.splits.map((s) => ({
                      split: unit === "mi" ? `S${s.splitNumber}` : `KM ${s.splitNumber}`,
                      paceMin: s.avgPaceSecPerKm
                        ? Number(((s.avgPaceSecPerKm * (unit === "mi" ? 1.609344 : 1)) / 60).toFixed(2))
                        : 0,
                    }))}
                  >
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="split" stroke="#64748B" fontSize={11} />
                    <YAxis stroke="#64748B" fontSize={11} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#141D2F",
                        border: "1px solid rgba(255,255,255,0.12)",
                        borderRadius: "10px",
                        fontSize: "12px",
                      }}
                    />
                    <Bar dataKey="paceMin" name={`Pace (min/${unit})`} fill="#10B981" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Photo Pins & Voice-Note Micro-Diary */}
      <div className="grid gap-6 lg:grid-cols-2">
        <PhotoJournalCard
          activityId={activity.id}
          points={activity.points}
          photos={journalPhotos}
          isOwner={isOwner}
          unit={unit}
          onPhotosChange={setJournalPhotos}
        />
        <VoiceDiaryCard
          activityId={activity.id}
          notes={voiceNotes}
          isOwner={isOwner}
          onNotesChange={setVoiceNotes}
        />
      </div>

      {/* Deep Telemetry Lab: GA Pacing, Bonk ODE, Lyapunov, GNSS Integrity & ZK Proof */}
      <ActivityTelemetryLab activity={activity} unit={unit} />

      {/* 3D Drone Flyover Modal (lazy-loaded on demand) */}
      {flyoverOpen && (
        <Flyover3DModal
          title={activity.title}
          points={activity.points}
          fallbackCoords={coords}
          photos={journalPhotos}
          unit={unit}
          accentColor={sportColor(activity.sportType)}
          startedAt={activity.startedAt}
          open={flyoverOpen}
          onClose={() => setFlyoverOpen(false)}
        />
      )}

      {/* Ray-Marched SDF Obsidian Replay Modal */}
      {sdfOpen && (
        <SdfObsidianModal
          title={activity.title}
          points={activity.points}
          fallbackCoords={coords}
          unit={unit}
          accentColor={sportColor(activity.sportType)}
          open={sdfOpen}
          onClose={() => setSdfOpen(false)}
        />
      )}

      {/* NASA / F1 Pit-Wall Telemetry Console */}
      {pitWallOpen && (
        <PitWallConsole
          activity={activity}
          unit={unit}
          open={pitWallOpen}
          onClose={() => openOverlay(null)}
          onOpenFlyover={() => openOverlay("flyover")}
          onOpenSdf={() => openOverlay("sdf")}
        />
      )}

      {/* Likes & Comments */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="font-display text-2xl uppercase">Kudos &amp; Comments</CardTitle>
          <Button
            variant={liked ? "default" : "secondary"}
            size="sm"
            onClick={handleToggleLike}
            disabled={togglingLike}
          >
            <Heart className={`h-4 w-4 ${liked ? "fill-current" : ""}`} />
            {likeCount}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {comments.length === 0 ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <MessageSquare className="h-3.5 w-3.5" />
              No comments yet. Be the first to encourage this effort.
            </p>
          ) : (
            <div className="space-y-3">
              {comments.map((c) => (
                <div key={c.id} className="rounded-xl border border-border bg-surface p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">{c.author.displayName}</span>
                    <span className="text-muted-foreground">{formatDateTime(c.createdAt)}</span>
                  </div>
                  <p className="mt-1 text-foreground/90">{c.content}</p>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handlePostComment} className="flex gap-2">
            <Input
              placeholder="Write a comment..."
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              maxLength={1000}
            />
            <Button type="submit" disabled={postingComment || !commentText.trim()}>
              <Send className="h-4 w-4" />
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
