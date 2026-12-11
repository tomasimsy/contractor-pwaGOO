"use client";

/**
 * OSR Estimates: one estimate. Save from the form lands here.
 * Top: who/what, then a dark "Ready to send?" bar with Email and Text
 * while the estimate is a draft or waiting on the customer. Then the
 * actions (Edit, Edit PDF, Share link, PDF), the facts, the scope and
 * the totals. Phones stack it; desktop puts the actions in the header
 * and the scope beside a facts/totals panel.
 *
 * Every action reuses what the main app already has: the same form for
 * Edit, the same /api/estimates/[id]/editable-link for Edit PDF, the
 * same customer portal link for Share link, the same PDF route.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useServices } from "@/components/providers/ServicesProvider";
import { calculateDocumentTotal } from "@/lib/services/financialCalculations";
import { formatMoney } from "@/lib/format";
import { formatPropertyAddress } from "@/lib/services/propertyService";
import type { ScopeLine } from "@/lib/services/estimateService";
import { SendSheet, type SendMode } from "@/components/field/SendSheet";
import { useEstimateContext, portalUrlFor } from "@/components/field/useEstimateContext";
import { StatusTag } from "@/components/field/EstimateRows";
import { PILL_DARK, PILL_OUTLINE, SURFACE, ageMs, relativeLong } from "@/components/field/fieldUi";

type LinkState = { state: "idle" | "working" | "copied" | "error"; url?: string };

const KV = "flex justify-between gap-4 border-b border-[var(--doc-line)] py-2.5 text-sm last:border-0";
const K = "text-[var(--doc-muted)]";
const V = "text-right font-medium tabular-nums";

function scopeDetail(l: ScopeLine): string {
  const qty = l.quantity && l.quantity !== 1 ? `${Number(l.quantity.toFixed(2))}${l.unit ? ` ${l.unit.toLowerCase()}` : ""}` : "";
  return [qty, l.description?.trim()].filter(Boolean).join(" · ");
}

function FieldEstimatePage() {
  const params = useParams();
  const estimateId = params.id as string;
  const { estimateService, projectService, propertyService } = useServices();
  const { ctx, loading, error, reload } = useEstimateContext(estimateId);
  const [scope, setScope] = useState<ScopeLine[]>([]);
  const [address, setAddress] = useState<string | null>(null);
  const [sendMode, setSendMode] = useState<SendMode | null>(null);
  const [share, setShare] = useState<LinkState>({ state: "idle" });
  const [editable, setEditable] = useState<LinkState>({ state: "idle" });

  const estimate = ctx?.estimate;

  useEffect(() => {
    if (!estimate) return;
    let cancelled = false;
    estimateService.getScopeLines(estimate.id, estimate.estimateType).then((s) => !cancelled && setScope(s)).catch(() => {});
    projectService
      .getById(estimate.projectId, true)
      .then((p) => (p?.propertyId ? propertyService.getById(p.propertyId, true) : null))
      .then((prop) => !cancelled && setAddress(prop ? formatPropertyAddress(prop) : null))
      .catch(() => {});
    return () => { cancelled = true; };
  }, [estimate, estimateService, projectService, propertyService]);

  if (loading && !ctx) return <p className="py-16 text-center text-sm text-[var(--doc-muted)]">Loading…</p>;
  if (!ctx || !estimate) return <p className="py-16 text-center text-sm text-[var(--doc-muted)]">{error ?? "Estimate not found."}</p>;

  const client = ctx.client;
  const portalUrl = portalUrlFor(ctx);
  const job = estimate.title?.trim() || "Estimate";
  const heading = client?.name ? `${client.name} — ${job}` : job;
  const meta = [estimate.estimateNumber, `Created ${relativeLong(estimate.createdAt)}`].filter(Boolean).join(" · ");
  const doc = calculateDocumentTotal(estimate.subtotal, estimate.markup, estimate.discount, estimate.taxRate);

  const awaiting = estimate.status === "draft" || estimate.status === "sent" || estimate.status === "viewed";
  const justSaved = ageMs(estimate.updatedAt) < 10 * 60_000;
  const barTitle = estimate.status === "draft" ? (justSaved ? "Saved. Ready to send?" : "Ready to send?") : "Sent. Send again?";
  const contact = client ? [client.name, client.email, client.phone].filter(Boolean).join(" · ") : "No customer on this estimate yet";

  const areaCount = new Set(scope.map((l) => l.areaId).filter(Boolean)).size;
  const typeLabel = estimate.estimateType === "roofing" ? `Roofing${areaCount ? ` · ${areaCount} area${areaCount === 1 ? "" : "s"}` : ""}` : `Standard · ${scope.length} item${scope.length === 1 ? "" : "s"}`;

  async function copyShareLink() {
    if (!portalUrl) return;
    try { await navigator.clipboard.writeText(portalUrl); setShare({ state: "copied", url: portalUrl }); }
    catch { setShare({ state: "error", url: portalUrl }); }
  }

  async function makeEditableLink() {
    if (!estimate || !ctx) return;
    if (editable.url) { window.open(editable.url, "_blank", "noopener"); return; }
    setEditable({ state: "working" });
    try {
      const res = await fetch(`/api/estimates/${estimate.id}/editable-link`, { method: "POST" });
      const body = await res.json();
      if (!res.ok || !body.path) throw new Error(body.error || "failed");
      const url = `${ctx.portalOrigin}${body.path}`;
      try { await navigator.clipboard.writeText(url); setEditable({ state: "copied", url }); }
      catch { setEditable({ state: "idle", url }); }
    } catch {
      setEditable({ state: "error" });
    }
  }

  const openPdf = () => window.open(`/api/estimates/${estimate.id}/pdf`, "_blank");
  const editHref = `/field/estimates/${estimate.id}/edit`;

  const actions = [
    { key: "edit", label: "Edit", sub: "Change scope, prices", href: editHref },
    {
      key: "editpdf",
      label: "Edit PDF",
      sub: editable.state === "working" ? "Creating link…" : editable.state === "copied" ? "Link copied · tap to open" : editable.url ? "Tap to open" : editable.state === "error" ? "Couldn't create link" : "Editable copy link",
      onClick: makeEditableLink,
    },
    {
      key: "share",
      label: "Share link",
      sub: !portalUrl ? "Save once to create" : share.state === "copied" ? "Customer link copied" : "Customer portal link",
      onClick: copyShareLink,
      disabled: !portalUrl,
    },
    { key: "pdf", label: "PDF", sub: "Download / print", onClick: openPdf },
  ];

  const deskLabel = (k: string, label: string) =>
    k === "share" && share.state === "copied" ? "Link copied" : k === "editpdf" && editable.state === "working" ? "Creating…" : k === "editpdf" && editable.state === "copied" ? "Copied · open" : label;

  // Shown only when the browser blocked the clipboard: the link itself, to copy by hand.
  const manualLink = share.state === "error" ? share.url : editable.state === "idle" && editable.url ? editable.url : null;

  return (
    <div className="mx-auto max-w-[1180px] text-[var(--doc-ink)]">
      <Link href="/field" className="mb-2 inline-block text-sm font-semibold text-[var(--doc-accent)]">
        ‹ Active<span className="hidden lg:inline"> estimates</span>
      </Link>

      <div className="mb-2.5 flex items-end justify-between gap-4 lg:mb-3.5">
        <div className="min-w-0">
          <div className="text-[13px] text-[var(--doc-muted)]">{meta}</div>
          <h1 className="text-2xl font-bold leading-tight tracking-[-0.02em] lg:text-[26px]">{heading}</h1>
        </div>
        <div className="hidden shrink-0 gap-2 lg:flex">
          {["share", "editpdf", "pdf"].map((k) => actions.find((a) => a.key === k)!).map((a) => (
            <button key={a.key} type="button" onClick={a.onClick} disabled={a.disabled} title={a.sub} className={`${PILL_OUTLINE} px-4 py-[9px] text-sm`}>
              {deskLabel(a.key, a.label)}
            </button>
          ))}
          <Link href={editHref} className={`${PILL_DARK} px-[18px] py-[9px] text-sm`}>Edit</Link>
        </div>
      </div>

      {awaiting && (
        <div className="mb-2.5 rounded-[14px] bg-[var(--doc-ink)] p-3.5 text-[var(--doc-surface)] lg:mb-3.5 lg:flex lg:items-center lg:justify-between lg:gap-4 lg:rounded-xl lg:px-4 lg:py-3">
          <div className="min-w-0">
            <span className="block text-[15px] font-semibold lg:inline">{barTitle}</span>
            <span className="mt-0.5 block text-[13px] text-[#c9d0d8] lg:ml-2 lg:mt-0 lg:inline">{contact}</span>
          </div>
          <div className="mt-3 flex shrink-0 gap-2 lg:mt-0">
            <button type="button" onClick={() => setSendMode("email")} className="flex-1 rounded-full bg-[var(--doc-surface)] px-4 py-2.5 text-sm font-semibold text-[var(--doc-ink)] lg:flex-none lg:py-2">
              Email
            </button>
            <button type="button" onClick={() => setSendMode("text")} className="flex-1 rounded-full border border-[#4b5563] px-4 py-2.5 text-sm font-semibold lg:flex-none lg:py-2">
              Text
            </button>
          </div>
        </div>
      )}

      {/* Actions: a 2×2 grid on phones; in the header on desktop */}
      <div className="mb-2.5 grid grid-cols-2 gap-2 lg:hidden">
        {actions.map((a) => {
          const body = (
            <>
              <span className="block text-sm font-semibold">{a.label}</span>
              <span className="mt-px block truncate text-xs font-normal text-[var(--doc-muted)]">{a.sub}</span>
            </>
          );
          const cls = "rounded-xl border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 py-[11px] text-left disabled:opacity-50";
          return a.href ? (
            <Link key={a.key} href={a.href} className={cls}>{body}</Link>
          ) : (
            <button key={a.key} type="button" onClick={a.onClick} disabled={a.disabled} className={cls}>{body}</button>
          );
        })}
      </div>

      {manualLink && (
        <p className="mb-2.5 break-all rounded-xl bg-[var(--doc-notice)] px-3 py-2 text-[13px] text-[var(--doc-notice-text)]">
          Copy this link: <a href={manualLink} target="_blank" rel="noreferrer" className="underline">{manualLink}</a>
        </p>
      )}

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-5">
        {/* Facts: first on phones, right-hand panel on desktop */}
        <div className="lg:col-start-2 lg:row-start-1">
          <div className={`${SURFACE} mb-2.5 px-3.5`}>
            <div className={KV}><span className={K}>Status</span><StatusTag status={estimate.status} /></div>
            <div className={KV}><span className={K}>Property</span><span className={V}>{address ? address.split(",")[0] : "—"}</span></div>
            <div className={`${KV} lg:hidden`}><span className={K}>Type</span><span className={V}>{typeLabel}</span></div>
            <div className={`${KV} max-lg:hidden`}><span className={K}>Subtotal</span><span className={V}>{formatMoney(doc.subtotal)}</span></div>
            {estimate.markup !== 0 && <div className={`${KV} max-lg:hidden`}><span className={K}>Markup</span><span className={V}>{formatMoney(estimate.markup)}</span></div>}
            {estimate.discount !== 0 && <div className={`${KV} max-lg:hidden`}><span className={K}>Discount</span><span className={V}>−{formatMoney(estimate.discount)}</span></div>}
            {doc.tax !== 0 && <div className={`${KV} max-lg:hidden`}><span className={K}>Tax</span><span className={V}>{formatMoney(doc.tax)}</span></div>}
            <div className="flex justify-between py-3 text-lg font-bold tabular-nums max-lg:hidden"><span>Total</span><span>{formatMoney(estimate.total)}</span></div>
          </div>
        </div>

        {/* Scope */}
        <div className="lg:col-start-1 lg:row-start-1">
          <div className="mx-0.5 mb-1.5 mt-3 text-xs font-semibold uppercase tracking-[0.06em] text-[var(--doc-muted)] lg:hidden">Scope</div>
          {scope.length === 0 ? (
            <p className={`${SURFACE} mb-2.5 px-3.5 py-4 text-sm text-[var(--doc-muted)]`}>No scope lines yet.</p>
          ) : (
            <>
              <ul className={`${SURFACE} mb-2.5 px-3.5 lg:hidden`}>
                {scope.map((l) => (
                  <li key={`${l.source}-${l.id}`} className="flex justify-between gap-3 border-b border-[var(--doc-line)] py-2.5 text-sm last:border-0">
                    <div className="min-w-0">
                      <div>{l.areaName && l.source !== "area_repair_cost" ? `${l.areaName} — ${l.name}` : l.name}</div>
                      {scopeDetail(l) && <div className="text-[12.5px] text-[var(--doc-muted)]">{scopeDetail(l)}</div>}
                    </div>
                    <b className="shrink-0 font-semibold tabular-nums">{formatMoney(l.total)}</b>
                  </li>
                ))}
              </ul>
              <div className={`${SURFACE} hidden overflow-hidden lg:block`}>
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[var(--doc-line)] text-left text-xs text-[var(--doc-muted)]">
                      <th className="px-3.5 py-2.5 font-medium">Scope</th>
                      <th className="px-3.5 py-2.5 font-medium">Details</th>
                      <th className="px-3.5 py-2.5 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scope.map((l) => (
                      <tr key={`${l.source}-${l.id}`} className="border-b border-[var(--doc-line)] last:border-0">
                        <td className="px-3.5 py-[11px] font-semibold">{l.areaName && l.source !== "area_repair_cost" ? `${l.areaName} — ${l.name}` : l.name}</td>
                        <td className="px-3.5 py-[11px] text-[13px] text-[var(--doc-muted)]">{scopeDetail(l)}</td>
                        <td className="px-3.5 py-[11px] text-right font-medium tabular-nums">{formatMoney(l.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Totals on phones */}
        <div className={`${SURFACE} mb-2.5 px-3.5 lg:hidden`}>
          <div className={KV}><span className={K}>Subtotal</span><span className={V}>{formatMoney(doc.subtotal)}</span></div>
          {estimate.markup !== 0 && <div className={KV}><span className={K}>Markup</span><span className={V}>{formatMoney(estimate.markup)}</span></div>}
          {estimate.discount !== 0 && <div className={KV}><span className={K}>Discount</span><span className={V}>−{formatMoney(estimate.discount)}</span></div>}
          {doc.tax !== 0 && <div className={KV}><span className={K}>Tax</span><span className={V}>{formatMoney(doc.tax)}</span></div>}
          <div className="flex justify-between py-3 text-lg font-bold tabular-nums"><span>Total</span><span>{formatMoney(estimate.total)}</span></div>
        </div>
      </div>

      <SendSheet estimateId={sendMode ? estimate.id : null} mode={sendMode ?? "email"} onClose={() => setSendMode(null)} onSent={reload} />
    </div>
  );
}

export default function FieldEstimateRoute() {
  return (
    <RequirePermission resource="estimate" action="view">
      <FieldEstimatePage />
    </RequirePermission>
  );
}
