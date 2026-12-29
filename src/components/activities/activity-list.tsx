"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Calendar as CalendarIcon,
  List,
  Loader2,
  Navigation,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { eachDayOfInterval, endOfMonth, format, getDay, startOfMonth } from "date-fns";
import { toast } from "sonner";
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
  const router = useRouter();
  const [items, setItems] = React.useState(activities);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [view, setView] = React.useState<"list" | "calendar">("list");
  const [sportFilter, setSportFilter] = React.useState<"all" | SportType>("all");
  const [search, setSearch] = React.useState("");
  const [mountedNow, setMountedNow] = React.useState<Date | null>(null);
  const [selectedDayKey, setSelectedDayKey] = React.useState<string | null>(null);

  React.useEffect(() => {
    setItems(activities);
  }, [activities]);

  React.useEffect(() => {
    setMountedNow(new Date());
  }, []);

  const handleDelete = async (e: React.MouseEvent, act: ActivitySummary) => {
    e.preventDefault();
    e.stopPropagation();
    if (!window.confirm(`Delete "${act.title}" permanently? This cannot be undone.`)) {
      return;
    }

    setDeletingId(act.id);
    try {
      const res = await fetch(`/api/activities/${act.id}`, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(body.error || "Could not delete activity.");
        return;
      }
      setItems((prev) => prev.filter((item) => item.id !== act.id));
      toast.success("Activity deleted.");
      router.refresh();
    } catch {
      toast.error("Network error while deleting activity.");
    } finally {
      setDeletingId(null);
    }
  };

  const filtered = React.useMemo(() => {
    return items.filter((a) => {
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
  }, [items, sportFilter, search]);

  const calendarDays = React.useMemo(() => {
    if (!mountedNow) return null;
    const start = startOfMonth(mountedNow);
    const end = endOfMonth(mountedNow);
    const days = eachDayOfInterval({ start, end });
    const byDay = new Map<string, ActivitySummary[]>();
    for (const a of filtered) {
      const parsed = new Date(a.startedAt);
      if (Number.isNaN(parsed.getTime())) continue;
      const key = format(parsed, "yyyy-MM-dd");
      const arr = byDay.get(key) ?? [];
      arr.push(a);
      byDay.set(key, arr);
    }
    return {
      monthLabel: format(mountedNow, "MMMM yyyy"),
      startOffset: getDay(start),
      days,
      byDay,
    };
  }, [filtered, mountedNow]);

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

        <div className="flex items-center gap-2">
          <div className="no-scrollbar flex flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
            {(["all", "running", "walking", "hiking", "cycling"] as const).map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => setSportFilter(sp)}
                className={`native-press min-h-[38px] shrink-0 rounded-xl px-3.5 text-xs font-semibold capitalize sm:min-h-[34px] ${
                  sportFilter === sp
                    ? "bg-primary text-white shadow-md shadow-primary/25"
                    : "border border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {sp === "all" ? "All" : sportLabel(sp)}
              </button>
            ))}
          </div>

          <div className="flex shrink-0 rounded-xl border border-border bg-card p-0.5">
            <button
              type="button"
              onClick={() => setView("list")}
              aria-label="List view"
              className={`flex h-9 w-9 items-center justify-center rounded-lg sm:h-8 sm:w-8 ${view === "list" ? "bg-muted text-white" : "text-muted-foreground"}`}
            >
              <List className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setView("calendar")}
              aria-label="Calendar view"
              className={`flex h-9 w-9 items-center justify-center rounded-lg sm:h-8 sm:w-8 ${view === "calendar" ? "bg-muted text-white" : "text-muted-foreground"}`}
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
              Adjust your filters, record a new GPS activity, or import a GPX/TCX/FIT file.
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
                  Import Route
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : view === "list" ? (
        <div className="space-y-2.5 sm:space-y-3">
          {filtered.map((act) => {
            const color = sportColor(act.sportType);
            return (
            <Card
              key={act.id}
              className="native-press relative overflow-hidden border-border hover:border-primary/45 hover:bg-card-elevated"
            >
              <span
                className="absolute inset-y-0 left-0 w-1"
                style={{ backgroundColor: color }}
                aria-hidden="true"
              />
              <CardContent className="flex items-center gap-2.5 p-3 pl-4 sm:gap-3 sm:p-4 sm:pl-5">
                <Link
                  href={`/activities/${act.id}`}
                  className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4"
                >
                  <RouteThumbnail
                    polyline={act.summaryPolyline}
                    color={color}
                    className="h-14 w-[70px] shrink-0 rounded-lg sm:h-16 sm:w-28"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="default" className="text-[10px] uppercase">
                        {sportLabel(act.sportType)}
                      </Badge>
                      {act.status !== "completed" && (
                        <Badge variant="warning" className="text-[10px] uppercase">
                          {act.status}
                        </Badge>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {formatDateShort(act.startedAt)}
                      </span>
                      {act.gpsQualityScore !== null && (
                        <Badge variant="secondary" className="text-[10px]">
                          GPS {act.gpsQualityScore}/100
                        </Badge>
                      )}
                    </div>
                    <h2 className="truncate text-base font-semibold text-white">
                      {act.title}
                    </h2>
                    <div className="grid grid-cols-2 gap-2 text-xs tabular-nums sm:flex sm:flex-wrap sm:gap-5">
                      <div>
                        <span className="text-muted-foreground">Dist </span>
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
                      {act.avgHeartRate != null && act.avgHeartRate > 0 && (
                        <div>
                          <span className="text-muted-foreground">HR </span>
                          <span className="font-semibold text-primary">
                            {act.avgHeartRate} bpm
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                  <ArrowRight className="hidden h-4 w-4 shrink-0 text-muted-foreground sm:block" />
                </Link>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={deletingId === act.id}
                  onClick={(e) => handleDelete(e, act)}
                  aria-label={`Delete ${act.title}`}
                  className="shrink-0 text-muted-foreground hover:bg-destructive/15 hover:text-red-400"
                >
                  {deletingId === act.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                </Button>
              </CardContent>
            </Card>
            );
          })}
        </div>
      ) : (
        <Card>
          <CardContent className="p-4 sm:p-6">
            {!calendarDays ? (
              <div className="py-10 text-center text-xs text-muted-foreground">
                Loading calendar...
              </div>
            ) : (
              <>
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
                    <div key={`empty-${idx}`} className="h-16 rounded-lg bg-surface/40" />
                  ))}
                  {calendarDays.days.map((day) => {
                    const key = format(day, "yyyy-MM-dd");
                    const itemsForDay = calendarDays.byDay.get(key) ?? [];
                    const totalMeters = itemsForDay.reduce((s, a) => s + a.distanceMeters, 0);
                    const isSelected = selectedDayKey === key;
                    return (
                      <div
                        key={key}
                        className={`flex h-16 flex-col justify-between rounded-lg border p-1.5 text-left ${
                          itemsForDay.length > 0
                            ? isSelected
                              ? "border-primary bg-primary/20"
                              : "border-primary/40 bg-primary/10"
                            : "border-border bg-surface/60"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium text-muted-foreground">
                            {format(day, "d")}
                          </span>
                          {itemsForDay.length > 1 && (
                            <span className="text-[9px] font-bold text-primary">
                              {itemsForDay.length}×
                            </span>
                          )}
                        </div>
                        {itemsForDay.length === 1 ? (
                          <Link
                            href={`/activities/${itemsForDay[0].id}`}
                            className="truncate text-[10px] font-bold text-primary tabular-nums"
                          >
                            {formatDistance(totalMeters, unit, 1)}
                          </Link>
                        ) : itemsForDay.length > 1 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedDayKey((prev) => (prev === key ? null : key))
                            }
                            className="truncate text-left text-[10px] font-bold text-primary tabular-nums hover:underline"
                          >
                            {formatDistance(totalMeters, unit, 1)}
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {selectedDayKey && (calendarDays.byDay.get(selectedDayKey)?.length ?? 0) > 1 && (
                  <div className="mt-4 space-y-2 rounded-xl border border-border-strong bg-surface p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">
                        Workouts on {formatDateShort(`${selectedDayKey}T12:00:00`)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedDayKey(null)}
                        className="text-muted-foreground hover:text-white"
                      >
                        Close
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {(calendarDays.byDay.get(selectedDayKey) ?? []).map((act) => (
                        <Link
                          key={act.id}
                          href={`/activities/${act.id}`}
                          className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2 text-xs hover:border-primary/40"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <Badge variant="default" className="text-[10px] uppercase">
                              {sportLabel(act.sportType)}
                            </Badge>
                            <span className="truncate font-medium text-white">{act.title}</span>
                          </div>
                          <span className="ml-2 shrink-0 font-semibold text-primary tabular-nums">
                            {formatDistance(act.distanceMeters, unit)}
                          </span>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
