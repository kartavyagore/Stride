import { RoutesStudio } from "@/components/routes/routes-studio";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { getUserProfile } from "@/services/profile";

export const metadata = {
  title: "Routes Studio & Offline Maps",
};

export default async function RoutesPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-4xl font-bold uppercase text-white">Routes Studio</h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to save routes across devices.
        </p>
      </div>
    );
  }

  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) return null;

  const [profile, { data: routes }] = await Promise.all([
    getUserProfile(user.id),
    supabase
      .from("saved_routes")
      .select(
        "id, name, description, sport_type, source, distance_meters, estimated_duration_sec, waypoints, geometry, summary_polyline, turn_notes, is_public, created_at"
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Draw · AI Generate · Save Offline · Guided Live Tracking
        </p>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          Routes Studio
        </h1>
        <p className="text-sm text-muted-foreground">
          Create your own routes or generate street-snapped loops around your location,
          store them offline for zero-signal trails, and follow live guidance in the tracker.
        </p>
      </div>
      <RoutesStudio initialRoutes={routes ?? []} unit={profile?.preferredUnit ?? "km"} />
    </div>
  );
}
