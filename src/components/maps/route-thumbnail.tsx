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
    const pts = decodePolyline(polyline);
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

    const latSpan = Math.max(maxLat - minLat, 0.0005);
    const lngSpan = Math.max(maxLng - minLng, 0.0005);
    const pad = 10;
    const w = 120 - pad * 2;
    const h = 72 - pad * 2;

    const coords = pts.map(([lat, lng]) => {
      const x = pad + ((lng - minLng) / lngSpan) * w;
      const y = pad + (1 - (lat - minLat) / latSpan) * h;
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
