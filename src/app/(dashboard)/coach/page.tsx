import { CoachChat } from "@/components/ai/coach-chat";
import { isAiConfigured } from "@/lib/env";

export const metadata = {
  title: "AI Fitness Coach",
};

export default async function CoachPage({
  searchParams,
}: {
  searchParams: Promise<{ activityId?: string }>;
}) {
  const { activityId } = await searchParams;
  const aiConfigured = isAiConfigured();

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Vercel AI SDK · Structured Tool Calling
        </p>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          STRIDE AI Coach
        </h1>
        <p className="text-sm text-muted-foreground">
          Personalized analysis powered strictly by your saved activities, splits, personal
          records, and sensor diagnostics.
        </p>
      </div>

      <CoachChat aiConfigured={aiConfigured} initialActivityId={activityId} />
    </div>
  );
}
