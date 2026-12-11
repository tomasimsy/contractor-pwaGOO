"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { PageContainer } from "@/components/ui/PageContainer";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { EstimateForm } from "@/components/estimates/EstimateForm";
import { useServices } from "@/components/providers/ServicesProvider";
import type { Estimate, EstimateLineItem } from "@/lib/services/estimateService";

/** Same form and saving as the main app's /estimates-roof/[id]/edit; Save returns to this app's estimate page. */
export default function FieldEditEstimatePage() {
  const params = useParams();
  const estimateId = params.id as string;
  const { estimateService } = useServices();
  const [estimate, setEstimate] = useState<(Estimate & { lineItems: EstimateLineItem[] }) | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    estimateService.getById(estimateId).then((e) => {
      setEstimate(e);
      setLoading(false);
    });
  }, [estimateService, estimateId]);

  return (
    <RequirePermission resource="estimate" action="update">
      <PageContainer className="sm:px-0 sm:py-0 lg:px-0">
      {loading ? (
        <div className="py-12 text-center text-sm text-[var(--doc-muted)]">Loading…</div>
      ) : !estimate ? (
        <div className="py-12 text-center text-sm text-[var(--doc-muted)]">Estimate not found.</div>
      ) : (
        <EstimateForm estimate={estimate} lineItems={estimate.lineItems} roofV2 basePath="/field/estimates" layout="document" />
      )}
      </PageContainer>
    </RequirePermission>
  );
}
