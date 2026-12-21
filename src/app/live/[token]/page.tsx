import { LiveBeaconViewer } from "@/components/tracking/live-beacon-viewer";

export const metadata = {
  title: "Live Safety Beacon",
};

export default async function LiveBeaconPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return (
    <main className="min-h-screen bg-background px-4 py-8 text-foreground sm:px-6">
      <LiveBeaconViewer token={token} />
    </main>
  );
}
