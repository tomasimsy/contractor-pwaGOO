"use client";

import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { ChangeOrderForm } from "@/components/changeOrders/ChangeOrderForm";

export default function NewChangeOrderPage() {
  return (
    <RequirePermission resource="estimate" action="create">
      <PageContainer>
        <PageHeader howItWorks={HOW_IT_WORKS.changeOrders} title="New Change Order" description="Propose a scope change against an estimate." />
        <ChangeOrderForm />
      </PageContainer>
    </RequirePermission>
  );
}
