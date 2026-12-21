import Link from "next/link";
import { Navigation, Upload } from "lucide-react";
import { ActivityList } from "@/components/activities/activity-list";
import { Button } from "@/components/ui/button";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { listUserActivities } from "@/services/activities";
import { getUserProfile } from "@/services/profile";

export const metadata = {
  title: "Activities",
};

export default async function ActivitiesPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-3xl font-bold uppercase text-white">Activities</h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to load and manage saved activities.
        </p>
      </div>
    );
  }

  const { user } = await getAuthenticatedUser();
  if (!user) return null;

  const [profile, activities] = await Promise.all([
    getUserProfile(user.id),
    listUserActivities(user.id, { limit: 100 }),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
            Activities
          </h1>
          <p className="text-sm text-muted-foreground">
            {activities.length} total session{activities.length === 1 ? "" : "s"} — filter,
            explore your calendar, or inspect splits &amp; GPX replay.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="secondary" size="sm">
            <Link href="/integrations">
              <Upload className="h-4 w-4" />
              Import
            </Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/track">
              <Navigation className="h-4 w-4" />
              Record
            </Link>
          </Button>
        </div>
      </div>

      <ActivityList activities={activities} unit={profile?.preferredUnit ?? "km"} />
    </div>
  );
}
