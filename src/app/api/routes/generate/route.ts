import { NextResponse } from "next/server";
import { z } from "zod";
import {
  generateRouteWaypoints,
  snapWaypointsWithOsrm,
} from "@/features/routes/routing";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { sportTypeSchema } from "@/lib/validation/schemas";

const generateSchema = z.object({
  startLat: z.number().finite().min(-90).max(90),
  startLng: z.number().finite().min(-180).max(180),
  targetDistanceKm: z.number().finite().min(0.5).max(60),
  sportType: sportTypeSchema,
  shape: z.enum(["loop", "out_and_back"]).default("loop"),
  bearingDeg: z.number().finite().min(0).max(360).optional(),
});

export async function POST(request: Request) {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`route_gen:${user.id}`, 15, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Route generation rate limit reached." }, { status: 429 });
  }

  const json = await request.json().catch(() => null);
  const parsed = generateSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid route generator request.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { startLat, startLng, targetDistanceKm, sportType, shape, bearingDeg } = parsed.data;
  const waypoints = generateRouteWaypoints({
    startLat,
    startLng,
    targetDistanceKm,
    shape,
    bearingDeg,
  });

  const snapped = await snapWaypointsWithOsrm(waypoints, sportType);
  const shapeLabel = shape === "loop" ? "Loop" : "Out & Back";
  const sportLabel = sportType.charAt(0).toUpperCase() + sportType.slice(1);
  const actualKm = (snapped.distanceMeters / 1000).toFixed(1);

  return NextResponse.json({
    ok: true,
    route: {
      name: `AI ${actualKm} km ${sportLabel} ${shapeLabel}`,
      description: snapped.snappedToRoads
        ? `Real street/path route generated around your selected start point (target ${targetDistanceKm} km).`
        : "Straight-line waypoint guide (routing server unavailable; try again when online for road snapping).",
      sportType,
      source: "ai_generated" as const,
      waypoints,
      ...snapped,
    },
  });
}
