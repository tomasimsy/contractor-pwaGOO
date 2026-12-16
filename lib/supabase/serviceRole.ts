import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Server-only storage client for routes that have ALREADY checked the
 * caller's access through an RPC (see app/api/field-jobs). Null when the
 * service role key is not configured. */
export function createServiceRoleClient(): SupabaseClient | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
