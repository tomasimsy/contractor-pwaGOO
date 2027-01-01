/**
 * Writes the "Email customer" message from what the estimate says right now:
 * a new proposal reads differently from a second nudge, a changed total or a
 * finished job. Plain rules, no AI, and nothing leaves the app until staff
 * read it and press Send.
 *
 * Customer wording never mentions that we can see opens and clicks. That is
 * only in `why`, which is for the office.
 */
import { customerGroupName } from "@/lib/customerView";
import { displayDate } from "@/lib/formatDate";
import { formatMoney } from "@/lib/format";
import { calculateChangeOrderRevenue, calculateRevisedEstimateTotal } from "@/lib/services/financialCalculations";
import { agreedTotal, isTotalPendingApproval } from "@/lib/services/totalApproval";
import type { ChangeOrder } from "@/lib/services/changeOrderService";
import type { Estimate, ScopeLine } from "@/lib/services/estimateService";
import type { RoofingArea } from "@/lib/services/roofingAreaService";
import type { EstimateEmailRecord } from "@/lib/email/emailTracking";

export type EstimateMessageKind = "proposal" | "followup" | "last_check" | "new_total" | "change_order" | "approved" | "complete" | "declined";

export interface EstimateMessage {
  kind: EstimateMessageKind;
  /** The choice in the "Message type" list. */
  label: string;
  /** For the office: why this one was picked. */
  why: string;
  subject: string;
  message: string;
}

export interface EstimateMessageInput {
  estimate: Pick<Estimate, "estimateNumber" | "id" | "title" | "status" | "total" | "depositAmount" | "signature" | "signedSnapshot" | "jobCompletedAt">;
  /** It has a live invoice, which approves it whatever its status says. */
  invoiced: boolean;
  clientName: string | null;
  companyName: string;
  address: string | null;
  lines: Pick<ScopeLine, "name" | "source" | "areaId" | "groupName">[];
  areas: Pick<RoofingArea, "id" | "areaName" | "defect">[];
  changeOrders: Pick<ChangeOrder, "title" | "status" | "totalAmount" | "tax">[];
  /** Everything emailed about this estimate, newest first. */
  emails: Pick<EstimateEmailRecord, "subject" | "status" | "sentAt" | "toAddress">[];
  /** The business profile's own first message (Settings). */
  template?: string | null;
  now?: Date;
}

const DAY = 86_400_000;
const LAST_CHECK_DAYS = 21;
const MAX_ITEMS = 5;
const FAILED = ["bounced", "complained", "failed"];

/** The profile's template filled in, or the plain default. */
export function buildDefaultMessage(clientName: string, companyName: string, messageTemplate?: string | null): string {
  const name = clientName || "there";
  if (messageTemplate && messageTemplate.trim()) {
    return messageTemplate.replaceAll("{clientName}", name).replaceAll("{companyName}", companyName);
  }
  return `Hi ${name},\n\nThank you for the opportunity to work with you. Please find your proposal attached, and you can also view it online using the button in this email.\n\nIf you have any questions or would like to move forward, just sign the proposal by clicking the link.\n\nBest regards,\n${companyName}`;
}

const BUSINESS = /\b(llc|inc|corp|co|company|group|properties|property|management|homes?|realty|church|school|center|tire|auto|services?|partners|associates|apartments|hoa|restaurant|store|shop|hotel|bank|construction|roofing|builders|city|county|the|and)\b|[&\d]/i;

/** "Paul" from "Paul Ficara". A name that may be a business, or isn't first + last, is used whole. */
export function greetingName(clientName: string | null | undefined): string {
  const typed = (clientName ?? "").trim().replace(/\s+/g, " ");
  if (!typed) return "there";
  // Names typed in all lower case show capitalized everywhere else in the app.
  const name = typed === typed.toLowerCase() ? typed.replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase()) : typed;
  const words = name.split(" ");
  return words.length === 2 && !BUSINESS.test(name) && /^\p{L}[\p{L}'’-]+$/u.test(words[0]) ? words[0] : name;
}

