"use client";

/**
 * OSR Estimates: one estimate, everything the form holds, read-only.
 *
 * Phone, top to bottom: who/what, the dark "Ready to send?" bar (Email,
 * Text) while the estimate is a draft or waiting on the customer, the
 * four actions (Edit, Edit PDF, Share link, PDF), Details (status,
 * property, type, last email, signature), Job (project, scope overview),
 * Roof areas or Line items, Totals (with deposit and balance), Photos,
 * Notes. Desktop: actions in the header; Job, scope, photos and notes on
 * the left; Details and Totals in a sticky panel on the right.
 * Terms and conditions are deliberately not shown here.
 *
 * Every action reuses what the main app already has: the same form for
 * Edit, the same /api/estimates/[id]/editable-link for Edit PDF, the same
 * customer portal link for Share link, the same PDF route. All figures
 * come from the stored estimate and calculateDocumentTotal, the formula
 * the PDF uses.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useServices } from "@/components/providers/ServicesProvider";
import { calculateDocumentTotal } from "@/lib/services/financialCalculations";
import { agreedTotal, isTotalPendingApproval } from "@/lib/services/totalApproval";
import { formatMoney } from "@/lib/format";
import { formatPropertyAddress } from "@/lib/services/propertyService";
import { EMAIL_STATUS_DOT_LABEL, type EstimateEmailStatus } from "@/lib/email/emailTracking";
import type { ScopeLine } from "@/lib/services/estimateService";
import type { RoofingArea } from "@/lib/services/roofingAreaService";
import { SendSheet, type SendMode } from "@/components/field/SendSheet";
import { useEstimateContext, portalUrlFor } from "@/components/field/useEstimateContext";
import { useEstimateExtras, photoUrl } from "@/components/field/useEstimateExtras";
import { PhotoViewer } from "@/components/field/PhotoViewer";
import { useToast } from "@/components/field/Toast";
import { StatusTag } from "@/components/field/EstimateRows";
import { PILL_DARK, PILL_OUTLINE, SURFACE, SECTION_LABEL, ageMs, relativeLong } from "@/components/field/fieldUi";

const ROW = "flex items-baseline justify-between gap-4 border-b border-[var(--doc-line)]/70 py-3 text-sm last:border-0";
const K = "shrink-0 text-[13px] text-[var(--doc-muted)]";
const V = "min-w-0 text-right font-medium tabular-nums text-[var(--doc-ink)]";

const CATEGORY: Record<ScopeLine["category"], string> = { material: "Material", labor: "Labor", travel: "Travel", other: "Other" };

const EMAIL_TONE: Record<EstimateEmailStatus, string> = {
  sent: "text-[var(--doc-ink)]",
  delivered: "text-[#2F5D2A]",
  opened: "text-[#2F5D2A]",
  clicked: "text-[#2F5D2A]",
  bounced: "text-[var(--doc-danger)]",
  complained: "text-[var(--doc-danger)]",
  failed: "text-[var(--doc-danger)]",
};

const qtyText = (q: number, unit: string | null | undefined) => `${Number(q.toFixed(2))}${unit ? ` ${unit.toLowerCase()}` : ""}`;

function lineDetail(l: ScopeLine): string {
  const qty = l.quantity && l.quantity !== 1 ? `${qtyText(l.quantity, l.unit)} × ${formatMoney(l.unitPrice)}` : "";
  return [qty, l.description?.trim()].filter(Boolean).join(" · ");
}

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

function Section({ label, aside, children, className = "" }: { label: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`mb-5 ${className}`}>
      <div className="mb-2 flex items-baseline justify-between px-0.5">
        <h2 className={SECTION_LABEL}>{label}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Skeleton({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-lg bg-[var(--doc-line)]/50 ${className}`} />;
}

function PageSkeleton() {
  return (
    <div className="mx-auto max-w-[1180px] space-y-3">
      <Skeleton className="h-4 w-20" />
      <Skeleton className="h-3 w-40" />
      <Skeleton className="h-8 w-3/4" />
      <Skeleton className="h-28 w-full rounded-[14px]" />
      <Skeleton className="h-40 w-full rounded-[14px]" />
    </div>
  );
}

/** One roof area: title and total, its written fields, then its line items. */
function AreaBlock({ name, area, lines }: { name: string; area: RoofingArea | null; lines: ScopeLine[] }) {
  const total = lines.reduce((s, l) => s + l.total, 0);
  const fields: [string, string | null | undefined][] = area
    ? [
        ["Defect", area.defect],
        ["Location", area.location],
        ["Corrective action", area.correctiveAction],
        ["Materials", area.materialsIncluded],
        ["Quantity", area.quantity ? qtyText(area.quantity, area.quantityUnit) : null],
        ["Scope", area.scopeItems],
        ["Measurements", area.measurements],
        ["Inspection notes", area.inspectionNotes],
        ["Notes", area.notes],
      ]
    : [];
  const shown = fields.filter(([, v]) => v && String(v).trim());
  return (
    <div className="border-b border-[var(--doc-line)] px-4 py-4 last:border-0 lg:px-5">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-[15px] font-semibold">{name}</h3>
        <span className="text-[15px] font-semibold tabular-nums">{formatMoney(total)}</span>
      </div>
      {shown.length > 0 && (
        <dl className="mt-2.5 grid grid-cols-[112px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px] lg:grid-cols-[140px_minmax(0,1fr)]">
          {shown.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-[var(--doc-muted)]">{k}</dt>
              <dd className="whitespace-pre-line text-[var(--doc-ink)]">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {lines.length > 0 && (
        <ul className="mt-3 border-t border-[var(--doc-line)]/70">
          {lines.map((l) => (
            <LineRow key={`${l.source}-${l.id}`} line={l} compact />
          ))}
        </ul>
      )}
    </div>
  );
}

function LineRow({ line: l, compact = false }: { line: ScopeLine; compact?: boolean }) {
  const name = l.source === "area_repair_cost" ? "Estimated repair cost" : l.name || CATEGORY[l.category];
  return (
    <li className={`flex items-baseline justify-between gap-4 border-b border-[var(--doc-line)]/60 last:border-0 ${compact ? "py-2" : "px-4 py-3 lg:px-5"}`}>
      <div className="min-w-0">
        <div className={compact ? "text-[13.5px]" : "text-sm font-medium"}>
          <span className="text-[var(--doc-muted)]">{CATEGORY[l.category]} · </span>
          {name}
        </div>
        {lineDetail(l) && <div className="mt-0.5 text-[12.5px] text-[var(--doc-muted)]">{lineDetail(l)}</div>}
      </div>
      <span className={`shrink-0 tabular-nums ${compact ? "text-[13.5px]" : "text-sm font-medium"}`}>{formatMoney(l.total)}</span>
    </li>
  );
}

function FieldEstimatePage() {
  const params = useParams();
  const estimateId = params.id as string;
  const { estimateService, projectService, propertyService } = useServices();
  const { ctx, loading, error, reload } = useEstimateContext(estimateId);
  const estimate = ctx?.estimate;
  const extras = useEstimateExtras(estimate);
  const [scope, setScope] = useState<ScopeLine[] | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [projectName, setProjectName] = useState<string | null>(null);
  const [sendMode, setSendMode] = useState<SendMode | null>(null);
  const [editableUrl, setEditableUrl] = useState<string | null>(null);
  const [editableBusy, setEditableBusy] = useState(false);
  const [manualLink, setManualLink] = useState<string | null>(null);
  // Left by EstimateForm after saving a signed estimate: what happened to its invoice.
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  useEffect(() => {
    try {
      const key = `estimate-notice:${estimateId}`;
      const saved = sessionStorage.getItem(key);
      if (saved) {
        sessionStorage.removeItem(key);
        // One-time read of a note left by the previous page.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSaveNotice(saved);
      }
    } catch { /* storage blocked: no note */ }
  }, [estimateId]);
  const [viewer, setViewer] = useState<number | null>(null);
  const [compact, setCompact] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { show, toast } = useToast();

  useEffect(() => {
    if (!estimate) return;
    let cancelled = false;
    estimateService.getScopeLines(estimate.id, estimate.estimateType).then((s) => !cancelled && setScope(s)).catch(() => !cancelled && setScope([]));
    projectService
      .getById(estimate.projectId, true)
      .then((p) => {
        if (cancelled) return null;
        setProjectName(p?.name ?? null);
        // The estimate's own property wins; older estimates use the project's.
        const jobPropertyId = estimate.propertyId ?? p?.propertyId ?? null;
        return jobPropertyId ? propertyService.getById(jobPropertyId, true) : null;
      })
      .then((prop) => !cancelled && setAddress(prop ? formatPropertyAddress(prop) : null))
      .catch(() => {});
    return () => { cancelled = true; };
  }, [estimate, estimateService, projectService, propertyService]);

  // Compact top bar once the title scrolls away.
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setCompact(!e.isIntersecting), { rootMargin: "-8px 0px 0px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ctx]);

  // Roof areas: the written fields from estimate_areas, the money from the scope lines.
  const areaBlocks = useMemo(() => {
    if (!scope || estimate?.estimateType !== "roofing") return [];
    const byArea = new Map<string, ScopeLine[]>();
    for (const l of scope) if (l.areaId) byArea.set(l.areaId, [...(byArea.get(l.areaId) ?? []), l]);
    const areas = extras?.areas ?? [];
    const blocks = areas.map((a) => ({ id: a.id, name: a.areaName, area: a, lines: byArea.get(a.id) ?? [] }));
    for (const [id, lines] of byArea) if (!areas.some((a) => a.id === id)) blocks.push({ id, name: lines[0].areaName ?? "Roof area", area: null as unknown as RoofingArea, lines });
    return blocks;
  }, [scope, extras, estimate?.estimateType]);
  const looseLines = useMemo(() => (scope ?? []).filter((l) => estimate?.estimateType !== "roofing" || !l.areaId), [scope, estimate?.estimateType]);

  if (loading && !ctx) return <PageSkeleton />;
  if (!ctx || !estimate) return <p className="py-16 text-center text-sm text-[var(--doc-muted)]">{error ?? "Estimate not found."}</p>;

  const client = ctx.client;
  const portalUrl = portalUrlFor(ctx);
  const job = estimate.title?.trim() || "Estimate";
  const heading = client?.name ? `${client.name} — ${job}` : job;
  const meta = [estimate.estimateNumber, `Created ${relativeLong(estimate.createdAt)}`].filter(Boolean).join(" · ");
  const doc = calculateDocumentTotal(estimate.subtotal, estimate.markup, estimate.discount, estimate.taxRate);
  const deposit = estimate.depositAmount ?? 0;

  const awaiting = estimate.status === "draft" || estimate.status === "sent" || estimate.status === "viewed";
  const justSaved = ageMs(estimate.updatedAt) < 10 * 60_000;
  const barTitle = estimate.status === "draft" ? (justSaved ? "Saved. Ready to send?" : "Ready to send?") : "Sent. Send again?";
  const contact = client ? [client.name, client.email, client.phone].filter(Boolean).join(" · ") : "No customer on this estimate yet";

  const isRoofing = estimate.estimateType === "roofing";
  const areaCount = areaBlocks.length;
  const typeLabel = isRoofing
    ? `Roofing${areaCount ? ` · ${areaCount} area${areaCount === 1 ? "" : "s"}` : ""}`
    : `Standard · ${looseLines.length} item${looseLines.length === 1 ? "" : "s"}`;

  const lastEmail = extras?.emails[0] ?? null;
  const lastEmailWhen = lastEmail ? [lastEmail.clickedAt, lastEmail.openedAt, lastEmail.deliveredAt, lastEmail.sentAt].find(Boolean) ?? lastEmail.sentAt : null;
  const sig = estimate.signature;
  const photos = extras?.photos ?? [];
  const notes = extras?.notes ?? [];

  async function copyShareLink() {
    if (!portalUrl) return;
    try { await navigator.clipboard.writeText(portalUrl); show("Customer link copied"); setManualLink(null); }
    catch { setManualLink(portalUrl); }
  }

  async function editPdf() {
    if (!estimate || !ctx) return;
    if (editableUrl) { window.open(editableUrl, "_blank", "noopener"); return; }
    setEditableBusy(true);
    try {
      const res = await fetch(`/api/estimates/${estimate.id}/editable-link`, { method: "POST" });
      const body = await res.json();
      if (!res.ok || !body.path) throw new Error(body.error || "failed");
      const url = `${ctx.portalOrigin}${body.path}`;
      setEditableUrl(url);
      try { await navigator.clipboard.writeText(url); show("Editable PDF link copied. Tap again to open"); setManualLink(null); }
      catch { setManualLink(url); }
    } catch {
      show("Couldn't create the editable link");
    } finally {
      setEditableBusy(false);
    }
  }

  const openPdf = () => window.open(`/api/estimates/${estimate.id}/pdf`, "_blank");
  const editHref = `/field/estimates/${estimate.id}/edit`;

  const actions = [
    { key: "edit", label: "Edit", sub: "Change scope, prices", href: editHref },
    { key: "editpdf", label: "Edit PDF", sub: editableBusy ? "Creating link…" : editableUrl ? "Tap to open" : "Editable copy link", onClick: editPdf },
    { key: "share", label: "Share link", sub: portalUrl ? "Customer portal link" : "Save once to create", onClick: copyShareLink, disabled: !portalUrl },
    { key: "pdf", label: "PDF", sub: "Download / print", onClick: openPdf },
  ];
  const byKey = (k: string) => actions.find((a) => a.key === k)!;

  const details = (
    <div className={`${SURFACE} px-4 lg:px-5`}>
      <div className={ROW}><span className={K}>Status</span><StatusTag status={estimate.status} /></div>
      <div className={ROW}><span className={K}>Property</span><span className={V}>{address ? address.split(",")[0] : "—"}</span></div>
      <div className={ROW}><span className={K}>Type</span><span className={V}>{typeLabel}</span></div>
      <div className={ROW}>
        <span className={K}>Last email</span>
        <span className={V}>
          {!extras ? <Skeleton className="inline-block h-3.5 w-24 align-middle" /> : lastEmail ? (
            <>
              <span className={`font-semibold ${EMAIL_TONE[lastEmail.status]}`}>{EMAIL_STATUS_DOT_LABEL[lastEmail.status]}</span>
              <span className="font-normal text-[var(--doc-muted)]"> · {relativeLong(lastEmailWhen as string)}</span>
            </>
          ) : (
            <span className="font-normal text-[var(--doc-muted)]">Not emailed yet</span>
          )}
        </span>
      </div>
      <div className={`${ROW} items-center`}>
        <span className={K}>Signature</span>
        {sig ? (
          <span className="text-right">
            {sig.type === "draw" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={sig.value} alt="Customer signature" className="ml-auto h-9 max-w-[180px] object-contain" />
            ) : (
              <span className="block font-serif text-[20px] italic leading-tight">{sig.value}</span>
            )}
            <span className="mt-0.5 block border-t border-[var(--doc-line)] pt-0.5 text-[11.5px] text-[var(--doc-muted)]">Signed {fmtDateTime(sig.date)}</span>
          </span>
        ) : (
          <span className="text-[13px] text-[var(--doc-muted)]">Not signed yet</span>
        )}
      </div>
    </div>
  );

  const totals = (
    <div className={`${SURFACE} px-4 lg:px-5`}>
      <div className={ROW}><span className={K}>Subtotal</span><span className={V}>{formatMoney(doc.subtotal)}</span></div>
      {estimate.markup !== 0 && <div className={ROW}><span className={K}>Markup</span><span className={V}>{formatMoney(estimate.markup)}</span></div>}
      {estimate.discount !== 0 && <div className={ROW}><span className={K}>Discount</span><span className={V}>−{formatMoney(estimate.discount)}</span></div>}
      {doc.tax !== 0 && <div className={ROW}><span className={K}>Tax ({Number(estimate.taxRate.toFixed(3))}%)</span><span className={V}>{formatMoney(doc.tax)}</span></div>}
      <div className="flex items-baseline justify-between border-b border-[var(--doc-line)]/70 py-3.5 last:border-0">
        <span className="text-[15px] font-semibold">Total</span>
        <span className="text-[26px] font-semibold tabular-nums tracking-[-0.02em]">{formatMoney(estimate.total)}</span>
      </div>
      {isTotalPendingApproval(estimate) && (
        <div className={ROW}>
          <span className="text-[13px] font-medium text-[#8a5a07]">Awaiting customer approval</span>
          {agreedTotal(estimate) !== null && <span className="text-[13px] text-[var(--doc-muted)]">was {formatMoney(agreedTotal(estimate) as number)}</span>}
        </div>
      )}
      {deposit > 0 && (
        <>
          <div className={ROW}><span className={K}>Deposit</span><span className={V}>{formatMoney(deposit)}</span></div>
          <div className={ROW}><span className={K}>Balance after deposit</span><span className={V}>{formatMoney(Math.max(0, estimate.total - deposit))}</span></div>
        </>
      )}
    </div>
  );

  const jobSection = (projectName || estimate.description?.trim()) && (
    <Section label="Job">
      <div className={`${SURFACE} px-4 lg:px-5`}>
        {projectName && <div className={ROW}><span className={K}>Project</span><span className={V}>{projectName}</span></div>}
        {estimate.description?.trim() && (
          <div className="py-3">
            <div className="mb-1 text-[13px] text-[var(--doc-muted)]">Scope overview</div>
            <p className="whitespace-pre-line text-sm leading-relaxed">{estimate.description}</p>
          </div>
        )}
      </div>
    </Section>
  );

  const scopeSection =
    scope === null ? (
      <Section label={isRoofing ? "Roof areas" : "Line items"}><Skeleton className="h-40 w-full rounded-[14px]" /></Section>
    ) : areaBlocks.length === 0 && looseLines.length === 0 ? (
      <Section label={isRoofing ? "Roof areas" : "Line items"}>
        <p className={`${SURFACE} px-4 py-4 text-sm text-[var(--doc-muted)]`}>Nothing added yet.</p>
      </Section>
    ) : (
      <>
        {areaBlocks.length > 0 && (
          <Section label={`Roof areas · ${areaBlocks.length}`}>
            <div className={SURFACE}>
              {areaBlocks.map((b) => <AreaBlock key={b.id} name={b.name} area={b.area} lines={b.lines} />)}
            </div>
          </Section>
        )}
        {looseLines.length > 0 && (
          <Section label={isRoofing ? "Other items" : `Line items · ${looseLines.length}`}>
            <ul className={SURFACE}>{looseLines.map((l) => <LineRow key={`${l.source}-${l.id}`} line={l} />)}</ul>
          </Section>
        )}
      </>
    );

  const photosSection = photos.length > 0 && (
    <Section label={`Photos · ${photos.length}`} aside={<button type="button" onClick={() => setViewer(0)} className="text-[12.5px] font-semibold text-[var(--doc-accent-strong)]">See all</button>}>
      <div className={`${SURFACE} p-3`}>
        <div className="flex gap-2 overflow-x-auto [scrollbar-width:none]">
          {photos.map((p, i) => (
            <button key={p.id} type="button" onClick={() => setViewer(i)} className="relative size-[92px] shrink-0 overflow-hidden rounded-[10px] bg-[var(--doc-tint)] lg:h-[96px] lg:w-[128px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(p)} alt="" loading="lazy" className="size-full object-cover" />
              <span className="absolute bottom-1.5 left-1.5 rounded-[5px] bg-black/55 px-1.5 py-0.5 text-[10.5px] font-semibold text-white">
                {p.photoType === "before" ? "Before" : "After"}
              </span>
            </button>
          ))}
        </div>
      </div>
    </Section>
  );

  const notesSection = notes.length > 0 && (
    <Section label={`Notes · ${notes.length}`}>
      <ul className={`${SURFACE} px-4 lg:px-5`}>
        {notes.map((n) => (
          <li key={n.id} className="border-b border-[var(--doc-line)]/70 py-3 last:border-0">
            <p className="whitespace-pre-line text-sm leading-relaxed">{n.body}</p>
            <p className="mt-1 text-xs text-[var(--doc-muted)]">{n.authorName || "Team member"} · {relativeLong(n.createdAt)}</p>
          </li>
        ))}
      </ul>
    </Section>
  );

  return (
    <div className="mx-auto max-w-[1180px] text-[var(--doc-ink)]">
      {/* Compact bar once the title has scrolled off */}
      <div
        aria-hidden={!compact}
        className={`fixed inset-x-0 top-0 z-30 border-b border-[var(--doc-line)] bg-[var(--doc-page)]/95 pt-[env(safe-area-inset-top)] backdrop-blur transition-opacity duration-150 lg:left-[200px] ${compact ? "opacity-100" : "pointer-events-none opacity-0"}`}
      >
        <div className="mx-auto flex h-12 max-w-[1180px] items-center gap-3 px-4 lg:px-7">
          <Link href="/field" className="tap-area text-sm font-semibold text-[var(--doc-accent-strong)]" tabIndex={compact ? 0 : -1}>‹</Link>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{heading}</span>
          <span className="text-sm font-semibold tabular-nums">{formatMoney(estimate.total)}</span>
        </div>
      </div>

      <Link href="/field" className="tap-area mb-2 inline-flex min-h-8 items-center text-sm font-semibold text-[var(--doc-accent-strong)]">
        ‹ Active<span className="hidden lg:inline">&nbsp;estimates</span>
      </Link>

      <div className="mb-3 flex items-end justify-between gap-4 lg:mb-4">
        <div className="min-w-0">
          <div className="text-[12.5px] tabular-nums text-[var(--doc-muted)]">{meta}</div>
          <h1 ref={titleRef} className="mt-0.5 text-[24px] font-bold leading-[1.15] tracking-[-0.02em] lg:text-[28px]">{heading}</h1>
        </div>
        <div className="hidden shrink-0 gap-2 lg:flex">
          {["share", "editpdf", "pdf"].map((k) => {
            const a = byKey(k);
            return (
              <button key={k} type="button" onClick={a.onClick} disabled={a.disabled} title={a.sub} className={`${PILL_OUTLINE} min-h-10 px-4 text-sm`}>
                {k === "editpdf" && editableBusy ? "Creating…" : a.label}
              </button>
            );
          })}
          <Link href={editHref} className={`${PILL_DARK} min-h-10 px-5 text-sm`}>Edit</Link>
        </div>
      </div>

      {awaiting && (
        <div className="mb-3 rounded-[14px] bg-[var(--doc-ink)] p-4 text-[var(--doc-surface)] lg:mb-5 lg:flex lg:items-center lg:justify-between lg:gap-4 lg:rounded-xl lg:px-5 lg:py-3">
          <div className="min-w-0">
            <span className="block text-[15px] font-semibold lg:inline">{barTitle}</span>
            <span className="mt-0.5 block text-[13px] text-[#c9d0d8] lg:ml-2 lg:mt-0 lg:inline">{contact}</span>
          </div>
          <div className="mt-3 flex shrink-0 gap-2 lg:mt-0">
            <button type="button" onClick={() => setSendMode("email")} className="min-h-11 flex-1 rounded-full bg-[var(--doc-surface)] px-5 text-sm font-semibold text-[var(--doc-ink)] lg:min-h-9 lg:flex-none">
              Email
            </button>
            <button type="button" onClick={() => setSendMode("text")} className="min-h-11 flex-1 rounded-full border border-[#4b5563] px-5 text-sm font-semibold lg:min-h-9 lg:flex-none">
              Text
            </button>
          </div>
        </div>
      )}

      {/* Actions: 2×2 on phones; in the header on desktop */}
      <div className="mb-5 grid grid-cols-2 gap-2 lg:hidden">
        {actions.map((a) => {
          const body = (
            <>
              <span className="block text-sm font-semibold">{a.label}</span>
              <span className="mt-px block truncate text-xs font-normal text-[var(--doc-muted)]">{a.sub}</span>
            </>
          );
          const cls = `${SURFACE} min-h-[56px] px-3.5 py-2.5 text-left active:bg-[var(--doc-tint)] disabled:opacity-50`;
          return a.href ? (
            <Link key={a.key} href={a.href} className={cls}>{body}</Link>
          ) : (
            <button key={a.key} type="button" onClick={a.onClick} disabled={a.disabled} className={cls}>{body}</button>
          );
        })}
      </div>

      {saveNotice && (
        <p role="status" className="mb-4 rounded-xl bg-[var(--doc-notice)] px-3.5 py-2.5 text-[13px] text-[var(--doc-notice-text)]">
          {saveNotice}
        </p>
      )}

      {manualLink && (
        <p className="mb-4 break-all rounded-xl bg-[var(--doc-notice)] px-3.5 py-2.5 text-[13px] text-[var(--doc-notice-text)]">
          Copy this link: <a href={manualLink} target="_blank" rel="noreferrer" className="underline">{manualLink}</a>
        </p>
      )}

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6">
        {/* Right on desktop: details + totals, sticky */}
        <aside className="lg:sticky lg:top-6 lg:col-start-2 lg:row-start-1">
          <Section label="Details">{details}</Section>
          <div className="hidden lg:block"><Section label="Totals">{totals}</Section></div>
        </aside>

        <div className="lg:col-start-1 lg:row-start-1">
          {jobSection}
          {scopeSection}
          <div className="lg:hidden"><Section label="Totals">{totals}</Section></div>
          {photosSection}
          {notesSection}
        </div>
      </div>

      <PhotoViewer photos={photos} start={viewer} onClose={() => setViewer(null)} />
      <SendSheet estimateId={sendMode ? estimate.id : null} mode={sendMode ?? "email"} onClose={() => setSendMode(null)} onSent={reload} />
      {toast}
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
