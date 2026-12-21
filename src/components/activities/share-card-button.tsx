"use client";

import * as React from "react";
import { Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { decodePolyline, trimRouteForPrivacy } from "@/features/gps/engine";
import type { ActivitySummary, UnitSystem } from "@/types/domain";
import {
  formatDateShort,
  formatDistance,
  formatDuration,
  formatElevation,
  formatPace,
  sportColor,
  sportFullLabel,
} from "@/utils/format";

/**
 * Generates a Strava-quality 1080×1350 PNG share card directly on HTML5 Canvas.
 * Uses cosine-latitude scaling so routes are geographically undistorted & centered,
 * and never falsely claims privacy trimming when a short route cannot be trimmed.
 */
export function ShareCardButton({
  activity,
  unit = "km",
  privacyRadiusMeters = 200,
}: {
  activity: ActivitySummary;
  unit?: UnitSystem;
  privacyRadiusMeters?: number;
}) {
  const [generating, setGenerating] = React.useState(false);

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 1350;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      // Dark OLED athletic gradient background
      const grad = ctx.createLinearGradient(0, 0, 0, 1350);
      grad.addColorStop(0, "#0B1120");
      grad.addColorStop(0.55, "#111A2E");
      grad.addColorStop(1, "#0B1120");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1080, 1350);

      // Subtle orange glow
      const glow = ctx.createRadialGradient(840, 260, 40, 840, 260, 520);
      glow.addColorStop(0, "rgba(234,88,12,0.22)");
      glow.addColorStop(1, "rgba(234,88,12,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, 1080, 1350);

      // Brand Header
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 46px sans-serif";
      ctx.fillText("STRIDE", 84, 118);
      ctx.fillStyle = "#EA580C";
      ctx.fillText("AI", 268, 118);

      ctx.fillStyle = "#94A3B8";
      ctx.font = "500 26px sans-serif";
      ctx.fillText(
        `${sportFullLabel(activity.sportType).toUpperCase()}  ·  ${formatDateShort(activity.startedAt).toUpperCase()}`,
        84,
        172
      );

      // Title
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 56px sans-serif";
      ctx.fillText(activity.title.slice(0, 28), 84, 248);

      // Route Box
      const boxX = 84;
      const boxY = 310;
      const boxW = 912;
      const boxH = 590;

      ctx.fillStyle = "rgba(15, 23, 42, 0.55)";
      ctx.strokeStyle = "rgba(255,255,255,0.09)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, 32);
      ctx.fill();
      ctx.stroke();

      let didTrim = false;
      if (activity.summaryPolyline) {
        const raw = decodePolyline(activity.summaryPolyline);
        const safe = privacyRadiusMeters > 0 ? trimRouteForPrivacy(raw, privacyRadiusMeters) : { coords: raw, trimmed: false };
        // On short walks where trimming removes nearly the whole route, render the real route honestly without claiming trimmed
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
          const pad = 80;
          const scale = Math.min((boxW - pad * 2) / spanX, (boxH - pad * 2) / spanY);
          const drawnW = spanX * scale;
          const drawnH = spanY * scale;
          const offsetX = boxX + (boxW - drawnW) / 2;
          const offsetY = boxY + (boxH - drawnH) / 2;

          const mapPt = ([lat, lng]: [number, number]) => ({
            x: offsetX + (lng - minLng) * cosLat * scale,
            y: offsetY + (maxLat - lat) * scale,
          });

          const strokeColor = sportColor(activity.sportType);

          // Glow line
          ctx.strokeStyle = strokeColor;
          ctx.globalAlpha = 0.25;
          ctx.lineWidth = 26;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.beginPath();
          pts.forEach((p, idx) => {
            const c = mapPt(p);
            if (idx === 0) ctx.moveTo(c.x, c.y);
            else ctx.lineTo(c.x, c.y);
          });
          ctx.stroke();

          // Crisp main line
          ctx.globalAlpha = 1;
          ctx.lineWidth = 9;
          ctx.beginPath();
          pts.forEach((p, idx) => {
            const c = mapPt(p);
            if (idx === 0) ctx.moveTo(c.x, c.y);
            else ctx.lineTo(c.x, c.y);
          });
          ctx.stroke();

          // Start pin (emerald) & End pin (orange/white)
          const startC = mapPt(pts[0]);
          const endC = mapPt(pts[pts.length - 1]);
          ctx.beginPath();
          ctx.fillStyle = "#10B981";
          ctx.strokeStyle = "#0B1120";
          ctx.lineWidth = 5;
          ctx.arc(startC.x, startC.y, 13, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.beginPath();
          ctx.fillStyle = "#EA580C";
          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 5;
          ctx.arc(endC.x, endC.y, 13, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      // Metrics Strip (2x2 clean grid like Strava)
      const metrics = [
        { label: "DISTANCE", value: formatDistance(activity.distanceMeters, unit), color: "#FFFFFF" },
        { label: "MOVING TIME", value: formatDuration(activity.movingTimeSec), color: "#FFFFFF" },
        { label: "AVG PACE", value: `${formatPace(activity.avgPaceSecPerKm, unit)}/${unit}`, color: "#10B981" },
        { label: "ELEV GAIN", value: formatElevation(activity.elevationGainM, unit), color: "#FFFFFF" },
      ];

      metrics.forEach((m, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const x = 84 + col * 480;
        const y = 1004 + row * 124;
        ctx.fillStyle = "#94A3B8";
        ctx.font = "600 22px sans-serif";
        ctx.fillText(m.label, x, y);
        ctx.fillStyle = m.color;
        ctx.font = "bold 56px sans-serif";
        ctx.fillText(m.value, x, y + 62);
      });

      // Honest Footer
      ctx.fillStyle = "#64748B";
      ctx.font = "500 23px sans-serif";
      const weatherNote = activity.weatherData?.temperatureC !== null && activity.weatherData?.temperatureC !== undefined
        ? `${activity.weatherData.condition}, ${activity.weatherData.temperatureC}°C · `
        : "";
      const trimNote = didTrim
        ? `Privacy-trimmed (${privacyRadiusMeters}m)`
        : "Full short route (untrimmed)";
      ctx.fillText(`${weatherNote}${trimNote} · STRIDE AI`, 84, 1286);

      const url = canvas.toDataURL("image/png");
      const link = document.createElement("a");
      link.download = `stride-ai-${activity.id.slice(0, 8)}.png`;
      link.href = url;
      link.click();
      toast.success(
        didTrim
          ? "Share card PNG downloaded (privacy-zone trimmed)."
          : "Share card PNG downloaded."
      );
    } finally {
      setGenerating(false);
    }
  };

  return (
    <Button variant="secondary" size="sm" onClick={handleGenerate} disabled={generating}>
      <Share2 className="h-4 w-4" />
      {generating ? "Rendering..." : "Share Card"}
    </Button>
  );
}