/** "4025 Precision Way, High Point" from a full address. */
export function shortAddress(address: string | null | undefined): string | null {
  const parts = (address ?? "").split(/,|\n/).map((p) => p.trim()).filter(Boolean);
  const street = parts.findIndex((p) => /^\d+\S*\s+\S/.test(p));
  if (street < 0) return null;
  const city = parts.slice(street + 1).find((p) => !/^(suite|ste|unit|apt|building|bldg|floor)\b|^#|\d/i.test(p));
  return city && city.length > 2 ? `${parts[street]}, ${city}` : parts[street];
}

/** Names that tell a customer nothing about the job. */
const GENERIC = /^(labou?r|materials?|travel|trip|other|misc(ellaneous)?|scope of work|item|n\/a)( (fee|cost|charge)s?)?$/i;

/** What the work covers, in the words the customer sees on the proposal. */
export function scopeNames({ lines, areas }: Pick<EstimateMessageInput, "lines" | "areas">): string[] {
  const names = areas.length
    ? areas.flatMap((a) => {
        const own = customerGroupName(a.areaName) ?? a.defect?.trim().split("\n")[0];
        return own ? [own] : lines.filter((l) => l.areaId === a.id && l.source === "area_line_item").map((l) => l.name);
      })
    : lines.map((l) => customerGroupName(l.groupName) ?? l.name);
  const seen = new Set<string>();
  return names
    .map((n) => (n ?? "").trim().replace(/\s+/g, " "))
    .filter((n) => n && !GENERIC.test(n) && !seen.has(n.toLowerCase()) && !!seen.add(n.toLowerCase()))
    .map((n) => (n.length > 80 ? `${n.slice(0, 77).trimEnd()}...` : n));
}

/** Invoices, receipts and field reports are logged in the same place as proposals. */
const isProposalEmail = (e: { subject: string }) => !/^(invoice|payment received|field bid|field report|service report|inspection report)\b/i.test(e.subject.trim());

/** Every message that fits this estimate. The first is the one to send. */
export function estimateMessages(input: EstimateMessageInput): [EstimateMessage, ...EstimateMessage[]] {
  const { estimate, companyName, changeOrders, emails } = input;
  const now = (input.now ?? new Date()).getTime();
  const number = estimate.estimateNumber ?? estimate.id.slice(0, 8);
  const title = estimate.title?.trim() || null;
  const place = shortAddress(input.address);
  const at = place && !title?.toLowerCase().includes(place.split(",")[0].toLowerCase()) ? place : null;
  /** "Roof leak repair at 12 Main St, Columbus" */
  const job = title ? (at ? `${title} at ${at}` : title) : at ? `the work at ${at}` : null;
  const forJob = job ? ` for ${job}` : "";
  const tag = title ?? place ?? `from ${companyName}`;

  const write = (...blocks: (string | null)[]) =>
    [`Hi ${greetingName(input.clientName)},`, ...blocks, `Best regards,\n${companyName}`].filter(Boolean).join("\n\n");
  const build = (kind: EstimateMessageKind, label: string, why: string, subject: string, ...blocks: (string | null)[]): EstimateMessage =>
    ({ kind, label, why, subject: `${subject} (#${number})`, message: write(...blocks) });

  const items = scopeNames(input).filter((n) => n.toLowerCase() !== title?.toLowerCase());
  const more = items.length - MAX_ITEMS;
  const covers = items.length
    ? ["It covers:", ...items.slice(0, MAX_ITEMS).map((n) => `• ${n}`), ...(more > 0 ? [`• and ${more} more ${more === 1 ? "item" : "items"}`] : [])].join("\n")
    : null;
  const priced = estimate.total > 0;
  // The customer's page shows a deposit on line-item estimates only.
  const deposit = estimate.depositAmount > 0 && !input.areas.length ? `\nDeposit to get started: ${formatMoney(estimate.depositAmount)}` : "";
  const total = priced ? `Total: ${formatMoney(estimate.total)}${deposit}` : null;
  const QUESTIONS = "If you have any questions, just reply to this email.";

  const approved = !!estimate.signature || input.invoiced || estimate.status === "approved" || estimate.status === "converted_to_invoice";
  const sent = emails.filter(isProposalEmail);
  const arrived = sent.filter((e) => !FAILED.includes(e.status));
  const last = arrived[0];
  const days = last ? Math.floor((now - new Date(last.sentAt).getTime()) / DAY) : null;
  const seen = last && (last.status === "opened" || last.status === "clicked");
  const lastText = last ? `Emailed ${displayDate(last.sentAt)}, not signed yet.${last.status === "clicked" ? " They opened the proposal." : seen ? " They opened the email." : ""}` : "";

  const proposal: EstimateMessage = {
    ...build(
      "proposal", "Send the proposal",
      !arrived.length && sent.length ? `The last email to ${sent[0].toAddress} did not go through. Check the address.`
        : days === 0 ? "Already emailed today." : input.template?.trim() ? "First email. Uses the message saved in Settings for this business profile." : "First email for this estimate.",
      `Proposal ${title || place ? "for " : ""}${tag}`,
      `Thank you for the opportunity to work with you. Here is our proposal${forJob}.`,
      covers, total,
      priced ? "The full proposal is attached. To move forward, open it with the button in this email and sign online." : "The full details are attached, and you can also view them online with the button in this email.",
      QUESTIONS,
    ),
    ...(input.template?.trim() ? { message: buildDefaultMessage(input.clientName ?? "", companyName, input.template) } : {}),
  };
  const sentOn = last && days ? ` we sent on ${displayDate(last.sentAt)}` : " we sent over";
  const followup = build(
    "followup", "Follow up", lastText || "Marked as sent, not signed yet.",
    `Following up: ${title || place ? tag : "your proposal"}`,
    `I wanted to follow up on the proposal${sentOn}${forJob}.`,
    total,
    seen ? "I'm happy to go over any part of it with you, or adjust the scope if something needs to change." : "I've attached it again so it's easy to find.",
    priced ? "When you're ready to move forward, open it with the button in this email and sign online." : null,
    QUESTIONS,
  );
  const lastCheck = build(
    "last_check", "Last check-in", lastText || "Marked as sent, not signed yet.",
    `Still interested? ${title || place ? tag : "Your proposal"}`,
    `I'm checking in one more time on the proposal${sentOn}${forJob}.`,
    "If you'd still like to go ahead, you can review it and sign online with the button in this email. If the timing or the price isn't right, reply and let me know, and we'll see what we can do.",
    "If you've decided not to do the work, that's fine too. A quick reply helps us keep our schedule straight.",
  );

  const waiting = changeOrders.filter((co) => co.status === "pending");
  const cost = (co: (typeof waiting)[number]) => calculateChangeOrderRevenue(co.totalAmount, co.tax);
  const extra = waiting.reduce((sum, co) => sum + cost(co), 0);
  const changeOrder = waiting.length
    ? [build(
        "change_order", "Change order to approve",
        waiting.length === 1 ? "A change order is waiting for the customer." : `${waiting.length} change orders are waiting for the customer.`,
        `Please approve: change to ${title || place ? tag : "your project"}`,
        `There ${waiting.length === 1 ? "is a change" : `are ${waiting.length} changes`} to approve${forJob}.`,
        [...waiting.map((co) => `• ${co.title}: ${formatMoney(cost(co))}`), ...(waiting.length > 1 ? [`Total for the changes: ${formatMoney(extra)}`] : [])].join("\n"),
        "You can review and approve with the button in this email.",
        QUESTIONS,
      )]
    : [];

  if (estimate.status === "rejected" && !input.invoiced) {
    return [
      build(
        "declined", "Keep the door open", "The customer declined this estimate.",
        `Thank you from ${companyName}`,
        `Thank you for considering us${forJob}.`,
        "If anything changes, or you'd like us to take another look at the scope or the price, just reply to this email. We'd be glad to help.",
      ),
      proposal,
    ];
  }

  if (!approved) {
    const waitingLong = days !== null && (days >= LAST_CHECK_DAYS || (arrived.length >= 3 && days > 0));
    const order = waitingLong ? [lastCheck, followup, proposal]
      : days === 0 || (!last && (sent.length || estimate.status === "draft")) ? [proposal, followup, lastCheck]
      : [followup, lastCheck, proposal];
    return [...order, ...changeOrder] as [EstimateMessage, ...EstimateMessage[]];
  }

  const agreed = agreedTotal(estimate);
  const revised = calculateRevisedEstimateTotal(estimate.total, changeOrders);
  const thanks = build(
    "approved", "Thank you, approved", estimate.signature ? "The customer signed this estimate." : "This estimate is approved.",
    `Thank you: ${title || place ? tag : "your project"}`,
    `Thank you for ${estimate.signature ? "signing the proposal" : "choosing us"}${forJob}.`,
    revised > 0 ? `Total: ${formatMoney(revised)}${revised !== estimate.total ? " including approved changes" : ""}` : null,
    "A copy is attached for your records, and you can view it online any time with the button in this email.",
    "We'll be in touch about the next steps. If you have any questions before then, just reply to this email.",
  );
  const complete = build(
    "complete", "Job complete", estimate.jobCompletedAt ? `Job marked complete ${displayDate(estimate.jobCompletedAt)}.` : "The job is not marked complete yet.",
    `Work complete: ${title || place ? tag : "your project"}`,
    job ? `The work${title ? ` for ${job}` : ` at ${at}`} is complete.` : "The work on your project is complete.",
    "Thank you for trusting us with it. A copy of the proposal is attached for your records.",
    "If you notice anything that needs our attention, reply to this email and we'll take care of it.",
  );
  const newTotal = isTotalPendingApproval(estimate)
    ? [build(
        "new_total", "New total to approve", "The total changed after they signed.",
        `Please approve: new total for ${title || place ? tag : "your project"}`,
        `We've updated the proposal${forJob}, and the new total needs your approval.`,
        [agreed !== null ? `Total you approved: ${formatMoney(agreed)}` : null, `New total: ${formatMoney(estimate.total)}`].filter(Boolean).join("\n"),
        "You can review and approve it with the button in this email.",
        QUESTIONS,
      )]
    : [];
  return [...newTotal, ...changeOrder, ...(estimate.jobCompletedAt ? [complete, thanks] : [thanks, complete])] as [EstimateMessage, ...EstimateMessage[]];
}
