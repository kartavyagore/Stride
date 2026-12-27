import { Mic } from "lucide-react";
import { AnalyticsDashboard } from "@/components/analytics/analytics-dashboard";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { computeDiaryPatterns } from "@/features/journal/patterns";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { listPersonalRecords, listUserActivities } from "@/services/activities";
import { getUserProfile } from "@/services/profile";

export const metadata = {
  title: "Fitness Analytics",
};

export default async function AnalyticsPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-4xl font-bold uppercase text-white">Analytics</h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to view fitness analytics derived from
          your real GPS sessions.
        </p>
      </div>
    );
  }

  const { user } = await getAuthenticatedUser();
  if (!user) return null;

  const [profile, activities, prs] = await Promise.all([
    getUserProfile(user.id),
    listUserActivities(user.id, { limit: 250, includeDebrief: true }),
    listPersonalRecords(user.id),
  ]);
  const diaryPatterns = computeDiaryPatterns(activities);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Sports Data Science
        </p>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          Fitness Analytics
        </h1>
        <p className="text-sm text-muted-foreground">
          Zero fabricated values — every metric is computed deterministically from your
          recorded activities.
        </p>
      </div>

      <AnalyticsDashboard
        activities={activities}
        personalRecords={prs}
        unit={profile?.preferredUnit ?? "km"}
      />

      {diaryPatterns.length > 0 && (
        <Card className="border-border-strong">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 font-display text-2xl uppercase">
              <Mic className="h-5 w-5 text-accent" />
              Voice Diary Pattern Finder
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Real correlations computed strictly from your logged voice notes and pace data.
            </p>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {diaryPatterns.map((p) => (
              <div
                key={p.id}
                className="rounded-xl border border-border bg-surface p-3.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-lg font-bold uppercase text-white">
                    {p.label}
                  </span>
                  <Badge
                    variant={
                      p.tone === "positive"
                        ? "accent"
                        : p.tone === "warning"
                          ? "warning"
                          : "secondary"
                    }
                  >
                    {p.sampleCount}×
                  </Badge>
                </div>
                <p className="mt-1 text-muted-foreground">{p.summary}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
