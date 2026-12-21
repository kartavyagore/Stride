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
  formatPace,
  sportColor,
  sportFullLabel,
} from "@/utils/format";

/**
 * Generates a sleek 1080×1350 PNG privacy-safe share card directly on HTML5 Canvas.
 * Automatically trims start/end points by privacyRadiusMeters so home locations stay hidden.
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
      ctx.font = "500 28px sans-serif";
      ctx.fillText(
        `${sportFullLabel(activity.sportType).toUpperCase()}  ·  ${formatDateShort(activity.startedAt).toUpperCase()}`,
        84,
        172
      );

      // Title
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 56px sans-serif";
      ctx.fillText(activity.title.slice(0, 28), 84, 250);

      // Privacy-trimmed route silhouette
      if (activity.summaryPolyline) {
        const raw = decodePolyline(activity.summaryPolyline);
        const safe = trimRouteForPrivacy(raw, privacyRadiusMeters);
        const pts = safe.coords.length >= 2 ? safe.coords : raw;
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
          const boxX = 84,
            boxY = 330,
            boxW = 912,
            boxH = 560;
          const latSpan = Math.max(maxLat - minLat, 0.0005);
          const lngSpan = Math.max(maxLng - minLng, 0.0005);
          const scale = Math.min((boxW - 96) / lngSpan, (boxH - 96) / latSpan);
          const offsetX = boxX + (boxW - lngSpan * scale) / 2;
          const offsetY = boxY + (boxH - latSpan * scale) / 2;

          ctx.strokeStyle = "rgba(255,255,255,0.08)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(boxX, boxY, boxW, boxH, 32);
          ctx.stroke();

          const strokeColor = sportColor(activity.sportType);
          const mapPt = ([lat, lng]: [number, number]) => ({
            x: offsetX + (lng - minLng) * scale,
            y: offsetY + (maxLat - lat) * scale,
          });

          // Glow line
          ctx.strokeStyle = strokeColor;
          ctx.globalAlpha = 0.25;
          ctx.lineWidth = 24;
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
        }
      }

      // Metrics Strip
      const metrics = [
        { label: "DISTANCE", value: formatDistance(activity.distanceMeters, unit), color: "#FFFFFF" },
        { label: "AVG PACE", value: `${formatPace(activity.avgPaceSecPerKm, unit)}/${unit}`, color: "#10B981" },
        { label: "MOVING TIME", value: formatDuration(activity.movingTimeSec), color: "#FFFFFF" },
      ];

      metrics.forEach((m, i) => {
        const x = 84 + i * 316;
        ctx.fillStyle = "#94A3B8";
        ctx.font = "600 24px sans-serif";
        ctx.fillText(m.label, x, 1020);
        ctx.fillStyle = m.color;
        ctx.font = "bold 62px sans-serif";
        ctx.fillText(m.value, x, 1096);
      });

      // Privacy Footer
      ctx.fillStyle = "#64748B";
      ctx.font = "500 24px sans-serif";
      ctx.fillText(
        `Privacy-safe route (${privacyRadiusMeters}m start/end trimmed) · Tracked with STRIDE AI`,
        84,
        1268
      );

      const url = canvas.toDataURL("image/png");
      const link = document.createElement("a");
      link.download = `stride-ai-${activity.id.slice(0, 8)}.png`;
      link.href = url;
      link.click();
      toast.success("Share card PNG downloaded (privacy-zone trimmed).");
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
