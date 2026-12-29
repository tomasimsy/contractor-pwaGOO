import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { toLocalDate } from "@/lib/fieldDay";
import { parseContext } from "@/lib/fieldReports/jobContext";
import { MAX_FIELD, writeUp } from "@/lib/fieldReports/writeUp";

/** Drafts customer wording for one defect. Saves nothing: the agent accepts the
 * draft on screen, then taps Save. Only someone who can edit this job may call it. */
export async function POST(request: NextRequest) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return NextResponse.json({ error: "Write it up isn't set up yet." }, { status: 503 });

  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const text = (k: string) => (typeof body[k] === "string" ? (body[k] as string).trim() : "");
  const estimateId = text("estimateId");
  const input = { title: text("title"), found: text("found"), corrected: text("corrected") };
  if (!estimateId || !input.title) return NextResponse.json({ error: "Name the defect first." }, { status: 400 });
  if (Object.values(input).some((v) => v.length > MAX_FIELD)) return NextResponse.json({ error: "That's too long to write up." }, { status: 400 });

  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // The job RPC only answers for people on the job, and says whether they can edit it.
  const { data, error } = await supabase.rpc("field_job", { p_estimate_id: estimateId, p_day: toLocalDate(new Date()) });
  const job = (data as Array<{ can_add_expense: boolean; client_name: string | null; address: string | null; crew: string[] | null }> | null)?.[0];
  if (error || !job?.can_add_expense) return NextResponse.json({ error: "Not allowed" }, { status: 403 });

  const context = parseContext(body.context, [job.client_name, job.address, ...(job.crew ?? [])]);
  const result = await writeUp(input, body.service === true, key, context);
  if (result.ok) return NextResponse.json(result.text);
  return result.reason === "limit"
    ? NextResponse.json({ error: "The free AI limit is used up for now. Try later, or type it in." }, { status: 429 })
    : NextResponse.json({ error: "Couldn't write that up. Try again, or type it in." }, { status: 502 });
}
