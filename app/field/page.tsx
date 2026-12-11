"use client";

/**
 * OSR Estimates: the Active list. Drafts, sent/viewed and approved
 * estimates, newest activity first, with a Send button on each draft.
 * Phones: date + title, tabs, a one-line summary, white rows, a dark
 * "New estimate" button. Desktop: the same rows as a compact table
 * with three totals across the top.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { RequirePermission } from "@/components/layout/RequirePermission";
import type { EstimateStatus } from "@/lib/services";
import { EstimateCards, EstimateTable } from "@/components/field/EstimateRows";
import { SendSheet } from "@/components/field/SendSheet";
import { useFieldRows } from "@/components/field/useFieldRows";
import { ACTIVE_STATUSES, PILL_DARK, SURFACE, ageMs, money, todayLabel } from "@/components/field/fieldUi";

type Tab = "active" | "draft" | "sent" | "approved" | "invoiced" | "all";

const TABS: { key: Tab; label: string; statuses?: EstimateStatus[]; deskOnly?: boolean }[] = [
  { key: "active", label: "Active", statuses: ACTIVE_STATUSES },
  { key: "draft", label: "Draft", statuses: ["draft"] },
  { key: "sent", label: "Sent", statuses: ["sent", "viewed"] },
  { key: "approved", label: "Approved", statuses: ["approved"] },
  { key: "invoiced", label: "Invoiced", statuses: ["converted_to_invoice"], deskOnly: true },
  { key: "all", label: "All" },
];

const WEEK_MS = 7 * 86_400_000;

function FieldActiveList() {
  const [tab, setTab] = useState<Tab>("active");
  const [sendId, setSendId] = useState<string | null>(null);

  // Active tab rows double as the source for the summary figures.
  const active = useFieldRows(useMemo(() => ({ statuses: ACTIVE_STATUSES, sortKey: "updatedAt" as const, sortDir: "desc" as const, pageSize: 200 }), []));
  const otherQuery = useMemo(() => {
    if (tab !== "invoiced" && tab !== "all") return null;
    return { statuses: TABS.find((t) => t.key === tab)?.statuses, sortKey: "updatedAt" as const, sortDir: "desc" as const, pageSize: 100 };
  }, [tab]);
  const other = useFieldRows(otherQuery);

  const rows = useMemo(() => {
    if (tab === "invoiced" || tab === "all") return other.rows;
    const statuses = TABS.find((t) => t.key === tab)?.statuses ?? [];
    return active.rows.filter((r) => statuses.includes(r.status));
  }, [tab, active.rows, other.rows]);
  const loading = tab === "invoiced" || tab === "all" ? other.loading : active.loading;
  const error = tab === "invoiced" || tab === "all" ? other.error : active.error;

  const figures = useMemo(() => {
    const drafts = active.rows.filter((r) => r.status === "draft");
    const waiting = active.rows.filter((r) => r.status === "sent" || r.status === "viewed");
    const approvedWeek = active.rows.filter((r) => r.status === "approved" && ageMs(r.updatedAt) < WEEK_MS);
    const sum = (list: typeof drafts) => list.reduce((s, r) => s + r.total, 0);
    return { toSend: drafts.length, toSendTotal: sum(drafts), waitingTotal: sum(waiting), approvedWeekTotal: sum(approvedWeek) };
  }, [active.rows]);

  const title = tab === "active" ? "Active" : "Estimates";

  return (
    <div className="mx-auto max-w-[1180px] text-[var(--doc-ink)]">
      {/* Header */}
      <div className="mb-3.5 flex items-end justify-between gap-3">
        <div>
          <div className="text-[13px] text-[var(--doc-muted)]">{todayLabel()}</div>
          <h1 className="text-[30px] font-bold leading-tight tracking-[-0.02em] lg:text-[26px]">
            {title}
            <span className="hidden lg:inline"> estimates</span>
          </h1>
        </div>
        <div className="hidden shrink-0 lg:block">
          <Link href="/field/new" className={`${PILL_DARK} px-[18px] py-2.5 text-sm`}>
            + New estimate
          </Link>
        </div>
        <Link
          href="/field/account"
          aria-label="More"
          className="grid size-10 place-items-center rounded-full bg-[var(--doc-surface)] text-base font-bold leading-none shadow-[0_1px_2px_rgba(0,0,0,0.06)] lg:hidden"
        >
          ···
        </Link>
      </div>

      {/* Tabs */}
      <div className="mb-3 flex gap-[18px] overflow-x-auto border-b border-[var(--doc-line)] text-sm" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`-mb-px shrink-0 border-b-2 pb-2 ${t.deskOnly ? "hidden lg:block" : ""} ${tab === t.key ? "border-[var(--doc-ink)] font-semibold text-[var(--doc-ink)]" : "border-transparent text-[var(--doc-muted)] hover:text-[var(--doc-ink)]"}`}
          >
            {t.label}
            {t.key === "active" && !active.loading ? ` ${active.rows.length}` : ""}
          </button>
        ))}
      </div>

      {/* Summary: one line on phones, three figures on desktop */}
      <div className={`${SURFACE} mb-2.5 flex gap-2 px-3.5 py-3 text-sm lg:hidden`}>
        <b className="font-semibold">{figures.toSend ? `${figures.toSend} to send` : "Nothing to send"}</b>
        <span className="truncate text-[var(--doc-muted)]">· {money(figures.waitingTotal)} waiting on customers</span>
      </div>
      <div className={`${SURFACE} mb-3.5 hidden lg:flex`}>
        {[
          { label: "To send", value: `${figures.toSend} · ${money(figures.toSendTotal)}` },
          { label: "Waiting on customer", value: money(figures.waitingTotal) },
          { label: "Approved this week", value: money(figures.approvedWeekTotal) },
        ].map((k) => (
          <div key={k.label} className="flex-1 border-r border-[var(--doc-line)] px-4 py-3 last:border-0">
            <div className="text-xs text-[var(--doc-muted)]">{k.label}</div>
            <div className="mt-0.5 text-xl font-semibold tabular-nums">{k.value}</div>
          </div>
        ))}
      </div>

      {/* Rows */}
      {error ? (
        <p className="rounded-[14px] bg-[var(--doc-danger-tint)] px-3.5 py-3 text-sm text-[var(--doc-danger)]">{error}</p>
      ) : loading && rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-[var(--doc-muted)]">Loading…</p>
      ) : rows.length === 0 ? (
        <p className={`${SURFACE} px-3.5 py-8 text-center text-sm text-[var(--doc-muted)]`}>No estimates here.</p>
      ) : (
        <>
          <EstimateCards rows={rows} onSend={setSendId} />
          <EstimateTable rows={rows} onSend={setSendId} />
        </>
      )}

      <div className="mt-3 lg:hidden">
        <Link href="/field/new" className={`${PILL_DARK} w-full py-[15px] text-[15px]`}>
          + New estimate
        </Link>
      </div>

      <SendSheet
        estimateId={sendId}
        mode="email"
        onClose={() => setSendId(null)}
        onSent={() => { active.reload(); if (otherQuery) other.reload(); }}
      />
    </div>
  );
}

export default function FieldHomePage() {
  return (
    <RequirePermission resource="estimate" action="view">
      <FieldActiveList />
    </RequirePermission>
  );
}
