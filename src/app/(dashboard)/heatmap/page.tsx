import { CityHeatmapClient } from "@/components/maps/city-heatmap-client";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { listUserActivities } from "@/services/activities";
import { getUserProfile } from "@/services/profile";

export const metadata = {
  title: "Personal City Heatmap",
};

export default async function HeatmapPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-4xl font-bold uppercase text-white">City Heatmap</h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to view your personal all-routes heatmap.
        </p>
      </div>
    );
  }

  const { user } = await getAuthenticatedUser();
  if (!user) return null;

  const [profile, activities] = await Promise.all([
    getUserProfile(user.id),
    listUserActivities(user.id, { limit: 300 }),
  ]);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Every Walk, Run &amp; Ride Together
        </p>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          Personal Heatmap
        </h1>
        <p className="text-sm text-muted-foreground">
          Tap any glowing line on the map to inspect that workout and watch your city light up
          over time.
        </p>
      </div>

      <CityHeatmapClient activities={activities} unit={profile?.preferredUnit ?? "km"} />
    </div>
  );
}
