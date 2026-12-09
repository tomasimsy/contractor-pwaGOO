"use client";

import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { InvoiceBuilder } from "@/components/invoices/InvoiceBuilder";

export default function NewInvoicePage() {
  return (
    <RequirePermission resource="invoice" action="create">
      <PageContainer>
        <PageHeader howItWorks={HOW_IT_WORKS.invoices} title="New Invoice" description="Bill a project directly, or generate from an approved estimate." />
        <InvoiceBuilder />
      </PageContainer>
    </RequirePermission>
  );
}
