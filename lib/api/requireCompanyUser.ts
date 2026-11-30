import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Server-side auth for API routes.
 *
 * The browser keeps its Supabase session in localStorage (see
 * lib/supabase/client.ts), so cookie-based server clients never see it.
 * Instead, the browser sends its access token as
 * `Authorization: Bearer <token>` (see lib/supabase/authedFetch.ts), and
 * this helper builds a client that forwards that token to PostgREST so
 * RLS resolves auth.uid() as the caller.
 *
 * Returns the caller's company_id and a request-scoped client on success,
 * or a ready-to-return 401/403 response on failure.
 */
export function createRequestClient(request: Request): SupabaseClient {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
    }
  );
}

export async function requireCompanyUser(
  request: Request
): Promise<
  | { ok: true; companyId: string; userId: string; supabase: SupabaseClient }
  | { ok: false; response: NextResponse }
> {
  const supabase = createRequestClient(request);

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("company_id")
    .eq("id", user.id)
    .single();

  if (!profile?.company_id) {
    return { ok: false, response: NextResponse.json({ error: "Company not found" }, { status: 403 }) };
  }

  return { ok: true, companyId: profile.company_id, userId: user.id, supabase };
}
