"use client";

import * as React from "react";
import {
  Camera,
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Layers,
  Loader2,
  MessageCircle,
  Share2,
  Shield,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { computeRelativeEffort } from "@/features/analytics/effort-score";
import { decodePolyline, trimRouteForPrivacy } from "@/features/gps/engine";
import {
  isNativeSharePlatform,
  saveMediaFile,
  sharePosterImage,
} from "@/features/share/native-share";
import type { ActivitySummary, GpsPoint, JournalPhotoPin, UnitSystem } from "@/types/domain";
import {
  formatDateShort,
  formatDistance,
  formatDuration,
  formatElevation,
  formatPace,
  sportFullLabel,
} from "@/utils/format";

type PosterFormat = "story" | "post" | "square" | "twitter";
type PosterStyle = "sticker" | "photo" | "topo" | "gallery";
type PosterAccent = "ember" | "volt" | "ice" | "gold";

const FORMAT_SPECS: Record<PosterFormat, { label: string; w: number; h: number }> = {
  story: { label: "9:16", w: 1080, h: 1920 },
  post: { label: "4:5", w: 1080, h: 1350 },
  square: { label: "1:1", w: 1080, h: 1080 },
  twitter: { label: "16:9", w: 1200, h: 675 },
};

const ACCENT_SPECS: Record<
  PosterAccent,
  { label: string; primary: string; glow: string; bgTop: string; bgBot: string }
> = {
  ember: {
    label: "Strava",
    primary: "#FC4C02",
    glow: "rgba(252, 76, 2, 0.35)",
    bgTop: "#131720",
    bgBot: "#07090D",
  },
  volt: {
    label: "Emerald",
    primary: "#10B981",
    glow: "rgba(16, 185, 129, 0.32)",
    bgTop: "#081C18",
    bgBot: "#050A0A",
  },
  ice: {
    label: "Glacier",
    primary: "#38BDF8",
    glow: "rgba(56, 189, 248, 0.32)",
    bgTop: "#0A1726",
    bgBot: "#06090F",
  },
  gold: {
    label: "Pure",
    primary: "#FFFFFF",
    glow: "rgba(255, 255, 255, 0.25)",
    bgTop: "#141414",
    bgBot: "#050505",
  },
};

function getDisplayFont(): string {
  return '"Barlow Condensed", "Barlow", system-ui, -apple-system, sans-serif';
}

function getBodyFont(): string {
  return '"Barlow", system-ui, -apple-system, sans-serif';
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number
) {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const targetRatio = targetW / Math.max(1, targetH);
  let sx = 0,
    sy = 0,
    sw = img.naturalWidth,
    sh = img.naturalHeight;
  if (imgRatio > targetRatio) {
    sw = img.naturalHeight * targetRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / targetRatio;
    sy = (img.naturalHeight - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
}

function drawRoutePath(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  box: { x: number; y: number; w: number; h: number },
  color: string,
  lineWidth: number,
  showPins: boolean
) {
  if (pts.length < 2) return;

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
  const scale = Math.min(box.w / spanX, box.h / spanY);
  const offsetX = box.x + (box.w - spanX * scale) / 2;
  const offsetY = box.y + (box.h - spanY * scale) / 2;

  const project = ([lat, lng]: [number, number]) => ({
    x: offsetX + (lng - minLng) * cosLat * scale,
    y: offsetY + (maxLat - lat) * scale,
  });

  const trace = () => {
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const c = project(p);
      if (idx === 0) ctx.moveTo(c.x, c.y);
      else ctx.lineTo(c.x, c.y);
    });
  };

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Soft neon halo
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = lineWidth * 3.1;
  trace();
  ctx.stroke();

  // Crisp core line
  ctx.globalAlpha = 1;
  ctx.lineWidth = lineWidth;
  trace();
  ctx.stroke();

  // Subtle white inner sheen on non-white routes
  if (color.toUpperCase() !== "#FFFFFF") {
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = Math.max(1.5, lineWidth * 0.26);
    trace();
    ctx.stroke();
  }

  if (showPins) {
    const start = project(pts[0]);
    const end = project(pts[pts.length - 1]);
    ctx.fillStyle = "#10B981";
    ctx.strokeStyle = "#090D16";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(start.x, start.y, lineWidth * 1.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(end.x, end.y, lineWidth * 1.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawTopographicLines(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  color: string
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.06;
  ctx.lineWidth = 2;
  for (let i = 0; i < 16; i++) {
    ctx.beginPath();
    const cx = w * 0.85 - i * (w * 0.04);
    const cy = h * 0.16 + i * (h * 0.035);
    ctx.ellipse(
      cx,
      cy,
      w * (0.28 + i * 0.08),
      h * (0.12 + i * 0.05),
      -0.35 + i * 0.02,
      0,
      Math.PI * 2
    );
    ctx.stroke();
  }
  ctx.restore();
}

function drawElevationSparkline(
  ctx: CanvasRenderingContext2D,
  points: GpsPoint[],
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
) {
  const alts = points
    .filter((p) => !p.isFilteredOut && p.altitudeM !== null && Number.isFinite(p.altitudeM))
    .map((p) => Number(p.altitudeM));
  if (alts.length < 4) return;

  const step = Math.max(1, Math.floor(alts.length / 48));
  const sampled = alts.filter((_, idx) => idx % step === 0 || idx === alts.length - 1);
  const minA = Math.min(...sampled);
  const maxA = Math.max(...sampled);
  const range = Math.max(1, maxA - minA);

  ctx.save();
  const fillGrad = ctx.createLinearGradient(x, y, x, y + h);
  fillGrad.addColorStop(0, `${color}55`);
  fillGrad.addColorStop(1, `${color}00`);

  ctx.beginPath();
  sampled.forEach((a, i) => {
    const px = x + (i / (sampled.length - 1)) * w;
    const py = y + h - ((a - minA) / range) * h;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fillStyle = fillGrad;
  ctx.fill();

  ctx.beginPath();
  sampled.forEach((a, i) => {
    const px = x + (i / (sampled.length - 1)) * w;
    const py = y + h - ((a - minA) / range) * h;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.restore();
}

function renderPosterToCanvas(
  canvas: HTMLCanvasElement,
  activity: ActivitySummary,
  points: GpsPoint[],
  options: {
    unit: UnitSystem;
    format: PosterFormat;
    style: PosterStyle;
    accent: PosterAccent;
    privacyTrim: boolean;
    privacyRadiusMeters: number;
    bgImage: HTMLImageElement | null;
  }
): { didTrim: boolean } {
  const { w, h } = FORMAT_SPECS[options.format];
  const accent = ACCENT_SPECS[options.accent];
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { didTrim: false };

  ctx.clearRect(0, 0, w, h);

  const displayFont = getDisplayFont();
  const bodyFont = getBodyFont();
  const isWide = options.format === "twitter";
  const isStory = options.format === "story";
  const isSquare = options.format === "square";

  // Extract safe route coordinates
  let pts: Array<[number, number]> = [];
  let didTrim = false;
  if (activity.summaryPolyline) {
    const raw = decodePolyline(activity.summaryPolyline);
    const safe =
      options.privacyTrim && options.privacyRadiusMeters > 0
        ? trimRouteForPrivacy(raw, options.privacyRadiusMeters)
        : { coords: raw, trimmed: false };
    didTrim = safe.trimmed && safe.coords.length >= 2;
    pts = didTrim ? safe.coords : raw;
  }

  const distText = formatDistance(activity.distanceMeters, options.unit);
  const timeText = formatDuration(activity.movingTimeSec);
  const paceText = `${formatPace(activity.avgPaceSecPerKm, options.unit)}/${options.unit}`;
  const elevText = formatElevation(activity.elevationGainM, options.unit);
  const effort = computeRelativeEffort(activity);
  const routeColor = options.style === "sticker" ? "#FFFFFF" : accent.primary;

  // --- BACKGROUND ---
  if (options.style === "topo") {
    const bg = ctx.createLinearGradient(0, 0, w * 0.3, h);
    bg.addColorStop(0, accent.bgTop);
    bg.addColorStop(1, accent.bgBot);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const glow = ctx.createRadialGradient(
      w * 0.5,
      h * 0.35,
      30,
      w * 0.5,
      h * 0.35,
      Math.max(w, h) * 0.55
    );
    glow.addColorStop(0, accent.glow);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    drawTopographicLines(ctx, w, h, accent.primary);
  } else if (options.style === "gallery") {
    ctx.fillStyle = "#060608";
    ctx.fillRect(0, 0, w, h);
  } else if (options.style === "photo") {
    if (options.bgImage) {
      drawCoverImage(ctx, options.bgImage, w, h);
      const topScrim = ctx.createLinearGradient(0, 0, 0, h * 0.32);
      topScrim.addColorStop(0, "rgba(0,0,0,0.68)");
      topScrim.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = topScrim;
      ctx.fillRect(0, 0, w, h);

      const botScrim = ctx.createLinearGradient(0, h * 0.42, 0, h);
      botScrim.addColorStop(0, "rgba(0,0,0,0)");
      botScrim.addColorStop(0.65, "rgba(0,0,0,0.72)");
      botScrim.addColorStop(1, "rgba(0,0,0,0.9)");
      ctx.fillStyle = botScrim;
      ctx.fillRect(0, 0, w, h);
    } else {
      const fallback = ctx.createLinearGradient(0, 0, w, h);
      fallback.addColorStop(0, "#1E293B");
      fallback.addColorStop(1, "#0B1120");
      ctx.fillStyle = fallback;
      ctx.fillRect(0, 0, w, h);
    }
  }
  // `sticker` leaves canvas 100% transparent!

  // Drop shadow on sticker & photo overlays so white text pops over bright photos
  const setShadow = (enabled: boolean) => {
    if (enabled && (options.style === "sticker" || options.style === "photo")) {
      ctx.shadowColor = "rgba(0,0,0,0.65)";
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 4;
    } else {
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
    }
  };

  // --- LAYOUT: STICKER MODE (Iconic Strava Transparent Story Overlay) ---
  if (options.style === "sticker") {
    ctx.textAlign = "center";
    const cx = w / 2;
    setShadow(true);

    // Subtle sport badge
    ctx.font = `700 ${isWide ? 24 : 32}px ${bodyFont}`;
    ctx.fillStyle = accent.primary === "#FFFFFF" ? "#FFFFFF" : accent.primary;
    ctx.fillText(sportFullLabel(activity.sportType).toUpperCase(), cx, isWide ? 82 : h * 0.14);

    // Centered route silhouette
    if (pts.length >= 2) {
      drawRoutePath(
        ctx,
        pts,
        {
          x: w * 0.18,
          y: isWide ? 110 : h * 0.18,
          w: w * 0.64,
          h: isWide ? 240 : h * 0.31,
        },
        routeColor,
        isWide ? 10 : 14,
        false
      );
    }

    // Stacked iconic Strava numbers
    const stats = [
      { label: "DISTANCE", value: distText },
      { label: "PACE", value: paceText },
      { label: "TIME", value: timeText },
    ];
    if (isWide) {
      stats.forEach((s, i) => {
        const sx = w * (0.22 + i * 0.28);
        ctx.font = `600 22px ${bodyFont}`;
        ctx.fillStyle = "rgba(255,255,255,0.82)";
        ctx.fillText(s.label, sx, 445);
        ctx.font = `800 72px ${displayFont}`;
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(s.value, sx, 520);
      });
    } else {
      const startY = h * 0.57;
      const gap = isStory ? 185 : isSquare ? 120 : 145;
      stats.forEach((s, i) => {
        ctx.font = `600 ${isStory ? 30 : 26}px ${bodyFont}`;
        ctx.fillStyle = "rgba(255,255,255,0.82)";
        ctx.fillText(s.label, cx, startY + i * gap);
        ctx.font = `800 ${isStory ? 116 : isSquare ? 78 : 96}px ${displayFont}`;
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(s.value, cx, startY + i * gap + (isStory ? 96 : isSquare ? 68 : 80));
      });
    }

    // Clean brand wordmark
    ctx.font = `800 ${isWide ? 28 : 38}px ${displayFont}`;
    ctx.fillStyle = accent.primary;
    ctx.fillText("STRIDE AI", cx, h - (isWide ? 48 : isStory ? 108 : 64));
    ctx.textAlign = "left";
    setShadow(false);
    return { didTrim };
  }

  // --- LAYOUT: GALLERY MINIMALIST POSTER ---
  if (options.style === "gallery") {
    const pad = isWide ? 60 : 88;
    // Crisp hairline border frame
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 2;
    ctx.strokeRect(pad / 2, pad / 2, w - pad, h - pad);

    if (pts.length >= 2) {
      drawRoutePath(
        ctx,
        pts,
        {
          x: pad * 1.25,
          y: isWide ? 80 : h * 0.14,
          w: w - pad * 2.5,
          h: isWide ? 350 : h * 0.49,
        },
        accent.primary,
        isWide ? 8 : 11,
        true
      );
    }

    ctx.textAlign = "center";
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `800 ${isWide ? 54 : 78}px ${displayFont}`;
    ctx.fillText(activity.title.toUpperCase().slice(0, 24), w / 2, h - (isWide ? 148 : isStory ? 390 : 250));

    ctx.fillStyle = "#94A3B8";
    ctx.font = `600 ${isWide ? 22 : 30}px ${bodyFont}`;
    const galleryStats = [distText, timeText, paceText];
    if (
      activity.elevationGainM != null &&
      Number.isFinite(activity.elevationGainM) &&
      activity.elevationGainM > 0 &&
      elevText !== "—"
    ) {
      galleryStats.push(`+${elevText}`);
    }
    ctx.fillText(
      galleryStats.join("   ·   "),
      w / 2,
      h - (isWide ? 96 : isStory ? 320 : 190)
    );

    ctx.fillStyle = accent.primary;
    ctx.font = `700 ${isWide ? 20 : 26}px ${bodyFont}`;
    ctx.fillText(
      `${formatDateShort(activity.startedAt).toUpperCase()}  ·  STRIDE AI`,
      w / 2,
      h - (isWide ? 56 : isStory ? 170 : 108)
    );
    ctx.textAlign = "left";
    return { didTrim };
  }

  // --- LAYOUT: TOPO CARD & PHOTO OVERLAY (Strava Premium Hero Design) ---
  const padX = isWide ? 58 : 74;
  const topY = isWide ? 64 : isStory ? 116 : 86;

  setShadow(true);
  // Wordmark + Sport/Date
  ctx.font = `800 ${isWide ? 34 : 44}px ${displayFont}`;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText("STRIDE", padX, topY);
  const strideWidth = ctx.measureText("STRIDE ").width;
  ctx.fillStyle = accent.primary;
  ctx.fillText("AI", padX + strideWidth, topY);

  const weatherBadge =
    activity.weatherData?.temperatureC !== null && activity.weatherData?.temperatureC !== undefined
      ? `${activity.weatherData.temperatureC}°C · ${activity.weatherData.condition}`
      : null;

  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(255,255,255,0.78)";
  ctx.font = `600 ${isWide ? 20 : 26}px ${bodyFont}`;
  ctx.fillText(
    `${sportFullLabel(activity.sportType).toUpperCase()} · ${formatDateShort(activity.startedAt).toUpperCase()}`,
    w - padX,
    topY - 6
  );
  if (weatherBadge) {
    ctx.fillStyle = "rgba(255,255,255,0.58)";
    ctx.font = `500 ${isWide ? 16 : 22}px ${bodyFont}`;
    ctx.fillText(weatherBadge, w - padX, topY + (isWide ? 22 : 28));
  }
  ctx.textAlign = "left";

  // Route Canvas Area
  const routeBox = isWide
    ? { x: 640, y: 120, w: 500, h: 430 }
    : options.style === "photo"
      ? { x: padX, y: isStory ? h * 0.25 : h * 0.21, w: w - padX * 2, h: isStory ? h * 0.34 : h * 0.31 }
      : { x: padX, y: isStory ? 220 : 168, w: w - padX * 2, h: isStory ? 840 : isSquare ? 375 : 530 };

  if (pts.length >= 2) {
    drawRoutePath(ctx, pts, routeBox, routeColor, isWide ? 8 : 12, true);
  } else if (options.style === "topo") {
    ctx.fillStyle = "rgba(255,255,255,0.3)";
    ctx.font = `700 ${isWide ? 24 : 32}px ${displayFont}`;
    ctx.textAlign = "center";
    ctx.fillText("INDOOR / NO GPS ROUTE", routeBox.x + routeBox.w / 2, routeBox.y + routeBox.h / 2);
    ctx.textAlign = "left";
  }

  // Elevation profile sparkline (topo mode only)
  if (options.style === "topo" && !isWide && points.length >= 4) {
    drawElevationSparkline(
      ctx,
      points,
      padX,
      isSquare ? routeBox.y + routeBox.h - 46 : routeBox.y + routeBox.h - 20,
      w - padX * 2,
      isStory ? 96 : isSquare ? 52 : 64,
      accent.primary
    );
  }

  // Activity Title
  const heroY = isWide ? 240 : isStory ? 1310 : isSquare ? 720 : 905;
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.font = `600 ${isWide ? 22 : 30}px ${bodyFont}`;
  ctx.fillText(activity.title.slice(0, isWide ? 26 : 30), padX, heroY - (isWide ? 86 : 112));

  // Giant Hero Distance Number (Strava signature visual weight!)
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `800 ${isWide ? 112 : isStory ? 168 : isSquare ? 116 : 142}px ${displayFont}`;
  ctx.fillText(distText, padX, heroY);

  // Horizontal divider
  const stripY = heroY + (isWide ? 56 : isStory ? 84 : 62);
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, stripY);
  ctx.lineTo(isWide ? 590 : w - padX, stripY);
  ctx.stroke();

  // Telemetry Strip
  setShadow(true);
  const stripItems = [
    { label: "TIME", value: timeText },
    { label: "AVG PACE", value: paceText },
    { label: "ELEV GAIN", value: elevText },
    ...(isWide
      ? []
      : [
          {
            label: activity.avgHeartRate ? "AVG HR" : "EFFORT",
            value: activity.avgHeartRate ? `${activity.avgHeartRate} bpm` : `${effort.score}`,
          },
        ]),
  ];

  const colW = (isWide ? 530 : w - padX * 2) / stripItems.length;
  stripItems.forEach((item, i) => {
    const sx = padX + i * colW;
    ctx.fillStyle = "rgba(255,255,255,0.68)";
    ctx.font = `600 ${isWide ? 18 : 22}px ${bodyFont}`;
    ctx.fillText(item.label, sx, stripY + (isWide ? 44 : 52));
    ctx.fillStyle = i === 1 ? accent.primary : "#FFFFFF";
    ctx.font = `800 ${isWide ? 44 : isStory ? 58 : 48}px ${displayFont}`;
    ctx.fillText(item.value, sx, stripY + (isWide ? 98 : 114));
  });

  // Footer micro-line
  const footerY = h - (isWide ? 42 : isStory ? 96 : 52);
  ctx.fillStyle = "rgba(255,255,255,0.48)";
  ctx.font = `500 ${isWide ? 15 : 21}px ${bodyFont}`;
  const trimNote = didTrim ? `Privacy zone (${options.privacyRadiusMeters}m trimmed)` : "Tracked with STRIDE AI";
  ctx.fillText(`${trimNote}  ·  Effort ${effort.score} (${effort.label})`, padX, footerY);
  setShadow(false);

  return { didTrim };
}

export function ShareCardButton({
  activity,
  points = [],
  journalPhotos = [],
  unit = "km",
  privacyRadiusMeters = 200,
}: {
  activity: ActivitySummary;
  points?: GpsPoint[];
  journalPhotos?: JournalPhotoPin[];
  unit?: UnitSystem;
  privacyRadiusMeters?: number;
}) {
  const [open, setOpen] = React.useState(false);
  const [format, setFormat] = React.useState<PosterFormat>("story");
  const [style, setStyle] = React.useState<PosterStyle>("topo");
  const [accent, setAccent] = React.useState<PosterAccent>("ember");
  const [privacyTrim, setPrivacyTrim] = React.useState(privacyRadiusMeters > 0);
  const [bgPhotoUrl, setBgPhotoUrl] = React.useState<string | null>(
    journalPhotos[0]?.url ?? null
  );
  const [bgImage, setBgImage] = React.useState<HTMLImageElement | null>(null);
  const [copiedText, setCopiedText] = React.useState(false);
  const [copiedImg, setCopiedImg] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [fontsLoaded, setFontsLoaded] = React.useState(false);

  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const photoInputRef = React.useRef<HTMLInputElement | null>(null);
  const copyImgTimerRef = React.useRef<number | null>(null);
  const copyTextTimerRef = React.useRef<number | null>(null);

  const effort = React.useMemo(() => computeRelativeEffort(activity), [activity]);
  const isNative = React.useMemo(() => isNativeSharePlatform(), []);

  React.useEffect(() => {
    return () => {
      if (copyImgTimerRef.current !== null) window.clearTimeout(copyImgTimerRef.current);
      if (copyTextTimerRef.current !== null) window.clearTimeout(copyTextTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Wait for Barlow Condensed / Barlow webfont before final canvas draw (with 1.5s timeout so offline never hangs)
  React.useEffect(() => {
    if (!open || typeof document === "undefined") return;
    let active = true;
    const timeoutId = window.setTimeout(() => {
      if (active) setFontsLoaded(true);
    }, 1500);
    document.fonts?.ready
      .then(() => {
        if (active) setFontsLoaded(true);
      })
      .catch(() => {
        if (active) setFontsLoaded(true);
      });
    return () => {
      active = false;
      window.clearTimeout(timeoutId);
    };
  }, [open]);

  // Load selected background photo with CORS enabled & cancellation guard
  React.useEffect(() => {
    if (!bgPhotoUrl) {
      setBgImage(null);
      return;
    }
    let cancelled = false;
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!cancelled) setBgImage(img);
    };
    img.onerror = () => {
      if (!cancelled) setBgImage(null);
    };
    img.src = bgPhotoUrl;
    return () => {
      cancelled = true;
    };
  }, [bgPhotoUrl]);

  const shareCaption = React.useMemo(() => {
    const lines = [
      `${activity.title} — ${sportFullLabel(activity.sportType)}`,
      `${formatDistance(activity.distanceMeters, unit)} · ${formatDuration(activity.movingTimeSec)} · ${formatPace(activity.avgPaceSecPerKm, unit)}/${unit}`,
      `Elev Gain: ${formatElevation(activity.elevationGainM, unit)} · Effort: ${effort.score} (${effort.label})`,
    ];
    if (activity.avgHeartRate) lines.push(`Avg HR: ${activity.avgHeartRate} bpm`);
    lines.push("Tracked with STRIDE AI");
    return lines.join("\n");
  }, [activity, unit, effort]);

  React.useEffect(() => {
    if (!open || !canvasRef.current) return;
    renderPosterToCanvas(canvasRef.current, activity, points, {
      unit,
      format,
      style,
      accent,
      privacyTrim,
      privacyRadiusMeters,
      bgImage,
    });
  }, [open, activity, points, unit, format, style, accent, privacyTrim, privacyRadiusMeters, bgImage, fontsLoaded]);

  const getPosterBlob = async (): Promise<{ blob: Blob | null; tainted?: boolean; error?: string }> => {
    const canvas = canvasRef.current;
    if (!canvas) return { blob: null, error: "Poster preview is not ready yet." };

    // Ensure the canvas has rendered at least once before exporting
    if (canvas.width === 0 || canvas.height === 0) {
      renderPosterToCanvas(canvas, activity, points, {
        unit,
        format,
        style,
        accent,
        privacyTrim,
        privacyRadiusMeters,
        bgImage,
      });
    }

    if (canvas.width === 0 || canvas.height === 0) {
      return { blob: null, error: "Poster canvas could not be initialized." };
    }

    return new Promise((resolve) => {
      try {
        canvas.toBlob((blob) => {
          if (!blob || blob.size === 0) {
            resolve({ blob: null, error: "Poster rendered empty (0 bytes)." });
            return;
          }
          resolve({ blob });
        }, "image/png");
      } catch (err) {
        const isSecurityError =
          (err instanceof DOMException && err.name === "SecurityError") ||
          /tainted|security/i.test(err instanceof Error ? err.message : String(err));
        resolve({
          blob: null,
          tainted: isSecurityError,
          error: isSecurityError
            ? "Background photo blocked export due to CORS. Try picking a photo from your phone or using Topo Card."
            : err instanceof Error
              ? err.message
              : "Failed to export poster image.",
        });
      }
    });
  };

  const handleTaintedRecovery = (error?: string) => {
    setBgImage(null);
    setBgPhotoUrl(null);
    toast.error(
      error ||
        "Selected photo blocked canvas export (CORS). Switched off background photo — tap Download/Share again or pick a local photo."
    );
  };

  const handlePickBackgroundPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setBgPhotoUrl(reader.result);
        setStyle("photo");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRealShare = async (hint?: string) => {
    setBusy(true);
    try {
      const { blob, tainted, error } = await getPosterBlob();
      if (tainted) {
        handleTaintedRecovery(error);
        return;
      }
      if (!blob) {
        toast.error(error || "Poster failed to render. Please try again.");
        return;
      }

      const filename = `stride-ai-${style}-${activity.id.slice(0, 8)}.png`;
      const result = await sharePosterImage({
        blob,
        filename,
        title: activity.title,
        text: shareCaption,
      });

      if (result.method === "cancelled") {
        return;
      }
      if (!result.ok) {
        toast.error(result.error || "Sharing failed on this device.");
        return;
      }
      if (result.method === "capacitor_native" || result.method === "web_share_file") {
        if (hint) toast.success(hint);
      } else if (result.method === "download") {
        toast.success("Poster PNG downloaded! Attach it in WhatsApp, Instagram, or X.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePlatformShare = async (platform: "whatsapp" | "twitter") => {
    const isMobileDevice =
      typeof navigator !== "undefined" &&
      /android|iphone|ipad|ipod/i.test(navigator.userAgent);

    // On native Capacitor or mobile devices, open real OS Share Sheet with PNG attached!
    if (
      isNative ||
      (isMobileDevice && typeof navigator !== "undefined" && typeof navigator.share === "function")
    ) {
      await navigator.clipboard?.writeText(shareCaption).catch(() => {});
      await handleRealShare(
        platform === "whatsapp"
          ? "Pick WhatsApp from the share sheet — caption copied!"
          : "Pick X from the share sheet — caption copied!"
      );
      return;
    }

    // Desktop: open compose window synchronously within user gesture to avoid popup blockers
    const url =
      platform === "whatsapp"
        ? `https://wa.me/?text=${encodeURIComponent(shareCaption)}`
        : `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareCaption)}`;
    window.open(url, "_blank", "noopener,noreferrer");

    void navigator.clipboard?.writeText(shareCaption).catch(() => {});
    const { blob, tainted, error } = await getPosterBlob();
    if (tainted) {
      handleTaintedRecovery(error);
      return;
    }
    if (blob) {
      await saveMediaFile({
        blob,
        filename: `stride-ai-${style}-${activity.id.slice(0, 8)}.png`,
        mimeType: "image/png",
        title: activity.title,
        text: shareCaption,
      });
    }
  };

  const handleCopyImage = async () => {
    setBusy(true);
    try {
      const { blob, tainted, error } = await getPosterBlob();
      if (tainted) {
        handleTaintedRecovery(error);
        return;
      }
      if (!blob || typeof ClipboardItem === "undefined") {
        toast.error(error || "Image clipboard copy isn't supported here — tap Download PNG.");
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopiedImg(true);
      toast.success("Poster copied! Paste it into WhatsApp, Instagram, or X.");
      if (copyImgTimerRef.current !== null) window.clearTimeout(copyImgTimerRef.current);
      copyImgTimerRef.current = window.setTimeout(() => setCopiedImg(false), 2000);
    } catch {
      toast.error("Could not copy image — tap Share or Download PNG.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCaption = async () => {
    try {
      await navigator.clipboard.writeText(shareCaption);
      setCopiedText(true);
      toast.success("Stats caption copied!");
      if (copyTextTimerRef.current !== null) window.clearTimeout(copyTextTimerRef.current);
      copyTextTimerRef.current = window.setTimeout(() => setCopiedText(false), 2000);
    } catch {
      toast.error("Could not copy text.");
    }
  };

  const handleDownload = async () => {
    setBusy(true);
    try {
      const { blob, tainted, error } = await getPosterBlob();
      if (tainted) {
        handleTaintedRecovery(error);
        return;
      }
      if (!blob) {
        toast.error(error || "Poster failed to render. Please try again.");
        return;
      }
      const filename = `stride-ai-${style}-${activity.id.slice(0, 8)}.png`;
      const result = await saveMediaFile({
        blob,
        filename,
        mimeType: "image/png",
        title: activity.title,
        text: shareCaption,
      });
      if (result.method === "cancelled") {
        return;
      }
      if (!result.ok) {
        toast.error(result.error || "Could not save poster image.");
        return;
      }
      toast.success(
        result.method === "capacitor_native"
          ? "Ready to save or share poster!"
          : "High-res PNG saved!"
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <Share2 className="h-4 w-4" />
        Share Poster
      </Button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 backdrop-blur-sm sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Share Strava-style fitness poster"
        >
          <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border-strong bg-surface shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <div>
                <h2 className="flex items-center gap-2 font-display text-2xl font-bold uppercase text-white">
                  <Sparkles className="h-5 w-5 text-primary" />
                  Poster Studio
                </h2>
                <p className="text-xs text-muted-foreground">
                  Transparent Story stickers, photo overlays &amp; real Android share sheet
                </p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="Close share dialog">
                <X className="h-5 w-5" />
              </Button>
            </div>

            <div className="grid gap-5 overflow-y-auto p-5 md:grid-cols-12">
              {/* Live Preview (checkerboard background when Sticker transparent PNG is active!) */}
              <div
                className="flex items-center justify-center rounded-xl border border-border p-3 md:col-span-6"
                style={
                  style === "sticker"
                    ? {
                        backgroundImage:
                          "linear-gradient(45deg, #1a2234 25%, transparent 25%), linear-gradient(-45deg, #1a2234 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1a2234 75%), linear-gradient(-45deg, transparent 75%, #1a2234 75%)",
                        backgroundSize: "20px 20px",
                        backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0px",
                        backgroundColor: "#0f1623",
                      }
                    : { backgroundColor: "#070b14" }
                }
              >
                <canvas
                  ref={canvasRef}
                  className="max-h-[430px] w-auto rounded-lg shadow-2xl"
                />
              </div>

              {/* Controls */}
              <div className="flex flex-col justify-between space-y-4 md:col-span-6">
                <div className="space-y-4">
                  {/* Style Selector */}
                  <div className="space-y-1.5">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <Layers className="h-3.5 w-3.5" />
                      Poster Style
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: "topo", label: "Topo Card" },
                          { id: "sticker", label: "Sticker (PNG)" },
                          { id: "photo", label: "Photo Overlay" },
                          { id: "gallery", label: "Gallery Minimal" },
                        ] as const
                      ).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setStyle(item.id)}
                          className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                            style === item.id
                              ? "border-primary bg-primary text-white"
                              : "border-border bg-card text-muted-foreground hover:text-white"
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Photo picker when Photo Overlay is chosen */}
                  {style === "photo" && (
                    <div className="space-y-2 rounded-xl border border-border bg-card/60 p-3">
                      <input
                        ref={photoInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handlePickBackgroundPhoto}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="w-full"
                        onClick={() => photoInputRef.current?.click()}
                      >
                        <Camera className="h-4 w-4" />
                        {bgPhotoUrl ? "Change Background Photo" : "Choose Photo from Phone"}
                      </Button>
                      {journalPhotos.length > 0 && (
                        <div className="flex gap-2 overflow-x-auto pt-1">
                          {journalPhotos.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => setBgPhotoUrl(p.url)}
                              className={`h-12 w-12 shrink-0 overflow-hidden rounded-lg border-2 ${
                                bgPhotoUrl === p.url ? "border-primary" : "border-transparent"
                              }`}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={p.url}
                                alt=""
                                crossOrigin="anonymous"
                                className="h-full w-full object-cover"
                              />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Format Picker */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Aspect Ratio
                    </p>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(Object.keys(FORMAT_SPECS) as PosterFormat[]).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setFormat(f)}
                          className={`rounded-xl border py-1.5 text-[11px] font-semibold ${
                            format === f
                              ? "border-primary bg-primary/15 text-white"
                              : "border-border bg-card text-muted-foreground hover:text-white"
                          }`}
                        >
                          {FORMAT_SPECS[f].label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Accent Picker */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Color Accent
                    </p>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(Object.keys(ACCENT_SPECS) as PosterAccent[]).map((a) => (
                        <button
                          key={a}
                          type="button"
                          onClick={() => setAccent(a)}
                          className={`flex items-center justify-center gap-1.5 rounded-xl border py-1.5 text-[11px] font-semibold ${
                            accent === a
                              ? "border-white/50 bg-card text-white"
                              : "border-border bg-card/50 text-muted-foreground"
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: ACCENT_SPECS[a].primary }}
                          />
                          {ACCENT_SPECS[a].label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Privacy Trim Toggle */}
                  <button
                    type="button"
                    onClick={() => setPrivacyTrim((v) => !v)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs ${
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

                {/* Real Share Buttons */}
                <div className="space-y-2 pt-2">
                  <Button
                    className="w-full"
                    size="lg"
                    onClick={() => void handleRealShare("Shared poster image!")}
                    disabled={busy}
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
                    {isNative ? "Share Image (Android Share Sheet)" : "Share Poster (Stories / Apps)"}
                  </Button>

                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handlePlatformShare("whatsapp")}
                    >
                      <MessageCircle className="h-4 w-4 text-emerald-400" />
                      WhatsApp
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handlePlatformShare("twitter")}
                    >
                      <X className="h-3.5 w-3.5" />
                      Post on X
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

                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full"
                    disabled={busy}
                    onClick={() => void handleDownload()}
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    {isNative ? "Save / Export High-Res PNG" : "Download High-Res PNG"}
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
