import { AnalyticsDashboard } from "@/components/analytics/analytics-dashboard";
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
    listUserActivities(user.id, { limit: 250 }),
    listPersonalRecords(user.id),
  ]);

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
    </div>
  );
}
