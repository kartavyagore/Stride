import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { createGearSchema } from "@/lib/validation/schemas";

export async function GET() {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("gear_items")
    .select("*")
    .eq("user_id", user.id)
    .order("is_retired", { ascending: true })
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ gear: data ?? [] });
}

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const json = await request.json().catch(() => null);
  const parsed = createGearSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid gear details.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Insert first so a validation/DB error never leaves the user with zero default gear
  const { data, error } = await supabase
    .from("gear_items")
    .insert({
      user_id: user.id,
      name: parsed.data.name,
      brand: parsed.data.brand ?? null,
      category: parsed.data.category,
      max_distance_meters: parsed.data.maxDistanceMeters,
      is_default: parsed.data.isDefault,
      notes: parsed.data.notes ?? null,
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  if (parsed.data.isDefault) {
    const { error: clearErr } = await supabase
      .from("gear_items")
      .update({ is_default: false })
      .eq("user_id", user.id)
      .eq("category", parsed.data.category)
      .neq("id", data.id);
    if (clearErr) {
      console.error("[POST /api/gear] failed to clear previous default:", clearErr.message);
    }
  }

  return NextResponse.json({ gear: data }, { status: 201 });
}
