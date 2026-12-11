"use client";

import { PageContainer } from "@/components/ui/PageContainer";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { EstimateForm } from "@/components/estimates/EstimateForm";

/** Same form, same saving as the main app's /estimates-roof/new; after Save it opens the estimate in this app. */
export default function FieldNewEstimatePage() {
  return (
    <RequirePermission resource="estimate" action="create">
      <PageContainer className="sm:px-0 sm:py-0 lg:px-0">
        <EstimateForm roofV2 basePath="/field/estimates" layout="document" />
      </PageContainer>
    </RequirePermission>
  );
}
