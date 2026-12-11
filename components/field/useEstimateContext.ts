"use client";

/**
 * Everything the OSR Estimates app needs to show and send one estimate:
 * the estimate, its customer, the sending company identity, the email
 * message template and the brand's portal domain. Same sources the main
 * app's EstimateDetail uses for its Email / SMS / Share buttons.
 */
import { useCallback, useEffect, useState } from "react";
import { useServices } from "@/components/providers/ServicesProvider";
import { supabase } from "@/lib/supabase/client";
import { resolvePortalOrigin, DEFAULT_ORIGIN } from "@/lib/portalDomain";
import { getCompanyProfileById } from "@/lib/company";
import type { Estimate, EstimateLineItem } from "@/lib/services/estimateService";
import type { Client } from "@/lib/services/clientService";
import type { CompanySettings } from "@/lib/services/companyService";

export interface EstimateContext {
  estimate: Estimate & { lineItems: EstimateLineItem[] };
  client: Client | null;
  company: CompanySettings | null;
  messageTemplate: string | null;
  portalOrigin: string;
}

export function useEstimateContext(estimateId: string | null) {
  const { estimateService, clientService, companyService } = useServices();
  const [ctx, setCtx] = useState<EstimateContext | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!estimateId) return;
    setLoading(true);
    setError(null);
    try {
      const estimate = await estimateService.getById(estimateId);
      if (!estimate) {
        setCtx(null);
        setError("Estimate not found.");
        return;
      }
      const [client, company, profile, portalOrigin] = await Promise.all([
        estimate.clientId ? clientService.getById(estimate.clientId, true).catch(() => null) : Promise.resolve(null),
        companyService.getByCompanyId(estimate.companyId, estimate.profileId).catch(() => null),
        getCompanyProfileById(supabase, estimate.profileId ?? null).catch(() => null),
        resolvePortalOrigin(supabase, estimate.profileId ?? null).catch(() => DEFAULT_ORIGIN),
      ]);
      setCtx({ estimate, client, company, messageTemplate: profile?.emailMessageTemplate ?? null, portalOrigin });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the estimate.");
    } finally {
      setLoading(false);
    }
  }, [estimateId, estimateService, clientService, companyService]);

  useEffect(() => {
    if (!estimateId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCtx(null);
      return;
    }
    load();
  }, [estimateId, load]);

  return { ctx, loading, error, reload: load };
}

/** The customer portal link for an estimate, or null when it has none yet. */
export function portalUrlFor(ctx: EstimateContext): string | null {
  const { estimate, portalOrigin } = ctx;
  if (!estimate.customerToken) return null;
  return `${portalOrigin}/portal/${estimate.id}?token=${encodeURIComponent(estimate.customerToken)}`;
}

/** Same SMS wording as the main app's estimate page. */
export function smsBodyFor(ctx: EstimateContext): string {
  const url = portalUrlFor(ctx) ?? "";
  const greeting = ctx.client?.name ? `Hi ${ctx.client.name.split(" ")[0]}, ` : "Hi, ";
  const from = ctx.company?.company_name ? ` from ${ctx.company.company_name}` : "";
  return `${greeting}here's your estimate${from}. You can review, approve, and download it here: ${url}`;
}
