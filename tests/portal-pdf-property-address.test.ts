/**
 * The customer's PDF download (portal link) is built with an anonymous
 * client that cannot read properties, so the job site address comes from
 * the get_portal_estimate_pdf_data bundle ('property_address').
 */
import { describe, test, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadEstimateProposalData } from "../lib/pdf/estimateProposal";

function fakeSupabase(bundle: Record<string, unknown>) {
  const empty = { data: null, error: null };
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "in", "order", "limit"]) chain[m] = () => chain;
  chain.maybeSingle = async () => empty;
  chain.single = async () => empty;
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null });
  return {
    rpc: async () => ({ data: bundle, error: null }),
    from: () => chain,
    storage: { from: () => ({ createSignedUrl: async () => empty, getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
  } as unknown as SupabaseClient;
}

const bundle = (extra: Record<string, unknown>) => ({
  estimate: { id: "e1", project_id: "p1", client_id: "c1", total: 100, deposit_amount: 0, profile_id: null, estimate_type: "standard" },
  client: { id: "c1", name: "Maria" },
  items: [], roofing_areas: [], roofing_area_photos: [], roofing_area_line_items: [], estimate_photos: [], change_orders: [],
  company_settings: {}, company_name: "OSR",
  ...extra,
});

describe("portal PDF property address", () => {
  test("uses the bundle's property_address", async () => {
    const data = await loadEstimateProposalData(fakeSupabase(bundle({ property_address: "12 Oak St, Springfield, IL, 62701" })), "e1", { customerToken: "t", origin: "https://x" });
    expect(data?.propertyAddress).toBe("12 Oak St, Springfield, IL, 62701");
  });

  test("bundle without the key (SQL not run yet): line omitted, as before", async () => {
    const data = await loadEstimateProposalData(fakeSupabase(bundle({})), "e1", { customerToken: "t", origin: "https://x" });
    expect(data?.propertyAddress).toBeNull();
  });
});
