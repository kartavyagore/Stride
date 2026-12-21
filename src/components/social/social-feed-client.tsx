"use client";

import * as React from "react";
import Link from "next/link";
import { Heart, MessageSquare, Shield, Users } from "lucide-react";
import { toast } from "sonner";
import { RouteThumbnail } from "@/components/maps/route-thumbnail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ActivitySummary, UnitSystem } from "@/types/domain";
import {
  formatDateTime,
  formatDistance,
  formatDuration,
  formatPace,
  sportColor,
  sportLabel,
} from "@/utils/format";

export function SocialFeedClient({
  initialActivities,
  unit = "km",
}: {
  initialActivities: ActivitySummary[];
  unit?: UnitSystem;
}) {
  const [items, setItems] = React.useState(initialActivities);

  const toggleLike = async (activityId: string) => {
    const res = await fetch(`/api/social/activities/${activityId}/like`, {
      method: "POST",
    });
    if (!res.ok) {
      toast.error("Could not toggle kudos.");
      return;
    }
    const { liked } = await res.json();
    setItems((prev) =>
      prev.map((a) =>
        a.id === activityId
          ? {
              ...a,
              likedByMe: liked,
              likeCount: Math.max(0, (a.likeCount ?? 0) + (liked ? 1 : -1)),
            }
          : a
      )
    );
  };

  if (items.length === 0) {
    return (
      <Card>
        <CardContent className="p-10 text-center">
          <Users className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-sm font-semibold text-white">Your feed is quiet</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Publish public or followers-only activities to share routes (privacy-zone
            trimmed automatically).
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {items.map((act) => (
        <Card key={act.id} className="border-border-strong">
          <CardContent className="space-y-4 p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/20 font-display text-lg font-bold text-primary">
                  {(act.author?.displayName || "A").slice(0, 1).toUpperCase()}
                </div>
                <div>
                  <p className="text-sm font-semibold text-white">
                    {act.author?.displayName || "Athlete"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    @{act.author?.username || "athlete"} · {formatDateTime(act.startedAt)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {act.privacyTrimmed && (
                  <Badge variant="info" className="text-[10px]">
                    <Shield className="h-3 w-3" />
                    Trimmed
                  </Badge>
                )}
                <Badge variant="default" className="text-[10px] uppercase">
                  {sportLabel(act.sportType)}
                </Badge>
              </div>
            </div>

            <Link href={`/activities/${act.id}`} className="flex items-center gap-4 group">
              <div className="min-w-0 flex-1 space-y-2">
                <h2 className="text-lg font-semibold text-white group-hover:text-primary transition-colors">
                  {act.title}
                </h2>
                <div className="flex flex-wrap gap-5 text-xs tabular-nums">
                  <div>
                    <p className="text-muted-foreground">Distance</p>
                    <p className="metric-value text-xl font-bold text-white">
                      {formatDistance(act.distanceMeters, unit)}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Pace</p>
                    <p className="metric-value text-xl font-bold text-accent">
                      {formatPace(act.avgPaceSecPerKm, unit)}/{unit}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Time</p>
                    <p className="metric-value text-xl font-bold text-white">
                      {formatDuration(act.movingTimeSec)}
                    </p>
                  </div>
                </div>
              </div>
              <RouteThumbnail
                polyline={act.summaryPolyline}
                color={sportColor(act.sportType)}
                className="hidden h-20 w-36 shrink-0 sm:block"
              />
            </Link>

            <div className="flex items-center gap-2 border-t border-border pt-3">
              <Button
                variant={act.likedByMe ? "default" : "ghost"}
                size="sm"
                onClick={() => toggleLike(act.id)}
              >
                <Heart className={`h-4 w-4 ${act.likedByMe ? "fill-current" : ""}`} />
                {act.likeCount ?? 0}
              </Button>
              <Button asChild variant="ghost" size="sm">
                <Link href={`/activities/${act.id}`}>
                  <MessageSquare className="h-4 w-4" />
                  {act.commentCount ?? 0}
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
