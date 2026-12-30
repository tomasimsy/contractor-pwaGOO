"use client";

/**
 * Field report (office): what the field agent recorded on a Service,
 * Field bid or Inspection visit, laid out as the customer report.
 * Print / Save as PDF uses the browser's print dialog (print styles hide
 * the app chrome). No prices on this page.
 *
 * Submit already puts the defects on a draft estimate. Once a field bid's
 * estimate is sent, "Copy defects" adds one roof area per
 * defect (defect -> Defect, recommended repair -> Corrective action), or one
 * line on a standard estimate, $0, for the office to price. Defects already copied (same title in an area's
 * Defect) are skipped, so a second tap does not duplicate.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { useAuth } from "@/components/providers/AuthProvider";
import { getCompanySettingsByCompanyId } from "@/lib/company";
import { REPORT_AREA, defectAreaRows, planReportNotes, reportNotes } from "@/lib/fieldReports/defectAreas";
import { DEFAULT_INSPECTION_DISCLAIMER, REPORT_TITLE, defectActionLabel, ticketTypeOf } from "@/lib/fieldTicket";
import { displayDate } from "@/lib/formatDate";
import { customerCompany } from "@/lib/customerView";

type Defect = { id: string; title: string; found: string | null; corrected: string | null; created_at: string };
type Photo = { id: string; storage_path: string; photo_type: string; defect_id: string | null };

const TITLE = REPORT_TITLE;

function photoSrc(path: string) {
  return `/api/estimate-photos/download?path=${encodeURIComponent(path)}`;
}

export default function FieldReportPage() {
  const { id } = useParams<{ id: string }>();
  const { profile } = useAuth();
  const [est, setEst] = useState<Record<string, unknown> | null>(null);
  const [company, setCompany] = useState<{ name: string; phone: string; email: string } | null>(null);
  const [disclaimer, setDisclaimer] = useState<string | null>(null);
  const [agent, setAgent] = useState<string | null>(null);
  const [visitDate, setVisitDate] = useState<string | null>(null);
  const [defects, setDefects] = useState<Defect[]>([]);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [mail, setMail] = useState<{ to: string; subject: string; message: string } | null>(null);
  const [mailNote, setMailNote] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    // Name the key on every join: estimates and projects point at each other
    // (project_id, legacy_estimate_id), and estimate_team_members points at
    // profiles four times. An unnamed join is refused by the database API.
    const { data: e, error: eErr } = await supabase
      .from("estimates")
      .select("id, company_id, estimate_number, title, status, estimate_type, field_ticket_type, project_id, clients(name, email), properties(street, city, state, zip), projects!estimates_project_id_fkey(address, start_date)")
      .eq("id", id)
      .maybeSingle();
    if (eErr) console.error("field report load failed", eErr);
    if (eErr || !e) { setError(eErr ? "This report could not be loaded. Check your connection and try again." : "This estimate was deleted or is not in your company."); return; }
    setError(null);
    setEst(e as Record<string, unknown>);
    const companyId = (e as { company_id: string }).company_id;
    const [settings, cs, d, p, t] = await Promise.all([
      getCompanySettingsByCompanyId(supabase, companyId).catch(() => null),
      supabase.from("company_settings").select("inspection_disclaimer").eq("company_id", companyId).maybeSingle(),
      supabase.from("field_job_defects").select("id, title, found, corrected, created_at").eq("estimate_id", id).is("deleted_at", null).order("created_at"),
      supabase.from("estimate_photos").select("id, storage_path, photo_type, defect_id").eq("estimate_id", id).is("deleted_at", null).order("created_at"),
      supabase.from("estimate_team_members").select("user_id, profiles!estimate_team_members_user_id_fkey(full_name)").eq("estimate_id", id).is("deleted_at", null).limit(1),
    ]);
    if (settings) {
      const c = customerCompany(settings);
      setCompany({ name: c.company_name, phone: c.company_phone, email: c.company_email });
    }
    setDisclaimer(((cs.data as { inspection_disclaimer?: string | null } | null)?.inspection_disclaimer ?? "").trim() || null);
    if (d.error) setError("Defects need the latest database update.");
    setDefects((d.data ?? []) as Defect[]);
    setPhotos(((p.data ?? []) as Photo[]).filter((x) => x.storage_path));
    const first = (t.data ?? [])[0] as { profiles?: { full_name?: string | null } | null } | undefined;
    setAgent(first?.profiles?.full_name ?? null);
    const { data: st } = await supabase.from("field_job_status").select("work_date").eq("estimate_id", id).order("work_date", { ascending: false }).limit(1);
    setVisitDate((st?.[0] as { work_date?: string } | undefined)?.work_date ?? ((e as { projects?: { start_date?: string | null } | null }).projects?.start_date ?? null));
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const type = ticketTypeOf(est?.field_ticket_type) ?? "service";
  const actionLabel = defectActionLabel(type);
  const isDraft = est?.status === "draft";
  const prop = est?.properties as { street?: string; city?: string; state?: string; zip?: string } | null;
  const address = prop
    ? [prop.street, prop.city, [prop.state, prop.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")
    : ((est?.projects as { address?: string } | null)?.address ?? "");
  const client = (est?.clients as { name?: string } | null)?.name ?? "";
  const loose = useMemo(() => photos.filter((p) => !p.defect_id || !defects.some((d) => d.id === p.defect_id)), [photos, defects]);

  async function copyIntoEstimate() {
    if (!est || !profile?.companyId) return;
    setCopying(true);
    setCopyNote(null);
    if (est.estimate_type !== "roofing") {
      // The estimate's scope is its lines; a roof area would never show on it.
      const { data: items, error: lErr } = await supabase
        .from("estimate_items").select("name, description, category, unitPrice:unit_price").eq("estimate_id", id).is("deleted_at", null);
      const { fresh } = planReportNotes(reportNotes(defects, "", actionLabel), items ?? [], []);
      const { error: iErr } = lErr || !fresh.length ? { error: lErr } : await supabase.from("estimate_items").insert(fresh.map((n) => ({
        estimate_id: id, company_id: est.company_id as string, category: "other", name: n.name, description: n.description,
        quantity: 1, unit_price: 0, unit: null, total: 0, taxable: false, group_name: REPORT_AREA,
      })));
      setCopyNote(iErr ? iErr.message : fresh.length ? `Added ${fresh.length} line${fresh.length === 1 ? "" : "s"} at $0. Price them on the estimate.` : "Every defect is already on the estimate.");
      setCopying(false);
      return;
    }
    const { data: areas, error: aErr } = await supabase
      .from("estimate_areas").select("defect, sequence_number").eq("estimate_id", id).is("deleted_at", null);
    if (aErr) { setCopyNote(aErr.message); setCopying(false); return; }
    const rows = defectAreaRows(defects, (areas ?? []) as Array<{ defect: string | null; sequence_number: number }>, id, est.company_id as string);
    if (!rows.length) { setCopyNote("Every defect is already on the estimate."); setCopying(false); return; }
    const { error: iErr } = await supabase.from("estimate_areas").insert(rows);
    setCopyNote(iErr ? iErr.message : `Added ${rows.length} roof area${rows.length === 1 ? "" : "s"} at $0. Price them on the estimate.`);
    setCopying(false);
  }

  function openMail() {
    const c = est?.clients as { name?: string; email?: string } | null;
    const first = (c?.name ?? "").split(" ")[0];
    setMailNote(null);
    setMail({
      to: c?.email ?? "",
      subject: `${TITLE[type]}${est?.estimate_number ? ` #${String(est.estimate_number)}` : ""} from ${company?.name ?? "us"}`,
      message: `Hi${first ? ` ${first}` : ""},\n\nHere is the ${TITLE[type].toLowerCase()} from our visit, with before and after photos.\n\nThank you,\n${company?.name ?? ""}`,
    });
  }

  async function sendMail() {
    if (!mail) return;
    setSending(true);
    setMailNote(null);
    const res = await fetch(`/api/estimates/${id}/field-report-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mail),
    }).then((r) => r.json()).catch(() => ({ ok: false, error: "Network error." }));
    setSending(false);
    if (res.ok) { setMail(null); setMailNote(`Report emailed to ${mail.to || "the client"}.${res.marked ? "" : " Tap Mark sent in the Field reports list."}`); }
    else setMailNote(res.error ?? "Could not send.");
  }

  if (error && !est) return (
    <div className="p-6 text-sm">
      <p role="alert" className="text-danger">{error}</p>
      <div className="mt-3 flex items-center gap-4">
        <button type="button" onClick={() => void load()} className="h-9 rounded-md border border-border bg-card px-3 font-medium hover:bg-muted">Try again</button>
        <Link href="/estimates" className="tap-area font-medium text-muted-foreground hover:text-foreground">All estimates</Link>
      </div>
    </div>
  );
  if (!est) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;

  const photoGrid = (list: Photo[]) => {
    const before = list.filter((p) => p.photo_type !== "after");
    const after = list.filter((p) => p.photo_type === "after");
    return (
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {[["Before", before], ["After", after]].map(([label, ps]) =>
          (ps as Photo[]).length ? (
            <div key={label as string}>
              <div className="mb-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-neutral-500">{label as string}</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(ps as Photo[]).map((p) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={p.id} src={photoSrc(p.storage_path)} alt="" className="aspect-[4/3] w-full border border-neutral-200 object-cover" />
                ))}
              </div>
            </div>
          ) : null
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-[860px] text-foreground">
      <style>{`@media print { header, nav, aside, .no-print { display: none !important; } body { background: #fff; } }`}</style>
      <div className="no-print mb-4 flex flex-wrap items-center gap-2">
        <Link href={`/estimates/${id}`} className="tap-area text-sm font-medium text-muted-foreground hover:text-foreground">‹ Estimate</Link>
        <span className="flex-1" />
        {type === "field_bid" && !isDraft && (
          <button type="button" onClick={copyIntoEstimate} disabled={copying || !defects.length} className="h-9 rounded-md border border-border bg-card px-3 text-sm font-medium hover:bg-muted disabled:opacity-50">
            {copying ? "Copying…" : "Copy defects"}
          </button>
        )}
        <button type="button" onClick={openMail} className="order-1 h-9 sm:order-none rounded-md border border-border bg-card px-3 text-sm font-medium hover:bg-muted">
          Email to customer
        </button>
        <button type="button" onClick={() => window.print()} className="order-1 h-9 sm:order-none rounded-md border border-border bg-card px-3 text-sm font-medium hover:bg-muted">
          Print / Save PDF
        </button>
        <Link href={`/${est.estimate_type === "roofing" ? "estimates-roof" : "estimates"}/${id}/edit?step=scope`} className="inline-flex h-9 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          Price it
        </Link>
      </div>
      {!isDraft && <p className="no-print mb-3 text-sm text-muted-foreground">This estimate is no longer a draft, so a submitted report doesn&apos;t change it. Add anything new by hand.</p>}
      {copyNote && <p className="no-print mb-3 text-sm text-muted-foreground">{copyNote}</p>}
      {mailNote && <p className="no-print mb-3 text-sm text-muted-foreground">{mailNote}</p>}
      {mail && (
        <section className="theme-light no-print text-neutral-900 mb-4 border border-neutral-300 bg-white p-4">
          <div className="grid gap-2 text-sm sm:grid-cols-[5rem_1fr] sm:items-center">
            <label htmlFor="fr-to" className="text-neutral-500">To</label>
            <input id="fr-to" type="email" value={mail.to} onChange={(e) => setMail({ ...mail, to: e.target.value })} className="h-10 rounded-md border border-neutral-300 px-2" />
            <label htmlFor="fr-subj" className="text-neutral-500">Subject</label>
            <input id="fr-subj" value={mail.subject} onChange={(e) => setMail({ ...mail, subject: e.target.value })} className="h-10 rounded-md border border-neutral-300 px-2" />
            <label htmlFor="fr-msg" className="self-start pt-2 text-neutral-500">Message</label>
            <textarea id="fr-msg" rows={5} value={mail.message} onChange={(e) => setMail({ ...mail, message: e.target.value })} className="rounded-md border border-neutral-300 p-2" />
          </div>
          <p className="mt-2 text-[12px] text-neutral-500">The report below goes under your message, with its Before and After photos. No prices.</p>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setMail(null)} className="h-9 px-3 text-sm text-neutral-600">Cancel</button>
            <button type="button" onClick={sendMail} disabled={sending || !mail.to.trim() || !mail.subject.trim() || !mail.message.trim()} className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50">
              {sending ? "Sending…" : "Send"}
            </button>
          </div>
        </section>
      )}

      <article className="theme-light [overflow-wrap:anywhere] text-neutral-900 border border-neutral-200 bg-white p-6 sm:p-8 print:border-0 print:p-0">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b-2 border-neutral-900 pb-3">
          <div>
            <div className="text-[15px] font-bold">{company?.name}</div>
            <div className="text-[12px] text-neutral-500">{[company?.phone, company?.email].filter(Boolean).join(" · ")}</div>
          </div>
          <div className="text-right">
            <h1 className="text-[20px] font-bold tracking-[-0.01em]">{TITLE[type]}</h1>
            {est.estimate_number ? <div className="text-[12px] text-neutral-500">Ref #{String(est.estimate_number)}</div> : null}
          </div>
        </header>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-b border-neutral-200 py-3 text-[13px] sm:grid-cols-[auto_1fr_auto_1fr]">
          {client && <><dt className="text-neutral-500">Client</dt><dd>{client}</dd></>}
          {visitDate && <><dt className="text-neutral-500">Visit date</dt><dd>{displayDate(visitDate)}</dd></>}
          {address && <><dt className="text-neutral-500">Property</dt><dd>{address}</dd></>}
          {type === "inspection" && agent && (<><dt className="text-neutral-500">Inspected by</dt><dd>{agent}</dd></>)}
        </dl>

        {defects.length === 0 && photos.length === 0 && <p className="py-6 text-sm text-neutral-500">No defects recorded yet.</p>}
        <ol className="divide-y divide-neutral-200">
          {defects.map((d, i) => (
            <li key={d.id} className="break-inside-avoid py-4">
              <h2 className="text-[15px] font-semibold"><span className="mr-2 tabular-nums text-neutral-400">{i + 1}.</span>{d.title}</h2>
              <dl className="mt-1.5 grid grid-cols-[8.5rem_1fr] gap-y-1 text-[13px]">
                {d.found && <><dt className="text-neutral-500">Found</dt><dd className="whitespace-pre-wrap">{d.found}</dd></>}
                {(d.corrected || type === "service") && <><dt className="text-neutral-500">{actionLabel}</dt><dd className="whitespace-pre-wrap">{d.corrected || "Not fixed"}</dd></>}
              </dl>
              {photoGrid(photos.filter((p) => p.defect_id === d.id))}
            </li>
          ))}
        </ol>

        {loose.length > 0 && (
          <section className="break-inside-avoid border-t border-neutral-200 py-4">
            <h2 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-neutral-500">Job photos</h2>
            {photoGrid(loose)}
          </section>
        )}

        {type === "inspection" && (
          <p className="mt-4 border-t border-neutral-200 pt-3 text-[11.5px] leading-[1.5] text-neutral-500">{disclaimer || DEFAULT_INSPECTION_DISCLAIMER}</p>
        )}
      </article>
    </div>
  );
}
