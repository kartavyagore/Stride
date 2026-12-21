"use client";

import * as React from "react";
import Link from "next/link";
import { Ghost, TrendingUp, Trophy, ArrowRight } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { RouteThumbnail } from "@/components/maps/route-thumbnail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { MatchedSegment } from "@/features/routes/segments";
import type { UnitSystem } from "@/types/domain";
import {
  formatDateShort,
  formatDistance,
  formatDuration,
  formatPace,
  sportColor,
  sportLabel,
} from "@/utils/format";

export function SegmentsClient({
  segments,
  unit = "km",
}: {
  segments: MatchedSegment[];
  unit?: UnitSystem;
}) {
  if (segments.length === 0) {
    return (
      <Card>
        <CardContent className="p-10 text-center">
          <Trophy className="mx-auto h-8 w-8 text-warning" />
          <p className="mt-3 text-sm font-semibold text-white">
            No repeated routes matched yet
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
            Walk or run the same route twice (at least 250 m) and STRIDE AI automatically
            groups them into a Personal Segment — unlocking course PR tracking, pace
            progression charts, and **Live Ghost Pacer** racing!
          </p>
          <Button asChild size="sm" className="mt-4">
            <Link href="/track">Start a Route</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {segments.map((seg) => {
        const chartData = seg.efforts.map((e) => ({
          label: formatDateShort(e.startedAt).slice(0, 6),
          paceMin: e.avgPaceSecPerKm
            ? Number(((e.avgPaceSecPerKm * (unit === "mi" ? 1.609344 : 1)) / 60).toFixed(2))
            : null,
          isPr: e.isPr,
        }));

        return (
          <Card key={seg.id} className="border-border-strong">
            <CardHeader className="flex flex-col gap-4 pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <RouteThumbnail
                  polyline={seg.summaryPolyline}
                  color={sportColor(seg.sportType)}
                  className="h-16 w-28 shrink-0"
                />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="default" className="text-[10px] uppercase">
                      {sportLabel(seg.sportType)}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px]">
                      {seg.effortCount} efforts
                    </Badge>
                    {seg.improvementPct !== null && seg.improvementPct !== 0 && (
                      <Badge variant={seg.improvementPct > 0 ? "accent" : "warning"} className="text-[10px]">
                        <TrendingUp className="h-3 w-3" />
                        {seg.improvementPct > 0 ? `${seg.improvementPct}% faster` : `${Math.abs(seg.improvementPct)}% slower`}
                      </Badge>
                    )}
                  </div>
                  <CardTitle className="mt-1 font-display text-2xl uppercase text-white">
                    {seg.name}
                  </CardTitle>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    Avg Course: {formatDistance(seg.distanceMeters, unit)} · Course PR:{" "}
                    <strong className="text-accent">
                      {formatPace(seg.bestPaceSecPerKm, unit)}/{unit}
                    </strong>{" "}
                    ({formatDuration(seg.bestMovingTimeSec)})
                  </p>
                </div>
              </div>

              <Button asChild size="sm">
                <Link href={`/track?ghostActivityId=${seg.bestActivityId}`}>
                  <Ghost className="h-4 w-4" />
                  Race Your PR Ghost
                </Link>
              </Button>
            </CardHeader>

            <CardContent className="grid gap-5 lg:grid-cols-12">
              <div className="h-48 lg:col-span-6">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="label" stroke="#94A3B8" fontSize={11} />
                    <YAxis stroke="#94A3B8" fontSize={11} reversed />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#141D2F",
                        border: "1px solid rgba(255,255,255,0.12)",
                        borderRadius: "10px",
                        fontSize: "12px",
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="paceMin"
                      name={`Pace (min/${unit})`}
                      stroke="#10B981"
                      strokeWidth={2.5}
                      dot={{ fill: "#10B981", r: 4 }}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div className="space-y-1.5 lg:col-span-6">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Matched Effort History
                </p>
                <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                  {[...seg.efforts].reverse().map((e) => (
                    <Link
                      key={e.activityId}
                      href={`/activities/${e.activityId}`}
                      className="flex items-center justify-between rounded-xl border border-border bg-surface px-3 py-2 text-xs hover:border-primary/40"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {e.isPr && <Trophy className="h-3.5 w-3.5 shrink-0 text-warning" />}
                        <span className="truncate font-medium text-white">
                          {formatDateShort(e.startedAt)}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 tabular-nums">
                        <span className="text-muted-foreground">{formatDuration(e.movingTimeSec)}</span>
                        <span className={e.isPr ? "font-bold text-accent" : "text-foreground"}>
                          {formatPace(e.avgPaceSecPerKm, unit)}/{unit}
                        </span>
                        <ArrowRight className="h-3 w-3 text-muted-foreground" />
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
