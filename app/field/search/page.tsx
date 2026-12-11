"use client";

/** OSR Estimates: find any estimate by number, title, project or customer. */
import { useEffect, useMemo, useState } from "react";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { EstimateCards, EstimateTable } from "@/components/field/EstimateRows";
import { SendSheet } from "@/components/field/SendSheet";
import { useFieldRows } from "@/components/field/useFieldRows";
import { SURFACE } from "@/components/field/fieldUi";

function FieldSearch() {
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [sendId, setSendId] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setTerm(text.trim()), 250);
    return () => window.clearTimeout(t);
  }, [text]);

  const query = useMemo(() => (term ? { search: term, sortKey: "updatedAt" as const, sortDir: "desc" as const, pageSize: 50 } : null), [term]);
  const { rows, loading, error, reload } = useFieldRows(query);

  return (
    <div className="mx-auto max-w-[1180px] text-[var(--doc-ink)]">
      <h1 className="mb-3.5 text-[30px] font-bold leading-tight tracking-[-0.02em] lg:text-[26px]">Search</h1>
      <input
        type="search"
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Customer, job, estimate #"
        className={`${SURFACE} mb-3 h-12 w-full border border-[var(--doc-line)] px-3.5 text-[15px] outline-none focus:border-[var(--doc-accent-strong)]`}
      />
      {!term ? (
        <p className="px-1 text-sm text-[var(--doc-muted)]">Every estimate, any status.</p>
      ) : error ? (
        <p className="text-sm text-[var(--doc-danger)]">{error}</p>
      ) : loading && rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-[var(--doc-muted)]">Searching…</p>
      ) : rows.length === 0 ? (
        <p className="px-1 text-sm text-[var(--doc-muted)]">No estimates match “{term}”.</p>
      ) : (
        <>
          <EstimateCards rows={rows} onSend={setSendId} />
          <EstimateTable rows={rows} onSend={setSendId} />
        </>
      )}
      <SendSheet estimateId={sendId} mode="email" onClose={() => setSendId(null)} onSent={reload} />
    </div>
  );
}

export default function FieldSearchPage() {
  return (
    <RequirePermission resource="estimate" action="view">
      <FieldSearch />
    </RequirePermission>
  );
}
