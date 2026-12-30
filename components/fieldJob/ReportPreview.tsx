"use client";

/** The field agent's read-only look at the customer report before Submit.
 * Same sections as the office report page (/estimates/<id>/field-report),
 * built from what the job page already loaded. No prices. */
import type { FieldDefect, FieldPhoto } from "@/lib/fieldJob";
import { DEFAULT_INSPECTION_DISCLAIMER, REPORT_TITLE, ticketTypeOf } from "@/lib/fieldTicket";
import { Thumbs } from "@/components/fieldJob/DefectsPanel";
import { displayDate } from "@/lib/formatDate";

const LABEL = "text-[12.5px] text-[var(--doc-muted)]";

export function ReportPreview({
  ticketType,
  disclaimer,
  client,
  address,
  visitDate,
  defects,
  photos,
  actionLabel,
  srcFor,
  onOpenPhoto,
}: {
  ticketType: string | null | undefined;
  disclaimer: string | null | undefined;
  client: string | null;
  address: string | null;
  visitDate: string;
  defects: FieldDefect[];
  photos: FieldPhoto[];
  actionLabel: string;
  srcFor: (p: FieldPhoto) => string | undefined;
  onOpenPhoto: (p: FieldPhoto) => void;
}) {
  const type = ticketTypeOf(ticketType) ?? "service";
  const loose = photos.filter((p) => !p.defectId);
  return (
    <article className="[overflow-wrap:anywhere]">
      <h2 className="border-b-2 border-[var(--doc-ink)] pb-2 text-[19px] font-bold tracking-[-0.01em]">{REPORT_TITLE[type]}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-b border-[var(--doc-line)] py-3 text-[14px]">
        {client && <><dt className={LABEL}>Client</dt><dd>{client}</dd></>}
        <dt className={LABEL}>Visit date</dt>
        <dd>{displayDate(visitDate)}</dd>
        {address && <><dt className={LABEL}>Property</dt><dd>{address}</dd></>}
      </dl>

      {defects.length === 0 && photos.length === 0 && <p className="py-5 text-[14px] text-[var(--doc-muted)]">No defects recorded.</p>}
      <ol className="divide-y divide-[var(--doc-line)]">
        {defects.map((d, i) => (
          <li key={d.id} className="py-4">
            <h3 className="text-[15.5px] font-semibold">
              <span className="mr-2 tabular-nums text-[var(--doc-muted)]">{i + 1}.</span>
              {d.title}
            </h3>
            <dl className="mt-1.5 grid grid-cols-[7.5rem_1fr] gap-y-1 text-[14px]">
              {d.found && <><dt className={LABEL}>Found</dt><dd className="whitespace-pre-wrap">{d.found}</dd></>}
              {(d.corrected || type === "service") && <><dt className={LABEL}>{actionLabel}</dt><dd className="whitespace-pre-wrap">{d.corrected || "Not fixed"}</dd></>}
            </dl>
            <Thumbs photos={photos.filter((p) => p.defectId === d.id)} srcFor={srcFor} onOpen={onOpenPhoto} />
          </li>
        ))}
      </ol>

      {loose.length > 0 && (
        <section className="border-t border-[var(--doc-line)] py-4">
          <h3 className="text-[12px] font-bold uppercase tracking-[0.07em] text-[var(--doc-muted)]">Job photos</h3>
          <Thumbs photos={loose} srcFor={srcFor} onOpen={onOpenPhoto} />
        </section>
      )}

      {type === "inspection" && (
        <p className="mt-2 whitespace-pre-line border-t border-[var(--doc-line)] pt-3 text-[12px] leading-[1.5] text-[var(--doc-muted)]">{disclaimer || DEFAULT_INSPECTION_DISCLAIMER}</p>
      )}
    </article>
  );
}
