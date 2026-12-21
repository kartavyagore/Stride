"use client";

import * as React from "react";
import Link from "next/link";
import { Calendar as CalendarIcon, List, Search, ArrowRight, Upload, Navigation } from "lucide-react";
import { format, startOfMonth, endOfMonth, eachDayOfInterval, getDay } from "date-fns";
import { RouteThumbnail } from "@/components/maps/route-thumbnail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { ActivitySummary, SportType, UnitSystem } from "@/types/domain";
import {
  formatDateShort,
  formatDistance,
  formatDuration,
  formatElevation,
  formatPace,
  sportColor,
  sportLabel,
} from "@/utils/format";

export function ActivityList({
  activities,
  unit = "km",
}: {
  activities: ActivitySummary[];
  unit?: UnitSystem;
}) {
  const [view, setView] = React.useState<"list" | "calendar">("list");
  const [sportFilter, setSportFilter] = React.useState<"all" | SportType>("all");
  const [search, setSearch] = React.useState("");

  const filtered = React.useMemo(() => {
    return activities.filter((a) => {
      if (sportFilter !== "all" && a.sportType !== sportFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          a.title.toLowerCase().includes(q) ||
          (a.description ?? "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [activities, sportFilter, search]);

  const calendarDays = React.useMemo(() => {
    const now = new Date();
    const start = startOfMonth(now);
    const end = endOfMonth(now);
    const days = eachDayOfInterval({ start, end });
    const byDay = new Map<string, ActivitySummary[]>();
    for (const a of filtered) {
      const key = format(new Date(a.startedAt), "yyyy-MM-dd");
      const arr = byDay.get(key) ?? [];
      arr.push(a);
      byDay.set(key, arr);
    }
    return { monthLabel: format(now, "MMMM yyyy"), startOffset: getDay(start), days, byDay };
  }, [filtered]);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search activities..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(["all", "running", "walking", "hiking", "cycling"] as const).map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => setSportFilter(sp)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${
                sportFilter === sp
                  ? "bg-primary text-white"
                  : "bg-card text-muted-foreground hover:text-foreground border border-border"
              }`}
            >
              {sp === "all" ? "All" : sportLabel(sp)}
            </button>
          ))}

          <div className="ml-auto flex rounded-lg border border-border bg-card p-0.5">
            <button
              type="button"
              onClick={() => setView("list")}
              aria-label="List view"
              className={`rounded-md p-1.5 ${view === "list" ? "bg-muted text-white" : "text-muted-foreground"}`}
            >
              <List className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setView("calendar")}
              aria-label="Calendar view"
              className={`rounded-md p-1.5 ${view === "calendar" ? "bg-muted text-white" : "text-muted-foreground"}`}
            >
              <CalendarIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center">
            <p className="text-sm font-semibold text-white">No matching activities</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Adjust your filters, record a new GPS activity, or import a GPX/TCX file.
            </p>
            <div className="mt-4 flex justify-center gap-2">
              <Button asChild size="sm">
                <Link href="/track">
                  <Navigation className="h-4 w-4" />
                  Track Now
                </Link>
              </Button>
              <Button asChild size="sm" variant="secondary">
                <Link href="/integrations">
                  <Upload className="h-4 w-4" />
                  Import GPX
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : view === "list" ? (
        <div className="space-y-3">
          {filtered.map((act) => (
            <Link key={act.id} href={`/activities/${act.id}`} className="block">
              <Card className="border-border transition-colors hover:border-primary/40 hover:bg-card-elevated">
                <CardContent className="flex items-center gap-4 p-4">
                  <RouteThumbnail
                    polyline={act.summaryPolyline}
                    color={sportColor(act.sportType)}
                    className="hidden h-16 w-28 shrink-0 sm:block"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="default" className="text-[10px] uppercase">
                        {sportLabel(act.sportType)}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {formatDateShort(act.startedAt)}
                      </span>
                      {act.source !== "web_gps" && (
                        <Badge variant="secondary" className="text-[10px]">
                          {act.source.replace("_", " ")}
                        </Badge>
                      )}
                    </div>
                    <h2 className="truncate text-base font-semibold text-white">
                      {act.title}
                    </h2>
                    <div className="grid grid-cols-2 gap-2 text-xs tabular-nums sm:flex sm:gap-6">
                      <div>
                        <span className="text-muted-foreground">Distance </span>
                        <span className="font-semibold text-white">
                          {formatDistance(act.distanceMeters, unit)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Time </span>
                        <span className="font-semibold text-white">
                          {formatDuration(act.movingTimeSec)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Pace </span>
                        <span className="font-semibold text-accent">
                          {formatPace(act.avgPaceSecPerKm, unit)}/{unit}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Elev </span>
                        <span className="font-semibold text-white">
                          {formatElevation(act.elevationGainM, unit)}
                        </span>
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="p-4 sm:p-6">
            <h2 className="mb-4 font-display text-2xl font-bold uppercase text-white">
              {calendarDays.monthLabel}
            </h2>
            <div className="grid grid-cols-7 gap-1.5 text-center text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                <div key={d} className="pb-1">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {Array.from({ length: calendarDays.startOffset }).map((_, idx) => (
                <div key={`empty-${idx}`} className="h-14 rounded-lg bg-surface/40" />
              ))}
              {calendarDays.days.map((day) => {
                const key = format(day, "yyyy-MM-dd");
                const items = calendarDays.byDay.get(key) ?? [];
                const totalMeters = items.reduce((s, a) => s + a.distanceMeters, 0);
                return (
                  <div
                    key={key}
                    className={`flex h-16 flex-col justify-between rounded-lg border p-1.5 text-left ${
                      items.length > 0
                        ? "border-primary/40 bg-primary/10"
                        : "border-border bg-surface/60"
                    }`}
                  >
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {format(day, "d")}
                    </span>
                    {items.length > 0 && (
                      <Link
                        href={`/activities/${items[0].id}`}
                        className="truncate text-[10px] font-bold text-primary tabular-nums"
                      >
                        {formatDistance(totalMeters, unit, 1)}
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
