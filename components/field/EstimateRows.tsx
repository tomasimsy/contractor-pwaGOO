"use client";

/**
 * Estimate rows for the OSR Estimates app: white cards on phones, a
 * compact table from lg up. Drafts carry a Send button that opens the
 * Send sheet; tapping anywhere else opens the estimate.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { EstimateSummary } from "@/lib/services/estimateService";
import { STATUS_LABEL, STATUS_STYLE, SURFACE, SEND_CHIP, money, relativeLong, relativeShort, activityVerb } from "./fieldUi";

export type FieldRow = EstimateSummary & { address: string | null };

const href = (id: string) => `/field/estimates/${id}`;

export function StatusRing({ status, small = false }: { status: FieldRow["status"]; small?: boolean }) {
  const s = STATUS_STYLE[status];
  return (
    <span
      aria-hidden
      className={`inline-grid shrink-0 place-items-center rounded-full border-2 ${s.ring} ${small ? "size-4" : "size-5"}`}
    >
      {s.dot && <span className={`rounded-full bg-[#B7791F] ${small ? "size-1.5" : "size-2"}`} />}
    </span>
  );
}

export function StatusTag({ status }: { status: FieldRow["status"] }) {
  return <span className={`rounded-md px-2 py-[3px] text-[11.5px] font-semibold ${STATUS_STYLE[status].tag}`}>{STATUS_LABEL[status]}</span>;
}

const jobTitle = (r: FieldRow) => r.title?.trim() || r.projectName || r.estimateNumber || "Estimate";

/** "Hernandez — Tear-off & reroof", or just the job when there's no customer. */
function Name({ r }: { r: FieldRow }) {
  return r.clientName ? (
    <>
      <span className="font-semibold">{r.clientName}</span> — {jobTitle(r)}
    </>
  ) : (
    <span className="font-semibold">{jobTitle(r)}</span>
  );
}

export function EstimateCards({ rows, onSend }: { rows: FieldRow[]; onSend: (id: string) => void }) {
  return (
    <ul className="space-y-2 lg:hidden">
      {rows.map((r) => {
        const secondary =
          r.status === "draft" ? r.address || r.projectName : `${activityVerb(r.status, r.createdAt, r.updatedAt)} ${relativeLong(r.updatedAt)}`;
        return (
          <li key={r.id} className={`${SURFACE} relative flex items-center gap-3 px-3.5 py-3`}>
            <StatusRing status={r.status} />
            <Link href={href(r.id)} className="min-w-0 flex-1 after:absolute after:inset-0 after:content-['']">
              <div className="truncate text-[15px] font-semibold">{r.clientName ? `${r.clientName} — ${jobTitle(r)}` : jobTitle(r)}</div>
              <div className="mt-0.5 truncate text-[13px] text-[var(--doc-muted)]">
                {secondary} · <span className="font-medium tabular-nums text-[var(--doc-ink)]">{money(r.total)}</span>
              </div>
            </Link>
            <div className="relative z-10 flex shrink-0 flex-col items-end gap-1.5">
              <StatusTag status={r.status} />
              {r.status === "draft" && (
                <button type="button" onClick={() => onSend(r.id)} className={SEND_CHIP}>
                  Send
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function EstimateTable({ rows, onSend }: { rows: FieldRow[]; onSend: (id: string) => void }) {
  const router = useRouter();
  return (
    <div className={`${SURFACE} hidden overflow-hidden lg:block`}>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-[var(--doc-line)] text-left text-xs text-[var(--doc-muted)]">
            <th className="px-3.5 py-2.5 font-medium">Customer / job</th>
            <th className="px-3.5 py-2.5 font-medium">Property</th>
            <th className="px-3.5 py-2.5 font-medium">Status</th>
            <th className="px-3.5 py-2.5 font-medium">Last activity</th>
            <th className="px-3.5 py-2.5 text-right font-medium">Total</th>
            <th className="w-[84px] px-3.5 py-2.5"><span className="sr-only">Send</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              onClick={() => router.push(href(r.id))}
              className="cursor-pointer border-b border-[var(--doc-line)] last:border-0 hover:bg-[var(--doc-tint)]"
            >
              <td className="px-3.5 py-[11px]">
                <Link href={href(r.id)} className="flex items-center gap-2.5" onClick={(e) => e.stopPropagation()}>
                  <StatusRing status={r.status} small />
                  <span className="truncate"><Name r={r} /></span>
                </Link>
              </td>
              <td className="px-3.5 py-[11px] text-[13px] text-[var(--doc-muted)]">{r.address || r.projectName}</td>
              <td className="px-3.5 py-[11px]"><StatusTag status={r.status} /></td>
              <td className="px-3.5 py-[11px] text-[13px] text-[var(--doc-muted)]">
                {activityVerb(r.status, r.createdAt, r.updatedAt)} {relativeShort(r.updatedAt)}
              </td>
              <td className="px-3.5 py-[11px] text-right font-medium tabular-nums">{money(r.total)}</td>
              <td className="px-3.5 py-[11px] text-right">
                {r.status === "draft" && (
                  <button type="button" onClick={(e) => { e.stopPropagation(); onSend(r.id); }} className={SEND_CHIP}>
                    Send
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
