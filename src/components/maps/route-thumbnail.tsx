"use client";

import * as React from "react";
import { decodePolyline } from "@/features/gps/engine";
import { cn } from "@/lib/utils";

export function RouteThumbnail({
  polyline,
  color = "#EA580C",
  className,
}: {
  polyline: string | null | undefined;
  color?: string;
  className?: string;
}) {
  const path = React.useMemo(() => {
    if (!polyline) return null;
    const pts = decodePolyline(polyline).filter(
      ([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng)
    );
    if (pts.length < 2) return null;

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const [lat, lng] of pts) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }

    // Preserve true geographic aspect ratio via cos(midLat) longitude scaling
    const midLat = (minLat + maxLat) * 0.5;
    const cosLat = Math.max(0.01, Math.cos((midLat * Math.PI) / 180));
    const projWidth = Math.max((maxLng - minLng) * cosLat, 0.0005 * cosLat);
    const projHeight = Math.max(maxLat - minLat, 0.0005);

    const pad = 10;
    const boxW = 120 - pad * 2;
    const boxH = 72 - pad * 2;
    const scale = Math.min(boxW / projWidth, boxH / projHeight);
    const offsetX = pad + (boxW - projWidth * scale) * 0.5;
    const offsetY = pad + (boxH - projHeight * scale) * 0.5;

    const coords = pts.map(([lat, lng]) => {
      const x = offsetX + (lng - minLng) * cosLat * scale;
      const y = offsetY + (maxLat - lat) * scale;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const first = coords[0].split(",");
    const last = coords[coords.length - 1].split(",");

    return {
      d: `M ${coords.join(" L ")}`,
      startX: Number(first[0]),
      startY: Number(first[1]),
      endX: Number(last[0]),
      endY: Number(last[1]),
    };
  }, [polyline]);

  if (!path) {
    return (
      <div
        className={cn(
          "flex h-16 w-28 items-center justify-center rounded-xl border border-border bg-surface text-[10px] uppercase tracking-wider text-muted-foreground",
          className
        )}
      >
        No route
      </div>
    );
  }

  return (
    <svg
      viewBox="0 0 120 72"
      className={cn("h-16 w-28 rounded-xl border border-border bg-surface/90", className)}
      aria-label="Route polyline preview"
    >
      <path
        d={path.d}
        fill="none"
        stroke={color}
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.2"
      />
      <path
        d={path.d}
        fill="none"
        stroke={color}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={path.startX} cy={path.startY} r="2.8" fill="#10B981" />
      <circle cx={path.endX} cy={path.endY} r="2.8" fill="#FFFFFF" />
    </svg>
  );
}
