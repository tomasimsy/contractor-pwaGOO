import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Customer links carry a secret token as ?t=. Viewing works without it;
 * signing, removing a signature and change-order approval need it.
 */
export function readLinkToken(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("t");
}

/** Full customer URL with its token, for texts and copy-link buttons. */
export async function customerLinkUrl(
  db: SupabaseClient,
  type: "estimate" | "invoice",
  id: string,
  path: string
): Promise<string> {
  const { data, error } = await db.rpc("get_customer_link_token", { p_type: type, p_id: id });
  if (error || !data) throw new Error("Could not create the customer link.");
  return `${window.location.origin}${path}?t=${data}`;
}
