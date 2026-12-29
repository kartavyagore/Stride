import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const contactSchema = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().min(5).max(30),
  relationship: z.string().trim().max(40).nullable().optional(),
  isPrimary: z.boolean().default(false),
});

export async function GET() {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("emergency_contacts")
    .select("*")
    .eq("user_id", user.id)
    .order("is_primary", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ contacts: data ?? [] });
}

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`safety_contact:${user.id}`, 20, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded." }, { status: 429 });
  }

  const json = await request.json().catch(() => null);
  const parsed = contactSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid emergency contact.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const d = parsed.data;
  // Insert first so a validation/DB error never leaves the user with zero primary contact
  const { data, error } = await supabase
    .from("emergency_contacts")
    .insert({
      user_id: user.id,
      name: d.name,
      phone: d.phone,
      relationship: d.relationship ?? null,
      is_primary: d.isPrimary,
    })
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  if (d.isPrimary) {
    const { error: clearErr } = await supabase
      .from("emergency_contacts")
      .update({ is_primary: false })
      .eq("user_id", user.id)
      .neq("id", data.id);
    if (clearErr) {
      console.error("[POST /api/safety/contacts] failed to clear previous primary:", clearErr.message);
    }
  }

  return NextResponse.json({ contact: data }, { status: 201 });
}

export async function DELETE(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Contact id required." }, { status: 400 });
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid contact ID." }, { status: 400 });

  const { data, error } = await supabase
    .from("emergency_contacts")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Contact not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
