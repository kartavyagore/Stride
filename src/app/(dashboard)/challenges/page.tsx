import { ChallengesClient } from "@/components/social/challenges-client";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { listChallengesForUser } from "@/services/social";

export const metadata = {
  title: "Challenges",
};

export default async function ChallengesPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-4xl font-bold uppercase text-white">Challenges</h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to join and create challenges.
        </p>
      </div>
    );
  }

  const { user } = await getAuthenticatedUser();
  if (!user) return null;

  const challenges = await listChallengesForUser(user.id);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Goals &amp; Leaderboards
        </p>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          Challenges
        </h1>
        <p className="text-sm text-muted-foreground">
          Progress updates automatically every time you save or import a matching GPS workout.
        </p>
      </div>
      <ChallengesClient initialChallenges={challenges} />
    </div>
  );
}
