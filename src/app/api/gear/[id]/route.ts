import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const patchGearSchema = z.object({
  isRetired: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  maxDistanceMeters: z.number().finite().positive().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid gear ID." }, { status: 400 });
  }

  const json = await request.json().catch(() => null);
  const parsed = patchGearSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid gear update." }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.isRetired !== undefined) updates.is_retired = parsed.data.isRetired;
  if (parsed.data.isDefault !== undefined) updates.is_default = parsed.data.isDefault;
  if (parsed.data.maxDistanceMeters !== undefined) {
    updates.max_distance_meters = parsed.data.maxDistanceMeters;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No fields provided to update." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("gear_items")
    .update(updates)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  if (!data) return NextResponse.json({ error: "Gear item not found." }, { status: 404 });

  // Clear other defaults in the same category AFTER update succeeds
  if (parsed.data.isDefault === true) {
    const { error: clearErr } = await supabase
      .from("gear_items")
      .update({ is_default: false })
      .eq("user_id", user.id)
      .eq("category", data.category)
      .neq("id", id);
    if (clearErr) {
      console.error("[PATCH /api/gear] failed to clear previous default:", clearErr.message);
    }
  }

  return NextResponse.json({ gear: data });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid gear ID." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("gear_items")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Gear item not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
