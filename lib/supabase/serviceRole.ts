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

/** For the customer pages (portal, invoice, estimate PDF), which have no
 * login. Server only. The database functions they call return more than a
 * customer may see (markup, tax ID), so only the server may call them; the
 * link's token still scopes every read. Falls back to the public key where
 * the service key is not set (local development). */
export function createCustomerPageClient(): SupabaseClient {
  return (
    createServiceRoleClient() ??
    createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  );
}
