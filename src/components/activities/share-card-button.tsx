"use client";

import * as React from "react";
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  MessageCircle,
  Share2,
  Shield,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { computeRelativeEffort } from "@/features/analytics/effort-score";
import { decodePolyline, trimRouteForPrivacy } from "@/features/gps/engine";
import type { ActivitySummary, UnitSystem } from "@/types/domain";
import {
  formatDateShort,
  formatDistance,
  formatDuration,
  formatElevation,
  formatPace,
  sportFullLabel,
} from "@/utils/format";

type PosterFormat = "story" | "post" | "twitter";
type PosterTheme = "obsidian" | "velocity" | "sunset";

const FORMAT_SPECS: Record<PosterFormat, { label: string; w: number; h: number }> = {
  story: { label: "Story 9:16", w: 1080, h: 1920 },
  post: { label: "Feed 4:5", w: 1080, h: 1350 },
  twitter: { label: "X 16:9", w: 1200, h: 675 },
};

const THEME_SPECS: Record<
  PosterTheme,
  { label: string; bgTop: string; bgMid: string; bgBot: string; glow: string; route: string; accent: string }
> = {
  obsidian: {
    label: "Obsidian",
    bgTop: "#0B1120",
    bgMid: "#111A2E",
    bgBot: "#090E1A",
    glow: "rgba(234,88,12,0.28)",
    route: "#EA580C",
    accent: "#10B981",
  },
  velocity: {
    label: "Velocity",
    bgTop: "#041A18",
    bgMid: "#0B2427",
    bgBot: "#071316",
    glow: "rgba(16,185,129,0.28)",
    route: "#10B981",
    accent: "#38BDF8",
  },
  sunset: {
    label: "Sunset",
    bgTop: "#1F0D12",
    bgMid: "#2A1215",
    bgBot: "#0D0A14",
    glow: "rgba(249,115,22,0.34)",
    route: "#F97316",
    accent: "#FBBF24",
  },
};

