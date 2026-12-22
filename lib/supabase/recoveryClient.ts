import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./env";

/**
 * Supabase client for the two password reset pages only.
 *
 * The app's client (client.ts) is PKCE, so a reset link would only work in
 * the browser that asked for it: not when it is requested in the installed
 * app and opened from Mail. This one uses the implicit flow, where the link
 * carries the session itself. The session is kept in memory, so it is gone
 * when the page closes and never signs anyone in to the app.
 *
 * Made once, because reading the link clears it from the address bar.
 */
let client: SupabaseClient | null = null;

export function getRecoveryClient(): SupabaseClient {
  client ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: true, storageKey: "password-recovery" },
  });
  return client;
}
