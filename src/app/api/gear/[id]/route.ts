import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/supabase/server";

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

  const { data, error } = await supabase
    .from("gear_items")
    .update(updates)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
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
  const { error } = await supabase
    .from("gear_items")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
