import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { MAX_MESSAGE, rewordEmail } from "@/lib/email/rewordEmail";
import { REWORD_STYLES, type RewordStyle } from "@/lib/email/rewordStyles";

/** Rewords the message in the email window. Saves and sends nothing: staff read
 * it there first. Only for someone who can read this estimate. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return NextResponse.json({ error: "AI isn't set up yet." }, { status: 503 });

  const { id } = await params;
  const body = ((await request.json().catch(() => null)) ?? {}) as { message?: unknown; style?: unknown };
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || typeof body.style !== "string" || !Object.hasOwn(REWORD_STYLES, body.style)) return NextResponse.json({ error: "Write a message first." }, { status: 400 });
  if (message.length > MAX_MESSAGE) return NextResponse.json({ error: "That message is too long to reword." }, { status: 400 });

  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [{ data: me }, { data: estimate, error }] = await Promise.all([
    supabase.from("profiles").select("company_id, full_name").eq("id", user.id).single(),
    supabase.from("estimates").select("company_id, client_id, project_id, property_id, profile_id, title, estimate_number").eq("id", id).is("deleted_at", null).maybeSingle(),
  ]);
  if (error || !estimate || !me || estimate.company_id !== me.company_id) return NextResponse.json({ error: "Estimate not found." }, { status: 404 });

  const [client, project, company, brand] = await Promise.all([
    estimate.client_id ? supabase.from("clients").select("name, address").eq("id", estimate.client_id).maybeSingle() : null,
    estimate.project_id ? supabase.from("projects").select("name, property_id").eq("id", estimate.project_id).maybeSingle() : null,
    supabase.from("companies").select("name").eq("id", estimate.company_id).maybeSingle(),
    estimate.profile_id ? supabase.from("company_profiles").select("company_name").eq("id", estimate.profile_id).maybeSingle() : null,
  ]);
  const propertyId = estimate.property_id ?? project?.data?.property_id;
  const property = propertyId ? await supabase.from("properties").select("street, city").eq("id", propertyId).maybeSingle() : null;
  // Without these the names can't be hidden, so nothing is sent out.
  if ([client, project, company, brand, property].some((r) => r?.error)) return NextResponse.json({ error: "Couldn't reword that. Try again." }, { status: 502 });

  const known = {
    names: [client?.data?.name, client?.data?.address, company.data?.name, brand?.data?.company_name, property?.data?.street, property?.data?.city, me.full_name],
    phrases: [estimate.title, project?.data?.name, estimate.estimate_number],
  };
  const result = await rewordEmail(message, body.style as RewordStyle, known, key);
  if (result.ok) return NextResponse.json({ message: result.message });
  return result.reason === "limit"
    ? NextResponse.json({ error: "The free AI limit is used up for now. Your message is unchanged." }, { status: 429 })
    : NextResponse.json({ error: "Couldn't reword that. Your message is unchanged. Try again." }, { status: 502 });
}
