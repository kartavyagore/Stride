import { SegmentsClient } from "@/components/routes/segments-client";
import { detectPersonalSegments } from "@/features/routes/segments";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { listUserActivities } from "@/services/activities";
import { getUserProfile } from "@/services/profile";

export const metadata = {
  title: "Personal Segments & Course PRs",
};

export default async function SegmentsPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-4xl font-bold uppercase text-white">
          Personal Segments
        </h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to detect repeated routes and PR history.
        </p>
      </div>
    );
  }

  const { user } = await getAuthenticatedUser();
  if (!user) return null;

  const [profile, activities] = await Promise.all([
    getUserProfile(user.id),
    listUserActivities(user.id, { limit: 250 }),
  ]);

  const segments = detectPersonalSegments(activities);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Auto-Matched Repeated Courses
        </p>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          Personal Segments
        </h1>
        <p className="text-sm text-muted-foreground">
          Automatically recognizes repeated walks, runs, and rides — tracking course PRs,
          pace progression, and 1-tap <strong>Ghost Pacer</strong> racing.
        </p>
      </div>

      <SegmentsClient segments={segments} unit={profile?.preferredUnit ?? "km"} />
    </div>
  );
}
