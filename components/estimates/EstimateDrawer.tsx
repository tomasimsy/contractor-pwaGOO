"use client";

/**
 * Quick review of one estimate, over the Estimates list. For triage: read it,
 * leave a note, deal with the customer (email, text, sign), create a missing
 * invoice, step to the next one. Pricing, payments and deleting stay on the
 * full page.
 *
 * READING CHANGES NOTHING: opening an estimate here never calls
 * EstimateService.getById, which rewrites a stale total. Stepping through a
 * list must not change the estimates in it.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { SkeletonLines } from "@/components/ui/Skeleton";
import { Button, buttonClass } from "@/components/ui/Button";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { EmailCustomerModal } from "@/components/estimates/EmailCustomerModal";
import { EstimateCustomerPanel, type SignatureNotice } from "@/components/estimates/EstimateCustomerPanel";
import { EstimateInvoicePrompt } from "@/components/estimates/EstimateInvoicePrompt";
import { EstimateNotesPanel } from "@/components/estimates/EstimateNotesPanel";
import { EstimateScopeLines } from "@/components/estimates/EstimateScopeLines";
import { EstimateTotals } from "@/components/estimates/EstimateTotals";
import { RoofAreaSummaryCard } from "@/components/estimates/RoofAreaSummaryCard";
import { shownStatus, statusNote, statusWord } from "@/components/estimates/estimateStatus";
import { formatPaymentMethod } from "@/components/payments/paymentMethods";
import { getCompanyProfileById } from "@/lib/company";
import { DEFAULT_ORIGIN, resolvePortalOrigin } from "@/lib/portalDomain";
import { markEstimateSent } from "@/lib/services/estimateWorkflow";
import { listEmailsForEstimate } from "@/lib/email/emailTracking";
import { estimateMessages } from "@/lib/email/estimateMessage";
import { formatMoney } from "@/lib/format";
import { displayDate, displayDateTime } from "@/lib/formatDate";
import { estimateHref } from "@/lib/estimateListUrl";
import { calculateRevisedEstimateTotal } from "@/lib/services/financialCalculations";
import { agreedTotal, isTotalPendingApproval } from "@/lib/services/totalApproval";
import { lineItemsToScopeLines, type Estimate, type EstimateFacts, type ScopeLine } from "@/lib/services/estimateService";
import { formatPropertyAddress, type Property } from "@/lib/services/propertyService";
import { supabase } from "@/lib/supabase/client";
import type { AuditLogEntry } from "@/lib/services";
import type { ChangeOrder } from "@/lib/services/changeOrderService";
import type { Client } from "@/lib/services/clientService";
import type { CustomerPayment } from "@/lib/services/paymentService";
import type { Invoice } from "@/lib/services/invoiceService";
import type { Project } from "@/lib/services/projectService";
import type { RoofingArea } from "@/lib/services/roofingAreaService";

const TABS = [
  { key: "overview", label: "Overview", more: "" },
  { key: "customer", label: "Customer", more: "" },
  { key: "scope", label: "Scope", more: "" },
  { key: "notes", label: "Notes", more: " & Activity" },
  { key: "payments", label: "Payments", more: " & Docs" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

interface Loaded {
  estimate: Estimate;
  facts: EstimateFacts;
  client: Client | null;
  project: Project | null;
  property: Property | null;
  changeOrders: ChangeOrder[];
  lines: ScopeLine[];
  areas: RoofingArea[];
}

const NO_FACTS: EstimateFacts = { emailed: false, invoiced: false };

type Load<T> = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; data: T };

/** Runs `read` once when the component mounts. The caller keys the component by
 * estimate, so a new estimate starts clean instead of showing the last one's data.
 * Raising `version` reads again, keeping what is showing until the answer arrives. */
