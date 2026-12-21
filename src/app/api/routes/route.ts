import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { sportTypeSchema } from "@/lib/validation/schemas";

const saveRouteSchema = z.object({
  name: z.string().trim().min(1).max(140),
  description: z.string().trim().max(1000).nullable().optional(),
  sportType: sportTypeSchema,
  source: z.enum(["drawn", "ai_generated", "activity_converted"]).default("drawn"),
  distanceMeters: z.number().finite().min(0),
  estimatedDurationSec: z.number().int().min(0),
  waypoints: z.array(z.object({ lat: z.number(), lng: z.number(), label: z.string().optional() })).max(200),
  geometry: z.array(z.tuple([z.number(), z.number()])).max(5000),
  summaryPolyline: z.string().nullable().optional(),
  turnNotes: z.array(z.object({ instruction: z.string(), distanceMeters: z.number() })).max(80).default([]),
  isPublic: z.boolean().default(false),
});

export async function GET() {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("saved_routes")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ routes: data ?? [] });
}

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const json = await request.json().catch(() => null);
  const parsed = saveRouteSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid route payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const { data, error } = await supabase
    .from("saved_routes")
    .insert({
      user_id: user.id,
      name: d.name,
      description: d.description ?? null,
      sport_type: d.sportType,
      source: d.source,
      distance_meters: d.distanceMeters,
      estimated_duration_sec: d.estimatedDurationSec,
      waypoints: d.waypoints,
      geometry: d.geometry,
      summary_polyline: d.summaryPolyline ?? null,
      turn_notes: d.turnNotes,
      is_public: d.isPublic,
    })
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ route: data }, { status: 201 });
}
