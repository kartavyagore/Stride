import Link from "next/link";
import { Trophy } from "lucide-react";
import { SocialFeedClient } from "@/components/social/social-feed-client";
import { Button } from "@/components/ui/button";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { getUserProfile } from "@/services/profile";
import { getSocialFeed } from "@/services/social";

export const metadata = {
  title: "Community Feed",
};

export default async function SocialPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-4xl font-bold uppercase text-white">Community</h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to access the community activity feed.
        </p>
      </div>
    );
  }

  const { user } = await getAuthenticatedUser();
  if (!user) return null;

  const [profile, feed] = await Promise.all([
    getUserProfile(user.id),
    getSocialFeed(user.id, 30),
  ]);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">
            Social &amp; Privacy-Safe Routes
          </p>
          <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
            Community Feed
          </h1>
        </div>
        <Button asChild variant="secondary" size="sm">
          <Link href="/challenges">
            <Trophy className="h-4 w-4 text-warning" />
            Challenges
          </Link>
        </Button>
      </div>

      <SocialFeedClient initialActivities={feed} unit={profile?.preferredUnit ?? "km"} />
    </div>
  );
}
