"use client";

import * as React from "react";
import { Camera, Loader2, MapPin, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { compressImageForUpload } from "@/features/share/native-share";
import type { GpsPoint, JournalPhotoPin, UnitSystem } from "@/types/domain";
import { formatDateTime, formatElevation, formatPace } from "@/utils/format";

export function PhotoJournalCard({
  activityId,
  points,
  photos,
  isOwner,
  unit = "km",
  onPhotosChange,
}: {
  activityId: string;
  points: GpsPoint[];
  photos: JournalPhotoPin[];
  isOwner: boolean;
  unit?: UnitSystem;
  onPhotosChange: (next: JournalPhotoPin[]) => void;
}) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [caption, setCaption] = React.useState("");
  const [pinPercent, setPinPercent] = React.useState(50);
  const [uploading, setUploading] = React.useState(false);
  const [activePhoto, setActivePhoto] = React.useState<JournalPhotoPin | null>(null);

  React.useEffect(() => {
    if (!activePhoto) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActivePhoto(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activePhoto]);

  const acceptedPoints = React.useMemo(
    () => points.filter((p) => !p.isFilteredOut).sort((a, b) => a.seq - b.seq),
    [points]
  );

  const selectedPoint = React.useMemo(() => {
    if (acceptedPoints.length === 0) return null;
    const idx = Math.min(
      acceptedPoints.length - 1,
      Math.max(0, Math.round((pinPercent / 100) * (acceptedPoints.length - 1)))
    );
    return acceptedPoints[idx];
  }, [acceptedPoints, pinPercent]);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploading(true);
    try {
      const compressed = await compressImageForUpload(file, 1280, 0.82);
      const fd = new FormData();
      fd.append("file", compressed);
      fd.append("caption", caption.trim());
      if (selectedPoint) {
        fd.append("lat", String(selectedPoint.lat));
        fd.append("lng", String(selectedPoint.lng));
        if (selectedPoint.altitudeM !== null) {
          fd.append("elevationM", String(selectedPoint.altitudeM));
        }
        if (selectedPoint.speedMps !== null && selectedPoint.speedMps > 0.3) {
          fd.append("paceSecPerKm", String(1000 / selectedPoint.speedMps));
        }
        fd.append("takenAt", selectedPoint.recordedAt);
      }

      const res = await fetch(`/api/activities/${activityId}/media`, {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not upload photo pin.");
        return;
      }

      onPhotosChange(data.photos);
      setCaption("");
      toast.success("Photo pinned to your route journal!");
    } catch {
      toast.error("Upload failed. Check your connection.");
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (photoId: string) => {
    if (!window.confirm("Remove this photo pin from your workout?")) return;
    try {
      const res = await fetch(
        `/api/activities/${activityId}/media?photoId=${encodeURIComponent(photoId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        toast.error("Could not delete photo.");
        return;
      }
      const data = await res.json();
      onPhotosChange(data.photos);
      setActivePhoto(null);
      toast.info("Photo removed.");
    } catch {
      toast.error("Network error while deleting photo.");
    }
  };

  return (
    <Card className="border-border-strong">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <CardTitle className="flex items-center gap-2 font-display text-2xl uppercase">
          <Camera className="h-5 w-5 text-primary" />
          Photo Pins &amp; Journal
        </CardTitle>
        <Badge variant="secondary">{photos.length} pinned</Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {isOwner && (
          <div className="space-y-3 rounded-xl border border-border bg-surface p-3.5">
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                placeholder="Caption (e.g., Sunset over DP Road, coffee stop)..."
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                maxLength={200}
              />
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={handleFileSelected}
              />
              <Button
                type="button"
                onClick={() => inputRef.current?.click()}
                disabled={uploading}
                className="shrink-0"
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                {uploading ? "Uploading..." : "Snap / Add Photo"}
              </Button>
            </div>
            {acceptedPoints.length >= 2 && (
              <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1 shrink-0">
                  <MapPin className="h-3 w-3 text-primary" />
                  Pin at {pinPercent}% of route
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={pinPercent}
                  onChange={(e) => setPinPercent(Number(e.target.value))}
                  aria-label="Choose GPS position along route for photo pin"
                  className="h-1.5 flex-1 cursor-pointer appearance-none rounded-lg bg-muted accent-primary"
                />
                {selectedPoint && (
                  <span className="hidden font-mono text-[10px] sm:inline">
                    {selectedPoint.lat.toFixed(4)}, {selectedPoint.lng.toFixed(4)}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {photos.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No route photos yet. Snap a sunset, skyline, or coffee-stop photo to pin it to this
            exact GPS moment.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {photos.map((photo) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => setActivePhoto(photo)}
                className="group relative overflow-hidden rounded-xl border border-border bg-card text-left transition-transform hover:scale-[1.01]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.url}
                  alt={photo.caption || "Route journal photo"}
                  crossOrigin="anonymous"
                  className="aspect-square w-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent p-2">
                  {photo.caption && (
                    <p className="truncate text-[11px] font-semibold text-white">{photo.caption}</p>
                  )}
                  <p className="text-[10px] text-slate-300">
                    {photo.paceSecPerKm ? `${formatPace(photo.paceSecPerKm, unit)}/${unit}` : ""}
                    {photo.weatherLabel ? ` · ${photo.weatherLabel}` : ""}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </CardContent>

      {/* Lightbox */}
      {activePhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={() => setActivePhoto(null)}
        >
          <div
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-border-strong bg-surface shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activePhoto.url}
                alt={activePhoto.caption || "Route photo"}
                crossOrigin="anonymous"
                className="max-h-[65vh] w-full object-contain bg-black"
              />
              <Button
                size="icon"
                variant="secondary"
                onClick={() => setActivePhoto(null)}
                className="absolute right-3 top-3"
                aria-label="Close photo"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="space-y-2 p-4 text-xs">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-white">
                    {activePhoto.caption || "Route Moment"}
                  </p>
                  <p className="mt-0.5 text-muted-foreground">
                    {formatDateTime(activePhoto.takenAt)}
                  </p>
                </div>
                {isOwner && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleDelete(activePhoto.id)}
                    className="text-red-400 hover:bg-destructive/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {activePhoto.paceSecPerKm != null && activePhoto.paceSecPerKm > 0 && (
                  <Badge variant="accent">
                    Pace {formatPace(activePhoto.paceSecPerKm, unit)}/{unit}
                  </Badge>
                )}
                {activePhoto.elevationM !== null && (
                  <Badge variant="secondary">
                    Elev {formatElevation(activePhoto.elevationM, unit)}
                  </Badge>
                )}
                {activePhoto.weatherLabel && (
                  <Badge variant="info">{activePhoto.weatherLabel}</Badge>
                )}
                {activePhoto.lat !== null && activePhoto.lng !== null && (
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    {activePhoto.lat.toFixed(4)}, {activePhoto.lng.toFixed(4)}
                  </Badge>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