function renderPosterToCanvas(
  canvas: HTMLCanvasElement,
  activity: ActivitySummary,
  options: {
    unit: UnitSystem;
    format: PosterFormat;
    theme: PosterTheme;
    privacyTrim: boolean;
    privacyRadiusMeters: number;
  }
): { didTrim: boolean } {
  const { w, h } = FORMAT_SPECS[options.format];
  const theme = THEME_SPECS[options.theme];
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { didTrim: false };

  const isWide = options.format === "twitter";
  const isStory = options.format === "story";
  const padX = isWide ? 56 : 78;

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, w * 0.4, h);
  grad.addColorStop(0, theme.bgTop);
  grad.addColorStop(0.55, theme.bgMid);
  grad.addColorStop(1, theme.bgBot);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Atmospheric radial glow
  const glow = ctx.createRadialGradient(w * 0.78, h * 0.18, 20, w * 0.78, h * 0.18, Math.max(w, h) * 0.5);
  glow.addColorStop(0, theme.glow);
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Subtle decorative grid dots inside background
  ctx.fillStyle = "rgba(255,255,255,0.03)";
  const step = isWide ? 48 : 64;
  for (let gx = step; gx < w; gx += step) {
    for (let gy = step; gy < h; gy += step) {
      ctx.fillRect(gx, gy, 2, 2);
    }
  }

  // Brand Header
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `bold ${isWide ? 32 : 44}px sans-serif`;
  ctx.fillText("STRIDE", padX, isWide ? 68 : isStory ? 132 : 104);
  ctx.fillStyle = theme.route;
  ctx.fillText("AI", padX + (isWide ? 128 : 178), isWide ? 68 : isStory ? 132 : 104);

  // Sport & Date pill text
  ctx.fillStyle = "#94A3B8";
  ctx.font = `600 ${isWide ? 18 : 26}px sans-serif`;
  ctx.fillText(
    `${sportFullLabel(activity.sportType).toUpperCase()}  ·  ${formatDateShort(activity.startedAt).toUpperCase()}`,
    padX,
    isWide ? 104 : isStory ? 184 : 154
  );

  // Title
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `bold ${isWide ? 38 : 54}px sans-serif`;
  ctx.fillText(activity.title.slice(0, isWide ? 24 : 26), padX, isWide ? 156 : isStory ? 264 : 226);

  // Compute route geometry box
  const boxX = isWide ? 640 : padX;
  const boxY = isWide ? 56 : isStory ? 330 : 284;
  const boxW = isWide ? 504 : w - padX * 2;
  const boxH = isWide ? 520 : isStory ? 840 : 570;

  ctx.fillStyle = "rgba(9, 14, 26, 0.58)";
  ctx.strokeStyle = "rgba(255,255,255,0.1)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 28);
  ctx.fill();
  ctx.stroke();

  let didTrim = false;
  if (activity.summaryPolyline) {
    const raw = decodePolyline(activity.summaryPolyline);
    const safe =
      options.privacyTrim && options.privacyRadiusMeters > 0
        ? trimRouteForPrivacy(raw, options.privacyRadiusMeters)
        : { coords: raw, trimmed: false };
    const useTrimmed = safe.trimmed && safe.coords.length >= 2;
    const pts = useTrimmed ? safe.coords : raw;
    didTrim = useTrimmed;

    if (pts.length >= 2) {
      let minLat = Infinity,
        maxLat = -Infinity,
        minLng = Infinity,
        maxLng = -Infinity;
      for (const [lat, lng] of pts) {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
      }

      const midLat = (minLat + maxLat) / 2;
      const cosLat = Math.max(0.2, Math.cos((midLat * Math.PI) / 180));
      const spanX = Math.max((maxLng - minLng) * cosLat, 0.0002);
      const spanY = Math.max(maxLat - minLat, 0.0002);
      const innerPad = isWide ? 54 : 74;
      const scale = Math.min((boxW - innerPad * 2) / spanX, (boxH - innerPad * 2) / spanY);
      const offsetX = boxX + (boxW - spanX * scale) / 2;
      const offsetY = boxY + (boxH - spanY * scale) / 2;

      const mapPt = ([lat, lng]: [number, number]) => ({
        x: offsetX + (lng - minLng) * cosLat * scale,
        y: offsetY + (maxLat - lat) * scale,
      });

      // Outer glow
      ctx.strokeStyle = theme.route;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = isWide ? 18 : 26;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const c = mapPt(p);
        if (idx === 0) ctx.moveTo(c.x, c.y);
        else ctx.lineTo(c.x, c.y);
      });
      ctx.stroke();

      // Main crisp route path
      ctx.globalAlpha = 1;
      ctx.lineWidth = isWide ? 7 : 10;
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const c = mapPt(p);
        if (idx === 0) ctx.moveTo(c.x, c.y);
        else ctx.lineTo(c.x, c.y);
      });
      ctx.stroke();

      // Start (emerald) & End (route accent) markers
      const s = mapPt(pts[0]);
      const e = mapPt(pts[pts.length - 1]);
      ctx.beginPath();
      ctx.fillStyle = "#10B981";
      ctx.strokeStyle = "#0B1120";
      ctx.lineWidth = 4;
      ctx.arc(s.x, s.y, isWide ? 9 : 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.fillStyle = theme.route;
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 4;
      ctx.arc(e.x, e.y, isWide ? 9 : 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = "#64748B";
    ctx.font = `600 ${isWide ? 20 : 28}px sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("NO GPS ROUTE CAPTURED", boxX + boxW / 2, boxY + boxH / 2);
    ctx.textAlign = "left";
  }

  // Telemetry Metrics Grid
  const effort = computeRelativeEffort(activity);
  const metrics = [
    { label: "DISTANCE", value: formatDistance(activity.distanceMeters, options.unit), color: "#FFFFFF" },
    { label: "MOVING TIME", value: formatDuration(activity.movingTimeSec), color: "#FFFFFF" },
    { label: "AVG PACE", value: `${formatPace(activity.avgPaceSecPerKm, options.unit)}/${options.unit}`, color: theme.accent },
    { label: "ELEV GAIN", value: formatElevation(activity.elevationGainM, options.unit), color: "#FFFFFF" },
    ...(isWide
      ? []
      : [
          {
            label: activity.avgHeartRate ? "AVG HEART RATE" : "EFFORT SCORE",
            value: activity.avgHeartRate ? `${activity.avgHeartRate} bpm` : `${effort.score} (${effort.label})`,
            color: theme.route,
          },
          {
            label: activity.weatherData?.temperatureC !== null && activity.weatherData?.temperatureC !== undefined ? "WEATHER" : "GPS QUALITY",
            value:
              activity.weatherData?.temperatureC !== null && activity.weatherData?.temperatureC !== undefined
                ? `${activity.weatherData.temperatureC}°C · ${activity.weatherData.condition}`
                : activity.gpsQualityScore !== null
                  ? `${activity.gpsQualityScore}/100`
                  : "—",
            color: "#FFFFFF",
          },
        ]),
  ];

  metrics.forEach((m, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = padX + col * (isWide ? 280 : 478);
    const baseY = isWide ? 248 : isStory ? 1272 : 958;
    const rowGap = isWide ? 124 : isStory ? 148 : 112;
    const y = baseY + row * rowGap;

    ctx.fillStyle = "#94A3B8";
    ctx.font = `600 ${isWide ? 16 : 22}px sans-serif`;
    ctx.fillText(m.label, x, y);
    ctx.fillStyle = m.color;
    ctx.font = `bold ${isWide ? 38 : isStory ? 54 : 48}px sans-serif`;
    ctx.fillText(m.value.slice(0, 18), x, y + (isWide ? 48 : 56));
  });

  // Footer
  const footerY = isWide ? 626 : isStory ? 1824 : 1296;
  ctx.strokeStyle = "rgba(255,255,255,0.1)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, footerY - (isWide ? 36 : 44));
  ctx.lineTo(w - padX, footerY - (isWide ? 36 : 44));
  ctx.stroke();

  ctx.fillStyle = "#64748B";
  ctx.font = `500 ${isWide ? 16 : 22}px sans-serif`;
  const trimNote = didTrim
    ? `Privacy-trimmed (${options.privacyRadiusMeters}m)`
    : options.privacyTrim
      ? "Short route (untrimmed)"
      : "Full route";
  ctx.fillText(`${trimNote}  ·  Effort ${effort.score} (${effort.label})  ·  STRIDE AI`, padX, footerY);

  return { didTrim };
}

export function ShareCardButton({
  activity,
  unit = "km",
  privacyRadiusMeters = 200,
}: {
  activity: ActivitySummary;
  unit?: UnitSystem;
  privacyRadiusMeters?: number;
}) {
  const [open, setOpen] = React.useState(false);
  const [format, setFormat] = React.useState<PosterFormat>("post");
  const [theme, setTheme] = React.useState<PosterTheme>("obsidian");
  const [privacyTrim, setPrivacyTrim] = React.useState(privacyRadiusMeters > 0);
  const [copiedText, setCopiedText] = React.useState(false);
  const [copiedImg, setCopiedImg] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);

  const effort = React.useMemo(() => computeRelativeEffort(activity), [activity]);

  const shareCaption = React.useMemo(() => {
    const lines = [
      `${activity.title} — ${sportFullLabel(activity.sportType)}`,
      `Distance: ${formatDistance(activity.distanceMeters, unit)}`,
      `Time: ${formatDuration(activity.movingTimeSec)} | Pace: ${formatPace(activity.avgPaceSecPerKm, unit)}/${unit}`,
      `Elev Gain: ${formatElevation(activity.elevationGainM, unit)} | Effort: ${effort.score} (${effort.label})`,
    ];
    if (activity.avgHeartRate) lines.push(`Avg HR: ${activity.avgHeartRate} bpm`);
    if (activity.weatherData?.temperatureC !== null && activity.weatherData?.temperatureC !== undefined) {
      lines.push(`Weather: ${activity.weatherData.condition}, ${activity.weatherData.temperatureC}°C`);
    }
    lines.push("Tracked with STRIDE AI");
    return lines.join("\n");
  }, [activity, unit, effort]);

  React.useEffect(() => {
    if (!open || !canvasRef.current) return;
    renderPosterToCanvas(canvasRef.current, activity, {
      unit,
      format,
      theme,
      privacyTrim,
      privacyRadiusMeters,
    });
  }, [open, activity, unit, format, theme, privacyTrim, privacyRadiusMeters]);

  const getPosterBlob = async (): Promise<Blob | null> => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
  };

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.download = `stride-ai-${format}-${activity.id.slice(0, 8)}.png`;
    link.href = url;
    link.click();
    toast.success("Fitness poster downloaded!");
  };

  const handleCopyImage = async () => {
    setBusy(true);
    try {
      const blob = await getPosterBlob();
      if (!blob || typeof ClipboardItem === "undefined") {
        toast.error("Image clipboard copy not supported here — tap Download PNG instead.");
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopiedImg(true);
      toast.success("Poster image copied! Paste it into WhatsApp, X, or Instagram.");
      setTimeout(() => setCopiedImg(false), 2000);
    } catch {
      toast.error("Could not copy image — tap Download PNG or Share instead.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCaption = async () => {
    try {
      await navigator.clipboard.writeText(shareCaption);
      setCopiedText(true);
      toast.success("Stats caption copied!");
      setTimeout(() => setCopiedText(false), 2000);
    } catch {
      toast.error("Could not copy text.");
    }
  };

  const handleNativeShare = async () => {
    setBusy(true);
    try {
      const blob = await getPosterBlob();
      const file = blob
        ? new File([blob], `stride-ai-${activity.id.slice(0, 8)}.png`, { type: "image/png" })
        : null;

      if (typeof navigator !== "undefined" && navigator.share) {
        if (file && navigator.canShare?.({ files: [file] })) {
          await navigator.share({ title: activity.title, text: shareCaption, files: [file] });
        } else {
          await navigator.share({ title: activity.title, text: shareCaption });
        }
        return;
      }
      handleDownload();
    } catch (err) {
      if (err instanceof Error && err.name !== "AbortError") {
        toast.error("Could not open share sheet. Downloaded PNG instead.");
        handleDownload();
      }
    } finally {
      setBusy(false);
    }
  };

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareCaption)}`;
  const twitterUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareCaption)}`;

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <Share2 className="h-4 w-4" />
        Share Poster
      </Button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Share fitness poster"
        >
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border-strong bg-surface shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <div>
                <h2 className="font-display text-2xl font-bold uppercase text-white">
                  Share Fitness Poster
                </h2>
                <p className="text-xs text-muted-foreground">
                  WhatsApp, X (Twitter), Instagram Stories, or Copy
                </p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="Close share dialog">
                <X className="h-5 w-5" />
              </Button>
            </div>

            <div className="grid gap-5 overflow-y-auto p-5 md:grid-cols-12">
              {/* Live Canvas Preview */}
              <div className="flex items-center justify-center rounded-xl border border-border bg-background/80 p-3 md:col-span-6">
                <canvas
                  ref={canvasRef}
                  className="max-h-[400px] w-auto rounded-lg shadow-lg"
                />
              </div>

              {/* Controls & Share Actions */}
              <div className="flex flex-col justify-between space-y-4 md:col-span-6">
                <div className="space-y-4">
                  {/* Format Picker */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Platform Format
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {(Object.keys(FORMAT_SPECS) as PosterFormat[]).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setFormat(f)}
                          className={`rounded-xl border px-2 py-2 text-[11px] font-semibold transition-colors ${
                            format === f
                              ? "border-primary bg-primary text-white"
                              : "border-border bg-card text-muted-foreground hover:text-white"
                          }`}
                        >
                          {FORMAT_SPECS[f].label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Theme Picker */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Poster Theme
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {(Object.keys(THEME_SPECS) as PosterTheme[]).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setTheme(t)}
                          className={`rounded-xl border px-2 py-2 text-[11px] font-semibold transition-colors ${
                            theme === t
                              ? "border-primary bg-primary/15 text-white"
                              : "border-border bg-card text-muted-foreground hover:text-white"
                          }`}
                        >
                          {THEME_SPECS[t].label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Privacy Trim Toggle */}
                  <button
                    type="button"
                    onClick={() => setPrivacyTrim((v) => !v)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-xs ${
                      privacyTrim
                        ? "border-accent/40 bg-accent/10 text-emerald-200"
                        : "border-border bg-card text-muted-foreground"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Shield className="h-4 w-4" />
                      Trim {privacyRadiusMeters}m start/end
                    </span>
                    <span className="font-bold uppercase">{privacyTrim ? "On" : "Off"}</span>
                  </button>
                </div>

                {/* One-Tap Share Buttons */}
                <div className="space-y-2 pt-2">
                  <Button className="w-full" size="lg" onClick={() => void handleNativeShare()} disabled={busy}>
                    <Share2 className="h-4 w-4" />
                    Share Poster (Apps / Stories)
                  </Button>

                  <div className="grid grid-cols-2 gap-2">
                    <Button asChild variant="secondary" size="sm">
                      <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
                        <MessageCircle className="h-4 w-4 text-emerald-400" />
                        WhatsApp
                      </a>
                    </Button>
                    <Button asChild variant="secondary" size="sm">
                      <a href={twitterUrl} target="_blank" rel="noopener noreferrer">
                        <X className="h-3.5 w-3.5" />
                        Post on X
                      </a>
                    </Button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" size="sm" onClick={() => void handleCopyImage()} disabled={busy}>
                      {copiedImg ? <Check className="h-3.5 w-3.5 text-accent" /> : <ImageIcon className="h-3.5 w-3.5" />}
                      {copiedImg ? "Copied!" : "Copy Image"}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => void handleCopyCaption()}>
                      {copiedText ? <Check className="h-3.5 w-3.5 text-accent" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedText ? "Copied!" : "Copy Stats"}
                    </Button>
                  </div>

                  <Button variant="ghost" size="sm" className="w-full" onClick={handleDownload}>
                    <Download className="h-4 w-4" />
                    Download High-Res PNG
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
