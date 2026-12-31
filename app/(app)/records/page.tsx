"use client";

/** All records: one table for every kind of record in the app. What each
 * table holds is listed in lib/services/recordTables.ts. */
import { useSearchParams } from "next/navigation";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { RecordTableView } from "@/components/records/RecordTableView";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { useCurrentRole } from "@/lib/hooks/usePermission";
import { hasPermission } from "@/lib/services/permissions";
import { RECORD_TABLES } from "@/lib/services/recordTables";

function RecordsContent() {
  const role = useCurrentRole();
  const wanted = useSearchParams().get("table");
  const tables = RECORD_TABLES.filter((t) => role && hasPermission(role, t.resource, "view"));
  const table = tables.find((t) => t.id === wanted) ?? tables[0];
  // Only the address changes: the page itself doesn't load again.
  const open = (id: string) => window.history.replaceState(null, "", `/records?table=${id}`);

  return (
    <PageContainer className="sm:px-0 sm:py-0 lg:px-0">
      <PageHeader title="All records" description="Everything in the app, in one table." howItWorks={HOW_IT_WORKS.records} />

      <select
        value={table.id}
        onChange={(e) => open(e.target.value)}
        aria-label="What to show"
        className="mb-3 h-11 w-full rounded-lg border border-input bg-card px-3 text-[15px] font-semibold text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 lg:hidden"
      >
        {tables.map((t) => (
          <option key={t.id} value={t.id}>{t.label}</option>
        ))}
      </select>
      <div role="group" aria-label="What to show" className="mb-4 hidden flex-wrap gap-x-5 border-b border-border lg:flex">
        {tables.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={t.id === table.id}
            onClick={() => open(t.id)}
            className={`-mb-px border-b-2 py-2 text-[13px] ${
              t.id === table.id ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <RecordTableView key={table.id} table={table} />
    </PageContainer>
  );
}

export default function RecordsPage() {
  return (
    <RequirePermission resource="workspace">
      <RecordsContent />
    </RequirePermission>
  );
}
