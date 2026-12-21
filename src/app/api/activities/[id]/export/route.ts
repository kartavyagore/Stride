import { NextResponse } from "next/server";
import { exportToGpx } from "@/features/gps/parsers";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { getActivityDetail } from "@/services/activities";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  const activity = await getActivityDetail(id, user.id);
  if (!activity) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }

  // Strictly only allow GPX export of owner's full raw route
  if (activity.userId !== user.id) {
    return NextResponse.json(
      { error: "Only the activity owner can export raw GPX data." },
      { status: 403 }
    );
  }

  const gpx = exportToGpx({
    title: activity.title,
    sportType: activity.sportType,
    startedAt: activity.startedAt,
    points: activity.points,
  });

  const safeSlug = activity.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48);

  return new NextResponse(gpx, {
    status: 200,
    headers: {
      "Content-Type": "application/gpx+xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeSlug || "stride-activity"}.gpx"`,
    },
  });
}
