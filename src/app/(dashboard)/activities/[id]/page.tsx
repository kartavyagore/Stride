import { notFound } from "next/navigation";
import { ActivityDetailView } from "@/components/activities/activity-detail-view";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { getActivityDetail } from "@/services/activities";
import { getUserProfile } from "@/services/profile";

export const metadata = {
  title: "Activity Details",
};

export default async function ActivityDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { user } = await getAuthenticatedUser();
  if (!user) return notFound();

  const [activity, profile] = await Promise.all([
    getActivityDetail(id, user.id),
    getUserProfile(user.id),
  ]);

  if (!activity) return notFound();

  return (
    <ActivityDetailView
      activity={activity}
      viewerUserId={user.id}
      unit={profile?.preferredUnit ?? "km"}
      privacyZoneMeters={profile?.privacyZoneMeters ?? 200}
    />
  );
}