function useLoad<T>(read: () => Promise<T>, version = 0): Load<T> {
  const [load, setLoad] = useState<Load<T>>({ state: "loading" });
  const first = useRef(read);
  useEffect(() => {
    let cancelled = false;
    first
      .current()
      .then((data) => !cancelled && setLoad({ state: "ready", data }))
      .catch((err) => !cancelled && setLoad({ state: "error", message: err instanceof Error ? err.message : "Could not load this." }));
    return () => {
      cancelled = true;
    };
  }, [version]);
  return load;
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="border-b border-[var(--doc-line)] px-4 py-4 last:border-b-0 sm:px-5">
      {title && <h3 className="mb-2 text-sm font-semibold">{title}</h3>}
      {children}
    </section>
  );
}

function ErrorLine({ message }: { message: string }) {
  return <p className="rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger">{message}</p>;
}

const MUTED = "text-[var(--doc-muted)]";
/* Finger-sized below desktop. */
const LINK = "flex min-h-6 w-fit items-center font-medium text-[var(--doc-ink)] hover:underline max-lg:min-h-11";

function Overview({ estimate, facts, client, project, property, changeOrders, lines, areas }: Loaded) {
  const revised = calculateRevisedEstimateTotal(estimate.total, changeOrders);
  const agreed = agreedTotal(estimate);
  const next = statusNote({ ...estimate, ...facts });
  const address = property ? formatPropertyAddress(property) : client?.address?.replace(/\s*\n\s*/g, ", ");
  return (
    <>
      <Section>
        <div className="flex items-baseline justify-between gap-3">
          <span className={`text-[13px] ${MUTED}`}>Total</span>
          <span className="text-[22px] font-semibold leading-tight tabular-nums">{formatMoney(estimate.total)}</span>
        </div>
        {next && <p className={`text-[13px] ${MUTED}`}>{next}</p>}
        {estimate.jobCompletedAt && <p className="text-[13px] font-medium text-success">Job complete {displayDate(estimate.jobCompletedAt)}</p>}
        {isTotalPendingApproval(estimate) && (
          <p className="mt-2 rounded-lg bg-[var(--doc-notice)] px-3 py-2 text-[13px] text-[var(--doc-notice-text)]">
            New total is waiting for the customer to approve{agreed !== null ? `. They signed for ${formatMoney(agreed)}` : ""}.
          </p>
        )}
        {revised !== estimate.total && (
          <p className="mt-1 flex justify-between gap-3 text-[13px]">
            <span className={MUTED}>With approved change orders</span>
            <span className="font-semibold tabular-nums">{formatMoney(revised)}</span>
          </p>
        )}
      </Section>

      <Section>
        <dl className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-[13px] [&_dd]:min-w-0 [&_dd]:break-words [&_dt]:text-[var(--doc-muted)]">
          <dt>Client</dt>
          <dd>{client ? <Link href={`/clients/${client.id}`} className={`capitalize ${LINK}`}>{client.name}</Link> : "No client"}</dd>
          {client?.phone && (
            <>
              <dt>Phone</dt>
              <dd><a href={`tel:${client.phone}`} className={LINK}>{client.phone}</a></dd>
            </>
          )}
          <dt>Job</dt>
          <dd>{project ? <Link href={`/projects/${project.id}`} className={`capitalize ${LINK}`}>{project.name}</Link> : "No project"}</dd>
          {address && (
            <>
              <dt>{property ? "Property" : "Address"}</dt>
              <dd>{address}</dd>
            </>
          )}
          <dt>Created</dt>
          <dd>{displayDate(estimate.createdAt)}</dd>
          <dt>Updated</dt>
          <dd>{displayDate(estimate.updatedAt)}</dd>
        </dl>
      </Section>

      {areas.length > 0 && (
        <Section title="Roof areas">
          <ul className="space-y-1.5 text-[13px]">
            {areas.map((area) => {
              const cost = lines.filter((l) => l.areaId === area.id).reduce((sum, l) => sum + l.total, 0) || area.areaTotal;
              return (
                <li key={area.id} className="flex justify-between gap-3">
                  <span className="min-w-0 break-words">{area.areaName}</span>
                  <span className="shrink-0 font-medium tabular-nums">{cost ? formatMoney(cost) : "—"}</span>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {estimate.description && (
        <Section title="Description">
          <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">{estimate.description}</p>
        </Section>
      )}
    </>
  );
}

function Scope({ estimate, changeOrders, lines, areas }: Loaded) {
  return (
    <Section>
      {areas.length > 0 ? (
        <div className="-mx-4 -mt-4 border-b border-[var(--doc-line)] sm:-mx-5">
          {areas.map((area, i) => {
            const items = lines.filter((l) => l.areaId === area.id && l.source === "area_line_item");
            return <RoofAreaSummaryCard key={area.id} area={area} index={i} items={items} areaSubtotal={items.reduce((sum, l) => sum + l.total, 0)} />;
          })}
        </div>
      ) : lines.length > 0 ? (
        <EstimateScopeLines lines={lines} compact />
      ) : (
        <p className={`text-[13px] ${MUTED}`}>Nothing priced yet. Edit the estimate to add {estimate.estimateType === "roofing" ? "roof areas" : "line items"}.</p>
      )}
      <EstimateTotals estimate={estimate} changeOrders={changeOrders} />
    </Section>
  );
}

function NotesAndActivity({ estimate }: { estimate: Estimate }) {
  const { auditService } = useServices();
  const { profile, user } = useAuth();
  const activity = useLoad<AuditLogEntry[]>(() => auditService.getHistory(estimate.companyId, "estimates", estimate.id));
  return (
    <>
      <Section title="Notes">
        <EstimateNotesPanel
          companyId={estimate.companyId}
          estimateId={estimate.id}
          currentUserId={profile?.userId ?? null}
          currentUserLabel={profile?.fullName || user?.email || null}
        />
      </Section>
      <Section title="Activity">
        {activity.state === "loading" ? (
          <SkeletonLines rows={3} />
        ) : activity.state === "error" ? (
          <ErrorLine message={activity.message} />
        ) : activity.data.length === 0 ? (
          <p className={`text-[13px] ${MUTED}`}>No activity yet.</p>
        ) : (
          <ol className="space-y-1.5 text-[13px]">
            {activity.data.map((entry) => (
              <li key={entry.id} className="flex justify-between gap-3">
                <span className="first-letter:uppercase">{entry.action.replace(/_/g, " ")}</span>
                <span className={`shrink-0 tabular-nums ${MUTED}`}>{displayDateTime(entry.occurredAt)}</span>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </>
  );
}

interface Billing {
  invoices: Invoice[];
  payments: Record<string, CustomerPayment[]>;
  summaries: Record<string, { totalPaid: number; remainingBalance: number }>;
}

function PaymentsAndDocs({ estimate, onInvoiced }: { estimate: Estimate; onInvoiced: () => void }) {
  const { invoiceService, paymentService } = useServices();
  const [version, setVersion] = useState(0);
  const billing = useLoad<Billing>(async () => {
    const invoices = (await invoiceService.listForProject(estimate.projectId)).filter((inv) => inv.estimateId === estimate.id);
    const [payments, summaries] = await Promise.all([
      paymentService.listForInvoices(invoices.map((inv) => inv.id)),
      paymentService.getSummariesForInvoices(invoices.map((inv) => ({ id: inv.id, total: inv.total }))),
    ]);
    return { invoices, payments, summaries };
  }, version);
  return (
    <>
      <Section title="Invoices and payments">
        {billing.state === "loading" ? (
          <SkeletonLines rows={3} />
        ) : billing.state === "error" ? (
          <ErrorLine message={billing.message} />
        ) : (
          <EstimateInvoicePrompt
            estimate={estimate}
            invoices={billing.data.invoices}
            onCreated={() => {
              setVersion((v) => v + 1);
              onInvoiced();
            }}
          />
        )}
        {billing.state === "ready" && billing.data.invoices.length > 0 && (
          <div className="space-y-4">
            {billing.data.invoices.map((inv) => {
              const summary = billing.data.summaries[inv.id];
              return (
                <div key={inv.id} className="text-[13px]">
                  <div className="flex items-center justify-between gap-3 font-semibold">
                    <Link href={`/invoices/${inv.id}`} className="min-w-0 truncate leading-6 hover:underline max-lg:leading-[44px]">
                      {inv.invoiceNumber} <span className={`font-normal capitalize ${MUTED}`}>{inv.status.replace(/_/g, " ")}</span>
                    </Link>
                    <span className="shrink-0 tabular-nums">{formatMoney(inv.total)}</span>
                  </div>
                  <ul className={`mt-1 space-y-1 ${MUTED}`}>
                    {(billing.data.payments[inv.id] ?? []).map((p) => (
                      <li key={p.id} className="flex justify-between gap-3">
                        <span>{displayDate(p.paymentDate)} · {formatPaymentMethod(p.method)}</span>
                        <span className="shrink-0 tabular-nums">{formatMoney(p.amount)}</span>
                      </li>
                    ))}
                  </ul>
                  {summary && (
                    <div className="mt-1 flex justify-between gap-3 border-t border-[var(--doc-line)] pt-1">
                      <span>Balance</span>
                      <span className="font-semibold tabular-nums">{formatMoney(summary.remainingBalance)}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>
      <Section title="Documents">
        <a href={`/api/estimates/${estimate.id}/pdf`} target="_blank" rel="noopener" className={buttonClass("secondary")}>
          Open estimate PDF
        </a>
      </Section>
    </>
  );
}

/** The full page's Customer panel. */
function Customer({ estimate, facts, client, emailsSent, onEmail, onChanged }: Loaded & { emailsSent: number; onEmail: () => void; onChanged: () => void }) {
  const { estimateService, estimateWorkflow } = useServices();
  const origin = useLoad(() => resolvePortalOrigin(supabase, estimate.profileId));
  const [signing, setSigning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<SignatureNotice | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  // The button that was tapped is often gone by then, so keyboard focus moves to the result.
  const messageRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (message) messageRef.current?.focus();
  }, [message]);

  async function sign(signature: NonNullable<Estimate["signature"]>) {
    setMessage(null);
    try {
      const result = await (estimate.signature ? estimateWorkflow.resignEstimate : estimateWorkflow.signEstimate)(estimate.id, signature);
      // Even a refusal can have removed the old signature first.
      if (result.estimate) onChanged();
      if (!result.ok) return { ok: false, message: result.message ?? "Failed to save signature." };
      setSigning(false);
      setMessage({ ok: true, text: result.message ?? "Signed." });
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Failed to save signature." };
    }
  }

  async function removeSignature() {
    setNotice(null);
    setMessage(null);
    setBusy(true);
    try {
      const result = await estimateWorkflow.unsignEstimate(estimate.id);
      if (!result.ok) return setNotice({ tone: "error", message: result.message ?? "Failed to remove signature." });
      onChanged();
      setNotice({ tone: "success", message: "Signature removed. This estimate is back to draft and can be signed again." });
    } catch (err) {
      setNotice({ tone: "error", message: err instanceof Error ? err.message : "Failed to remove signature." });
    } finally {
      setBusy(false);
    }
  }

  async function markSent() {
    setMessage(null);
    try {
      await markEstimateSent(estimateService, estimate.id);
      onChanged();
      setMessage({ ok: true, text: "Marked as sent. It is now under Waiting." });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Failed to update the estimate." });
    }
  }

  // The link must carry the right brand's address, so it waits for it.
  if (origin.state === "loading") return <Section><SkeletonLines rows={4} /></Section>;
  return (
    <div className="divide-y divide-[var(--doc-line)] px-4 *:py-4 sm:px-5">
      {message && <p ref={messageRef} tabIndex={-1} role={message.ok ? "status" : "alert"} className={`text-[13px] font-medium outline-none ${message.ok ? "text-success" : "text-danger"}`}>{message.text}</p>}
      <EstimateCustomerPanel
        estimate={estimate}
        client={client}
        portalOrigin={origin.state === "ready" ? origin.data : DEFAULT_ORIGIN}
        canMarkSent={shownStatus({ ...estimate, ...facts }) === "draft"}
        emailsKey={emailsSent}
        signing={signing}
        onSigningChange={(open) => {
          setNotice(null);
          setMessage(null);
          setSigning(open);
        }}
        signatureBusy={busy}
        signatureNotice={notice}
        // Not read here: the workflow itself refuses once a payment is recorded.
        paid={false}
        onSign={sign}
        onRemoveSignature={removeSignature}
        onEmail={onEmail}
        onMarkSent={markSent}
      />
    </div>
  );
}

/** The full page's "Email customer", opened here. What only the email needs is
 * read when it opens, not for every estimate someone steps through. */
function EmailFromDrawer({ estimate: shown, facts, client, property, changeOrders, lines, areas, onSent, onClose }: Loaded & { onSent: () => void; onClose: () => void }) {
  const { companyService, estimateService } = useServices();
  const load = useLoad(async () => {
    const [fresh, company, profile, emails] = await Promise.all([
      // Unlike reading the drawer, this corrects a stale total first, so the
      // message and the attached PDF can't name different prices.
      estimateService.getById(shown.id),
      companyService.getByCompanyId(shown.companyId, shown.profileId),
      getCompanyProfileById(supabase, shown.profileId).catch(() => null),
      listEmailsForEstimate(supabase, shown.id),
    ]);
    if (!fresh) throw new Error("Estimate not found. It may have been deleted.");
    return { fresh, company, emails, template: profile?.emailMessageTemplate ?? null };
  });
  const extra = load.state === "ready" ? load.data : null;
  const estimate = extra?.fresh ?? shown;
  const companyName = extra?.company?.company_name ?? "Your Company";
  return (
    <EmailCustomerModal
      open
      onClose={onClose}
      onSent={onSent}
      estimateId={estimate.id}
      clientName={client?.name ?? ""}
      clientEmail={client?.email ?? null}
      companyName={companyName}
      fromEmail={extra?.company?.company_email ?? null}
      hasPortalLink={!!estimate.customerToken}
      loadError={load.state === "error" ? load.message : null}
      messages={
        extra && estimateMessages({
          estimate,
          invoiced: facts.invoiced,
          clientName: client?.name ?? null,
          companyName,
          address: property ? formatPropertyAddress(property) : client?.address ?? null,
          lines,
          areas,
          changeOrders,
          emails: extra.emails,
          template: extra.template,
        })
      }
    />
  );
}

/** Everything under the tabs for one estimate. Keyed by estimate id. */
function DrawerBody({ estimateId, tab, emailing, onEmail, onEmailed, onEmailClose, onChanged, onInvoiced }: {
  estimateId: string;
  tab: TabKey;
  emailing: boolean;
  onEmail: () => void;
  onEmailed: () => void;
  onEmailClose: () => void;
  /** Signed, unsigned or marked as sent. */
  onChanged: () => void;
  onInvoiced: () => void;
}) {
  const { estimateService, clientService, projectService, propertyService, changeOrderService, roofingAreaService } = useServices();
  // Creating an invoice re-prices a stale estimate, so its total can change too.
  const [version, setVersion] = useState(0);
  const [emailsSent, setEmailsSent] = useState(0);
  const load = useLoad<Loaded>(async () => {
    const [estimate] = await estimateService.listByIds([estimateId]);
    if (!estimate) throw new Error("Estimate not found. It may have been deleted.");
    const roofing = estimate.estimateType === "roofing";
    // Deleted clients and projects still show, as on the full page.
    const [client, project, changeOrders, lines, areas, facts] = await Promise.all([
      estimate.clientId ? clientService.getById(estimate.clientId, true) : null,
      estimate.projectId ? projectService.getById(estimate.projectId, true) : null,
      changeOrderService.listForEstimate(estimateId),
      roofing
        ? estimateService.getScopeLines(estimateId, "roofing")
        : estimateService.listLineItemsForEstimates([estimateId]).then((m) => lineItemsToScopeLines(m.get(estimateId) ?? [])),
      roofing ? roofingAreaService.listForEstimate(estimateId, true) : [],
      estimateService.factsFor([estimateId]),
    ]);
    const propertyId = estimate.propertyId ?? project?.propertyId ?? null;
    const property = propertyId ? await propertyService.getById(propertyId, true).catch(() => null) : null;
    return { estimate, facts: facts.get(estimateId) ?? NO_FACTS, client, project, property, changeOrders, lines, areas };
  }, version);

  // A tab stays mounted once opened, so going back to it is instant.
  const [opened, setOpened] = useState<TabKey[]>([tab]);
  if (!opened.includes(tab)) setOpened([...opened, tab]);

  if (load.state === "loading") return <Section><SkeletonLines rows={6} /></Section>;
  if (load.state === "error") return <Section><ErrorLine message={load.message} /></Section>;

  const panels: Record<TabKey, ReactNode> = {
    overview: <Overview {...load.data} />,
    customer: (
      <Customer
        {...load.data}
        emailsSent={emailsSent}
        onEmail={onEmail}
        onChanged={() => {
          setVersion((v) => v + 1);
          onChanged();
        }}
      />
    ),
    scope: <Scope {...load.data} />,
    notes: <NotesAndActivity estimate={load.data.estimate} />,
    payments: (
      <PaymentsAndDocs
        estimate={load.data.estimate}
        onInvoiced={() => {
          setVersion((v) => v + 1);
          onInvoiced();
        }}
      />
    ),
  };
  return (
    <>
      {opened.map((key) => (
        <div key={key} role="tabpanel" id={`estimate-panel-${key}`} aria-labelledby={`estimate-tab-${key}`} hidden={key !== tab}>
          {panels[key]}
        </div>
      ))}
      {emailing && (
        <EmailFromDrawer
          {...load.data}
          onClose={onEmailClose}
          onSent={() => {
            setVersion((v) => v + 1);
            setEmailsSent((n) => n + 1);
            onEmailed();
          }}
        />
      )}
    </>
  );
}

/** What the header shows. The list row has it, so it is there before anything loads. */
export type DrawerRow = Pick<Estimate, "id" | "estimateNumber" | "title" | "status" | "estimateType" | "updatedAt" | "closedOutAt" | "closedOutReason" | "jobCompletedAt"> & EstimateFacts & { clientName: string | null };

export function EstimateDrawer({
  estimateId,
  row,
  position,
  onPrev,
  onNext,
  onInvoiced,
  onEmailed,
  onChanged,
  onClose,
}: {
  estimateId: string;
  /** Null when the estimate is not on the page of the list that is showing. */
  row: DrawerRow | null;
  /** "3 of 24", or null when it is not in the list. */
  position: string | null;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  /** An invoice was created, which moves an approved estimate to Invoiced. */
  onInvoiced: (estimateId: string) => void;
  /** The customer was emailed, which marks a draft as sent. */
  onEmailed: (estimateId: string) => void;
  /** Signed, unsigned or marked as sent: its status and invoice may differ now. */
  onChanged: (estimateId: string) => void;
  onClose: () => void;
}) {
  const { estimateService, clientService } = useServices();
  const [tab, setTab] = useState<TabKey>("overview");
  // The estimate the email is open for, so stepping to another closes it.
  const [emailingId, setEmailingId] = useState<string | null>(null);

  // Opened from a link to an estimate that is not in the current list.
  const [fetched, setFetched] = useState<DrawerRow | null>(null);
  const missing = !row && fetched?.id !== estimateId;
  useEffect(() => {
    if (!missing) return;
    let cancelled = false;
    estimateService
      .listByIds([estimateId])
      .then(async ([e]) => {
        const [client, facts] = await Promise.all([
          e?.clientId ? clientService.getById(e.clientId, true) : null,
          estimateService.factsFor([estimateId]),
        ]);
        if (e && !cancelled) setFetched({ ...e, clientName: client?.name ?? null, ...(facts.get(estimateId) ?? NO_FACTS) });
      })
      .catch(() => {}); // the body below reports it
    return () => {
      cancelled = true;
    };
  }, [missing, estimateId, estimateService, clientService]);

  const head = row ?? (fetched?.id === estimateId ? fetched : null);
  const href = head ? estimateHref(head) : null;
  const status = head && statusWord(head);
  const number = head ? head.estimateNumber ?? head.id.slice(0, 8) : "";

  function onTabKey(e: KeyboardEvent) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TABS[(TABS.findIndex((t) => t.key === tab) + step + TABS.length) % TABS.length].key;
    setTab(next);
    document.getElementById(`estimate-tab-${next}`)?.focus();
  }

  const iconButton = buttonClass("secondary", "size-11 px-0 lg:size-[34px]");
  return (
    <Drawer
      onClose={onClose}
      label={head ? `Estimate ${number}` : "Estimate"}
      header={
        <div className="px-4 pt-2 sm:px-5 sm:pt-3">
          <div className="flex items-center gap-2">
            <div className="flex min-w-0 flex-1 items-baseline gap-2 text-[15px] font-semibold">
              <span className="truncate">{number}</span>
              {status && <span className={`shrink-0 text-[13px] ${status.text}`}>{status.label}</span>}
            </div>
            {href && <Link href={href} className={buttonClass("secondary", "hidden sm:inline-flex")}>Open full page</Link>}
            <button type="button" onClick={onPrev ?? undefined} disabled={!onPrev} aria-label="Previous estimate" className={iconButton}>
              <ChevronLeft className="size-4" />
            </button>
            <button type="button" onClick={onNext ?? undefined} disabled={!onNext} aria-label="Next estimate" className={iconButton}>
              <ChevronRight className="size-4" />
            </button>
            <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-[var(--doc-muted)] hover:bg-[var(--doc-tint)] hover:text-[var(--doc-ink)] lg:size-[34px]">
              <X className="size-4" />
            </button>
          </div>
          <div aria-live="polite" className="mt-1 min-h-[42px]">
            {head && (
              <>
                <h2 className="line-clamp-2 text-base font-semibold capitalize leading-snug" title={head.title ?? undefined}>{head.title?.trim() || "No Title"}</h2>
                <p className={`truncate text-[13px] ${MUTED}`}>
                  <span className="capitalize">{head.clientName ?? "No client"}</span>
                  {position && ` · ${position} in this list`}
                </p>
              </>
            )}
          </div>
          <div role="tablist" aria-label="Estimate details" onKeyDown={onTabKey} className="mt-1 flex justify-between sm:justify-start sm:gap-5">
            {TABS.map((t) => (
              <button
                key={t.key}
                id={`estimate-tab-${t.key}`}
                type="button"
                role="tab"
                aria-selected={t.key === tab}
                aria-controls={t.key === tab ? `estimate-panel-${t.key}` : undefined}
                tabIndex={t.key === tab ? 0 : -1}
                onClick={() => setTab(t.key)}
                className={`-mb-px shrink-0 border-b-2 py-2 text-[13px] font-medium transition-colors ${
                  t.key === tab ? "border-primary text-[var(--doc-ink)]" : "border-transparent text-[var(--doc-muted)] hover:text-[var(--doc-ink)]"
                }`}
              >
                {t.label}<span className="hidden sm:inline">{t.more}</span>
              </button>
            ))}
          </div>
        </div>
      }
      footer={
        href && (
          <div className="flex gap-2 px-4 py-2.5 sm:justify-end sm:px-5">
            <Link href={href} className={buttonClass("secondary", "sm:hidden")}>Full page</Link>
            <Link href={`${href}/edit`} className={buttonClass("secondary")}><span className="sm:hidden">Edit</span><span className="max-sm:hidden">Edit estimate</span></Link>
            <Button variant="primary" onClick={() => setEmailingId(estimateId)} className="max-sm:flex-1">Email customer</Button>
          </div>
        )
      }
    >
      <DrawerBody
        key={estimateId}
        estimateId={estimateId}
        tab={tab}
        emailing={emailingId === estimateId}
        onEmail={() => setEmailingId(estimateId)}
        onChanged={() => {
          setFetched(null); // read again below
          onChanged(estimateId);
        }}
        onEmailClose={() => setEmailingId(null)}
        onEmailed={() => {
          setFetched((prev) => prev && { ...prev, emailed: true, status: prev.status === "draft" ? "sent" : prev.status });
          onEmailed(estimateId);
        }}
        onInvoiced={() => {
          setFetched((prev) => prev && { ...prev, invoiced: true, status: "converted_to_invoice" });
          onInvoiced(estimateId);
        }}
      />
    </Drawer>
  );
}
