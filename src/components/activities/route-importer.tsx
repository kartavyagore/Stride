"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileUp, Loader2, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/input";
import type { HealthIntegration, VisibilityLevel } from "@/types/domain";

export function RouteImporter({
  catalog,
}: {
  catalog: Array<Omit<HealthIntegration, "status" | "lastSyncedAt">>;
}) {
  const router = useRouter();
  const [file, setFile] = React.useState<File | null>(null);
  const [visibility, setVisibility] = React.useState<VisibilityLevel>("followers");
  const [uploading, setUploading] = React.useState(false);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      toast.error("Choose a .gpx, .tcx, or .fit file first.");
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("visibility", visibility);

      const res = await fetch("/api/activities/import", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();

      if (!res.ok) {
        toast.error(data.error || "Import failed.");
        return;
      }

      toast.success(`Imported "${data.activity.title}" successfully!`);
      router.push(`/activities/${data.activity.id}`);
      router.refresh();
    } catch {
      toast.error("Network error while importing file.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="border-primary/35">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 font-display text-2xl uppercase">
            <FileUp className="h-5 w-5 text-primary" />
            Upload GPX / TCX Route File
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleUpload} className="space-y-4">
            <div className="rounded-xl border border-dashed border-border-strong bg-surface p-6 text-center">
              <input
                id="route-file"
                type="file"
                accept=".gpx,.tcx,.fit,application/gpx+xml,application/xml"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-muted-foreground file:mr-4 file:rounded-lg file:border-0 file:bg-primary file:px-4 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-primary-hover"
              />
              <p className="mt-2 text-xs text-muted-foreground">
                Max 8 MB. Extracts coordinates, elevation, timestamps, heart rate &amp;
                cadence extensions when present.
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="import-vis">Visibility</Label>
                <select
                  id="import-vis"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as VisibilityLevel)}
                  className="flex h-11 w-full rounded-xl border border-border-strong bg-surface px-3 text-sm text-foreground"
                >
                  <option value="private">Private (Only Me)</option>
                  <option value="followers">Followers (Privacy-Trimmed)</option>
                  <option value="public">Public (Privacy-Trimmed)</option>
                </select>
              </div>
              <Button type="submit" size="lg" disabled={uploading || !file}>
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileUp className="h-4 w-4" />
                )}
                Import Activity
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {catalog.map((item) => (
          <Card key={item.provider} className="border-border">
            <CardContent className="space-y-3 p-5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-base font-semibold text-white">{item.name}</h3>
                {item.browserDirectAccess ? (
                  <Badge variant="accent">
                    <CheckCircle2 className="h-3 w-3" />
                    Direct Import
                  </Badge>
                ) : (
                  <Badge variant="warning">
                    <ShieldAlert className="h-3 w-3" />
                    Bridge Required
                  </Badge>
                )}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {item.description}
              </p>
              <p className="rounded-lg bg-surface px-3 py-2 text-[11px] text-foreground/80">
                {item.setupRequirements}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
