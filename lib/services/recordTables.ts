/**
 * What the All records page can show: one entry per kind of record, each a
 * list of columns. The page (components/records/RecordTable.tsx) and the
 * reader (supabase/recordTableService.ts) both work from this list, so adding
 * a column or a whole table means adding it here and nowhere else.
 *
 * `select` is a PostgREST select fragment. Only the fragments of the columns
 * on screen are requested. Embeds name the foreign key column, because
 * projects and estimates point at each other twice.
 *
 * Figures are never worked out here. A job's money comes from FinancialEngine
 * and an invoice's paid and balance from invoice_list_base, the same sources
 * the project page and the Invoices list use.
 */
import type { UUID, ProjectFinancials } from "./types";
import type { Resource } from "./permissions";
import { shownStatus } from "@/components/estimates/estimateStatus";

export type RecordKind = "text" | "money" | "whole" | "percent" | "number" | "date" | "status";
export type RecordValue = string | number | null;
/** A row as the database returned it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RawRow = Record<string, any>;

export interface RecordColumn {
  key: string;
  label: string;
  kind: RecordKind;
  /** Select fragments this column needs. Empty for a job's money. */
  select: string[];
  value: (row: RawRow) => RecordValue;
  /** Order expression; omitted when the database can't sort by it. */
  sort?: string;
  /** Add it up in the footer. */
  sum?: boolean;
  /** Shown until the person picks their own columns. */
  on?: boolean;
  /** A job figure, read from FinancialEngine. */
  figure?: (f: ProjectFinancials) => number | null;
}

/** One PostgREST filter: `[column, operator, value]`, or an `or=(…)` group. */
export type RecordFilter = [column: string, operator: string, value: string | null] | { or: string };

export interface RecordTable {
  id: string;
  label: string;
  /** One record and several, for the row count. */
  noun: [string, string];
  resource: Resource;
  /** Table name, or a set-returning function that takes company and day. */
  from: string;
  isFunction?: boolean;
  /** Always requested: the id, and what `href` needs. */
  base: string[];
  where: RecordFilter[];
  columns: RecordColumn[];
  /** The first column is the row's name and always stays. */
  href?: (row: RawRow) => string | null;
  /** Own columns searched. */
  search: string[];
  /** Columns searched by the name of another record. `embed` reaches one record further. */
  searchNames: Array<[column: string, table: string, nameColumn: string, embed?: string]>;
  /** The date the period filter uses. `time` = stored with a time of day. */
  date?: { column: string; label: string; time?: boolean };
  choice?: { label: string; options: Array<{ id: string; label: string; where: RecordFilter[]; select?: string[] }> };
  defaultSort: { key: string; asc: boolean };
}

const text = (key: string, label: string, column: string, more: Partial<RecordColumn> = {}): RecordColumn => ({
  key, label, kind: "text", select: [column], value: (r) => r[column] || null, sort: column, ...more,
});
const date = (key: string, label: string, column: string, more: Partial<RecordColumn> = {}): RecordColumn => ({
  ...text(key, label, column), kind: "date", ...more,
});
const num = (key: string, label: string, column: string, kind: RecordKind, more: Partial<RecordColumn> = {}): RecordColumn => ({
  key, label, kind, select: [column], value: (r) => (r[column] == null ? null : Number(r[column])), sort: column, ...more,
});
/** The name of a linked record, or null when it was deleted. */
const linked = (key: string, label: string, table: string, fk: string, more: Partial<RecordColumn> = {}): RecordColumn => ({
  key, label, kind: "text",
  select: [`${key}:${table}!${fk}(name,deleted_at)`],
  value: (r) => (r[key] && !r[key].deleted_at ? r[key].name : null),
  sort: `${key}(name)`,
  ...more,
});
const figure = (key: string, label: string, get: (f: ProjectFinancials) => number | null, more: Partial<RecordColumn> = {}): RecordColumn => ({
  key, label, kind: "whole", select: [], value: () => null, figure: get, sum: true, ...more,
});

const LIVE: RecordFilter = ["deleted_at", "is", null];
const eq = (column: string, value: string): RecordFilter => [column, "eq", value];
const statusOptions = (column: string, options: Array<[string, string]>) =>
  options.map(([id, label]) => ({ id, label, where: [eq(column, id)] }));

const JOB_OF_ESTIMATE: RecordColumn = {
  key: "job", label: "Job", kind: "text",
  select: ["job:estimates!estimate_id(estimate_number,title)"],
  value: (r) => [r.job?.estimate_number, r.job?.title].filter(Boolean).join(" · ") || null,
  sort: "job(title)",
};
const estimateHref = (r: RawRow) => (r.estimate_id ? `/estimates/${r.estimate_id}` : null);

const EXPENSE_TYPE_OPTIONS: Array<[string, string]> = [
  ["materials", "Materials"], ["labor", "Labor"], ["subcontractor", "Subcontractor"], ["agent_commission", "Agent commission"],
  ["permit", "Permit"], ["equipment", "Equipment"], ["reimbursement", "Reimbursement"], ["miscellaneous", "Miscellaneous"],
];
const EXPENSE_WHAT: RecordColumn = {
  key: "what", label: "What", kind: "text", on: true,
  select: ["vendor", "description"],
  value: (r) => r.vendor || r.description || "Expense",
  sort: "vendor",
};
const EXPENSE_PAID: RecordColumn = {
  key: "paid", label: "Paid", kind: "status", select: ["is_paid"], value: (r) => (r.is_paid === false ? "unpaid" : "paid"), sort: "is_paid", on: true,
};
const PAID_OPTIONS = [
  { id: "unpaid", label: "Unpaid", where: [eq("is_paid", "false")] },
  { id: "paid", label: "Paid", where: [eq("is_paid", "true")] },
];
/** An expense's job: its estimate, or its project when it has no estimate. */
const EXPENSE_JOB: RecordColumn = {
  key: "job", label: "Job", kind: "text", on: true,
  select: [...JOB_OF_ESTIMATE.select, "project:projects!project_id(name)"],
  value: (r) => JOB_OF_ESTIMATE.value(r) ?? r.project?.name ?? null,
};
const expenseHref = (r: RawRow) => estimateHref(r) ?? (r.project_id ? `/projects/${r.project_id}` : null);

/** Same rule as the Estimates list: see shownStatus. Reading live_invoices also applies `liveInvoices`. */
const ESTIMATE_FACTS = ["status", "estimate_emails(id)", "live_invoices:invoices!estimate_id(id)"];
const NOT_INVOICED: RecordFilter = ["live_invoices", "is", null];

export const RECORD_TABLES: RecordTable[] = [
  {
    id: "jobs",
    label: "Jobs & profit",
    noun: ["job", "jobs"],
    resource: "financial_reports",
    from: "projects",
    base: ["id"],
    where: [LIVE],
    href: (r) => `/projects/${r.id}`,
    search: ["name", "address", "project_number"],
    searchNames: [["client_id", "clients", "name"]],
    date: { column: "created_at", label: "Created", time: true },
    choice: {
      label: "All statuses",
      options: statusOptions("status", [
        ["draft", "Draft"], ["active", "Active"], ["in_progress", "In progress"], ["on_hold", "On hold"],
        ["completed", "Completed"], ["cancelled", "Cancelled"], ["archived", "Archived"],
      ]),
    },
    defaultSort: { key: "created", asc: false },
    columns: [
      text("name", "Job", "name", { on: true }),
      figure("income", "Income", (f) => f.revenueExTax, { on: true }),
      figure("costs", "Costs", (f) => f.totalExpenses, { on: true }),
      figure("profit", "Profit", (f) => f.netProfit, { on: true }),
      figure("margin", "Margin", (f) => (f.revenueExTax > 0 ? f.profitMargin : null), { on: true, kind: "percent", sum: false }),
      figure("labor", "Labor", (f) => f.costBreakdown.labor, { on: true }),
      figure("materials", "Materials", (f) => f.costBreakdown.materials, { on: true }),
      figure("subs", "Subs", (f) => f.costBreakdown.subcontractors, { on: true }),
      figure("commission", "Commission", (f) => f.costBreakdown.commissions, { on: true }),
      figure("other", "Other costs", (f) => f.costBreakdown.other, { on: true }),
      figure("collected", "Collected", (f) => f.amountPaid, { on: true }),
      figure("balance", "Balance due", (f) => f.remainingBalance, { on: true }),
      figure("tax", "Sales tax", (f) => f.salesTax),
      linked("client", "Client", "clients", "client_id"),
      text("status", "Status", "status", { kind: "status", on: true }),
      text("number", "Project #", "project_number"),
      text("address", "Address", "address"),
      date("start", "Start", "start_date"),
      date("end", "End", "end_date"),
      date("created", "Created", "created_at"),
    ],
  },
  {
    id: "estimates",
    label: "Estimates",
    noun: ["estimate", "estimates"],
    resource: "estimate",
    from: "estimates",
    base: ["id"],
    where: [LIVE],
    href: (r) => `/estimates/${r.id}`,
    search: ["estimate_number", "title", "property_address"],
    searchNames: [["client_id", "clients", "name"], ["project_id", "projects", "name"]],
    date: { column: "created_at", label: "Created", time: true },
    choice: {
      label: "All statuses",
      options: [
        { id: "draft", label: "To send", select: ESTIMATE_FACTS, where: [NOT_INVOICED, eq("status", "draft"), ["estimate_emails", "is", null]] },
        { id: "sent", label: "Waiting", select: ESTIMATE_FACTS, where: [NOT_INVOICED, { or: "status.in.(sent,viewed),and(status.eq.draft,estimate_emails.not.is.null)" }] },
        { id: "approved", label: "Approved", select: ESTIMATE_FACTS, where: [NOT_INVOICED, eq("status", "approved")] },
        { id: "invoiced", label: "Invoiced", select: ESTIMATE_FACTS, where: [{ or: "status.eq.converted_to_invoice,live_invoices.not.is.null" }] },
        { id: "rejected", label: "Declined", select: ESTIMATE_FACTS, where: [NOT_INVOICED, eq("status", "rejected")] },
      ],
    },
    defaultSort: { key: "created", asc: false },
    columns: [
      text("title", "Estimate", "title", { on: true, select: ["title", "estimate_number"], value: (r) => r.title || r.estimate_number || "Untitled" }),
      num("total", "Total", "total", "money", { on: true, sum: true }),
      {
        key: "status", label: "Status", kind: "status", on: true, select: ESTIMATE_FACTS,
        value: (r) => {
          const shown = shownStatus({ status: r.status, invoiced: (r.live_invoices ?? []).length > 0, emailed: (r.estimate_emails ?? []).length > 0 });
          // The filter's ids, so the cell and the filter use one word.
          return shown === "converted_to_invoice" ? "invoiced" : shown === "viewed" ? "sent" : shown;
        },
      },
      linked("client", "Client", "clients", "client_id", { on: true }),
      linked("project", "Project", "projects", "project_id"),
      text("number", "Number", "estimate_number", { on: true }),
      text("type", "Type", "estimate_type", { value: (r) => (r.estimate_type === "roofing" ? "Roofing" : "Standard") }),
      text("address", "Property", "property_address"),
      num("subtotal", "Subtotal", "subtotal", "money", { sum: true }),
      num("discount", "Discount", "discount", "money", { sum: true }),
      date("created", "Created", "created_at", { on: true }),
      date("updated", "Updated", "updated_at"),
      date("done", "Job completed", "job_completed_at"),
    ],
  },
  {
    id: "invoices",
    label: "Invoices",
    noun: ["invoice", "invoices"],
    resource: "invoice",
    from: "invoice_list_base",
    isFunction: true,
    base: ["id"],
    where: [],
    href: (r) => `/invoices/${r.id}`,
    search: ["invoice_number", "client_name", "project_name", "estimate_title"],
    searchNames: [],
    date: { column: "issue_date", label: "Issued" },
    choice: {
      label: "All statuses",
      options: [
        { id: "unpaid", label: "Any unpaid", where: [["status", "in", "(sent,viewed,partially_paid,overdue)"] as RecordFilter] },
        ...statusOptions("status", [
          ["draft", "Draft"], ["sent", "Sent"], ["viewed", "Viewed"], ["partially_paid", "Partially paid"],
          ["overdue", "Overdue"], ["paid", "Paid"], ["cancelled", "Cancelled"], ["void", "Void"],
        ]),
      ],
    },
    defaultSort: { key: "issued", asc: false },
    columns: [
      text("number", "Invoice", "invoice_number", { on: true, value: (r) => r.invoice_number || "No number" }),
      num("total", "Total", "total", "money", { on: true, sum: true }),
      num("balance", "Balance", "remaining_balance", "money", { on: true, sum: true }),
      text("status", "Status", "status", { on: true, kind: "status" }),
      num("paid", "Paid", "amount_paid", "money", { on: true, sum: true }),
      text("client", "Client", "client_name", { on: true }),
      text("project", "Project", "project_name", { on: true }),
      text("estimate", "Estimate", "estimate_title"),
      date("issued", "Issued", "issue_date", { on: true }),
      date("due", "Due", "due_date", { on: true }),
      date("created", "Created", "created_at"),
    ],
  },
  {
    id: "payments",
    label: "Payments",
    noun: ["payment", "payments"],
    resource: "payment",
    from: "invoice_payments",
    // !inner with the deleted filter: a deleted invoice's payments are not
    // listed, as on Payments received.
    base: ["id", "invoice_id", "invoice:invoices!invoice_id!inner(invoice_number,client:clients!client_id(name),project:projects!project_id(name))"],
    where: [LIVE, ["invoice.deleted_at", "is", null]],
    href: (r) => (r.invoice_id ? `/invoices/${r.invoice_id}` : null),
    search: ["reference_number", "notes"],
    searchNames: [["invoice_id", "invoices", "invoice_number"], ["invoice_id", "invoices", "client.name", "client:clients!client_id!inner(name)"]],
    date: { column: "payment_date", label: "Received" },
    choice: {
      label: "All methods",
      options: statusOptions("method", [["cash", "Cash"], ["check", "Check"], ["bank_transfer", "Bank transfer"], ["zelle", "Zelle"], ["card", "Card"], ["other", "Other"]]),
    },
    defaultSort: { key: "date", asc: false },
    columns: [
      { key: "client", label: "Client", kind: "text", on: true, select: [], value: (r) => r.invoice?.client?.name ?? "No client" },
      num("amount", "Amount", "amount", "money", { on: true, sum: true }),
      date("date", "Received", "payment_date", { on: true }),
      { key: "invoice", label: "Invoice", kind: "text", on: true, select: [], value: (r) => r.invoice?.invoice_number ?? null, sort: "invoice(invoice_number)" },
      text("method", "Method", "method", { on: true, kind: "status" }),
      { key: "project", label: "Project", kind: "text", on: true, select: [], value: (r) => r.invoice?.project?.name ?? null },
      text("reference", "Reference", "reference_number"),
      text("notes", "Notes", "notes"),
    ],
  },
  {
    id: "expenses",
    label: "Expenses",
    noun: ["expense", "expenses"],
    resource: "expense",
    from: "estimate_expenses",
    base: ["id", "estimate_id", "project_id"],
    where: [LIVE],
    href: expenseHref,
    search: ["vendor", "description", "notes", "bill_number"],
    searchNames: [["estimate_id", "estimates", "title"], ["estimate_id", "estimates", "estimate_number"], ["project_id", "projects", "name"]],
    date: { column: "expense_date", label: "Date" },
    choice: { label: "All types", options: statusOptions("expense_type", EXPENSE_TYPE_OPTIONS) },
    defaultSort: { key: "date", asc: false },
    columns: [
      EXPENSE_WHAT,
      num("amount", "Amount", "amount", "money", { on: true, sum: true }),
      date("date", "Date", "expense_date", { on: true }),
      text("type", "Type", "expense_type", { on: true, kind: "status" }),
      EXPENSE_JOB,
      EXPENSE_PAID,
      text("description", "Description", "description"),
      text("method", "Method", "payment_method", { kind: "status" }),
      text("paidBy", "Paid by", "paid_by", { kind: "status" }),
      text("reimbursement", "Reimbursement", "reimbursement_status", { kind: "status", value: (r) => (r.reimbursement_status === "not_applicable" ? null : r.reimbursement_status) }),
      text("notes", "Notes", "notes"),
    ],
  },
  {
    id: "bills",
    label: "Bills",
    noun: ["bill", "bills"],
    resource: "expense",
    from: "estimate_expenses",
    base: ["id", "estimate_id", "project_id"],
    // The same rule as expenseService.isVendorBill.
    where: [
      LIVE,
      ["due_date", "not.is", null],
      eq("paid_by", "company"),
      ["expense_type", "not.in", "(subcontractor,agent_commission,labor)"],
      { or: "payee_type.is.null,payee_type.not.in.(subcontractor,agent,employee)" },
    ],
    href: expenseHref,
    search: ["vendor", "description", "notes", "bill_number"],
    searchNames: [["estimate_id", "estimates", "title"], ["estimate_id", "estimates", "estimate_number"], ["project_id", "projects", "name"]],
    date: { column: "due_date", label: "Due" },
    choice: { label: "Paid and unpaid", options: PAID_OPTIONS },
    defaultSort: { key: "due", asc: false },
    columns: [
      { ...EXPENSE_WHAT, label: "Vendor" },
      num("amount", "Amount", "amount", "money", { on: true, sum: true }),
      date("due", "Due", "due_date", { on: true }),
      EXPENSE_PAID,
      EXPENSE_JOB,
      text("bill", "Bill #", "bill_number", { on: true }),
      text("type", "Type", "expense_type", { kind: "status" }),
      date("date", "Bill date", "expense_date"),
      date("paidOn", "Paid on", "paid_on"),
      text("notes", "Notes", "notes"),
    ],
  },
  {
    id: "hours",
    label: "Hours",
    noun: ["entry", "entries"],
    resource: "time_entry",
    from: "time_entries",
    base: ["id", "estimate_id"],
    where: [LIVE],
    href: estimateHref,
    search: ["notes"],
    searchNames: [["employee_id", "employees", "name"], ["estimate_id", "estimates", "title"], ["estimate_id", "estimates", "estimate_number"]],
    date: { column: "work_date", label: "Worked" },
    choice: { label: "All hours", options: [{ id: "submitted", label: "Waiting for approval", where: [eq("status", "submitted")] }, { id: "approved", label: "Approved", where: [eq("status", "approved")] }] },
    defaultSort: { key: "date", asc: false },
    columns: [
      { ...linked("employee", "Employee", "employees", "employee_id", { on: true }), value: (r) => r.employee?.name ?? "Unknown" },
      num("hours", "Hours", "hours", "number", { on: true, sum: true }),
      date("date", "Date", "work_date", { on: true }),
      { ...JOB_OF_ESTIMATE, on: true, value: (r) => JOB_OF_ESTIMATE.value(r) ?? "Company time" },
      text("status", "Status", "status", { on: true, kind: "status" }),
      num("rate", "Rate", "rate", "money", { on: true }),
      text("payType", "Paid by", "pay_type", { on: true, value: (r) => (r.pay_type === "daily" ? "Day" : "Hour") }),
      text("notes", "Notes", "notes"),
    ],
  },
  {
    id: "crew-pay",
    label: "Crew pay",
    noun: ["payment", "payments"],
    resource: "financial_reports",
    from: "payee_payments",
    base: ["id", "estimate_id"],
    where: [["reversed_at", "is", null]],
    href: estimateHref,
    search: ["reference", "notes"],
    searchNames: [["employee_id", "employees", "name"], ["profile_id", "profiles", "full_name"], ["estimate_id", "estimates", "title"], ["estimate_id", "estimates", "estimate_number"]],
    date: { column: "paid_on", label: "Paid" },
    choice: { label: "All kinds", options: statusOptions("payment_kind", [["pay", "Pay"], ["reimbursement", "Reimbursement"], ["adjustment", "Adjustment"]]) },
    defaultSort: { key: "date", asc: false },
    columns: [
      {
        key: "person", label: "Person", kind: "text", on: true,
        select: ["employee:employees!employee_id(name)", "profile:profiles!profile_id(full_name)"],
        value: (r) => r.employee?.name ?? r.profile?.full_name ?? "Team member",
      },
      num("amount", "Amount", "amount", "money", { on: true, sum: true }),
      date("date", "Paid on", "paid_on", { on: true }),
      text("kind", "Kind", "payment_kind", { on: true, kind: "status" }),
      text("method", "Method", "method", { on: true, kind: "status" }),
      { ...JOB_OF_ESTIMATE, on: true },
      text("reference", "Reference", "reference"),
      date("from", "Period from", "period_start"),
      date("to", "Period to", "period_end"),
      text("notes", "Notes", "notes"),
    ],
  },
  {
    id: "change-orders",
    label: "Change orders",
    noun: ["change order", "change orders"],
    resource: "estimate",
    from: "change_orders",
    base: ["id"],
    where: [LIVE],
    href: (r) => `/change-orders/${r.id}`,
    search: ["change_order_number", "title"],
    searchNames: [["project_id", "projects", "name"], ["estimate_id", "estimates", "title"], ["estimate_id", "estimates", "estimate_number"]],
    date: { column: "created_at", label: "Created", time: true },
    choice: { label: "All statuses", options: statusOptions("status", [["draft", "Draft"], ["pending", "Pending"], ["approved", "Approved"], ["rejected", "Rejected"]]) },
    defaultSort: { key: "created", asc: false },
    columns: [
      text("title", "Change order", "title", { on: true }),
      num("amount", "Amount", "total_amount", "money", { on: true, sum: true }),
      text("status", "Status", "status", { on: true, kind: "status" }),
      linked("project", "Project", "projects", "project_id", { on: true }),
      { ...JOB_OF_ESTIMATE, label: "Estimate" },
      num("tax", "Tax", "tax", "money", { sum: true }),
      text("number", "Number", "change_order_number", { on: true }),
      date("created", "Created", "created_at", { on: true }),
      date("approved", "Approved", "approved_at"),
    ],
  },
  {
    id: "clients",
    label: "Clients",
    noun: ["client", "clients"],
    resource: "workspace",
    from: "clients",
    base: ["id"],
    where: [LIVE],
    href: (r) => `/clients/${r.id}`,
    search: ["name", "phone", "email", "address"],
    searchNames: [],
    date: { column: "created_at", label: "Added", time: true },
    defaultSort: { key: "name", asc: true },
    columns: [
      text("name", "Client", "name", { on: true }),
      text("phone", "Phone", "phone", { on: true }),
      text("email", "Email", "email", { on: true }),
      text("address", "Address", "address", { on: true }),
      date("created", "Added", "created_at", { on: true }),
      text("notes", "Notes", "notes"),
    ],
  },
  {
    id: "subs",
    label: "Subs",
    noun: ["subcontractor", "subcontractors"],
    resource: "subcontractor_assignment",
    from: "subcontractors",
    base: ["id"],
    where: [LIVE],
    href: (r) => `/subcontractors/${r.id}`,
    search: ["name", "company_name", "trade", "phone", "email"],
    searchNames: [],
    defaultSort: { key: "name", asc: true },
    columns: [
      text("name", "Subcontractor", "name", { on: true }),
      text("trade", "Trade", "trade", { on: true }),
      text("phone", "Phone", "phone", { on: true }),
      text("email", "Email", "email", { on: true }),
      text("company", "Company", "company_name", { on: true }),
      text("contact", "Contact", "contact_person"),
      text("notes", "Notes", "notes"),
    ],
  },
  {
    id: "employees",
    label: "Employees",
    noun: ["employee", "employees"],
    resource: "employee",
    from: "employees",
    base: ["id"],
    where: [LIVE],
    href: () => "/employees",
    search: ["name", "phone", "email", "job_title"],
    searchNames: [],
    choice: { label: "Active and inactive", options: [{ id: "active", label: "Active", where: [eq("is_active", "true")] }, { id: "inactive", label: "Inactive", where: [eq("is_active", "false")] }] },
    defaultSort: { key: "name", asc: true },
    columns: [
      text("name", "Employee", "name", { on: true }),
      text("title", "Job title", "job_title", { on: true }),
      text("phone", "Phone", "phone", { on: true }),
      text("email", "Email", "email", { on: true }),
      { key: "active", label: "Active", kind: "text", on: true, select: ["is_active"], value: (r) => (r.is_active ? "Yes" : "No"), sort: "is_active" },
      date("hired", "Hired", "hire_date"),
    ],
  },
];

export interface RecordQuery {
  /** Column keys on screen. */
  columns: string[];
  search: string;
  choice: string | null;
  /** YYYY-MM-DD, both inclusive. */
  from: string | null;
  to: string | null;
  sort: { key: string; asc: boolean };
  page: number;
  pageSize: number;
  /** Today in the business timezone, for overdue invoices. */
  today: string;
}

export interface RecordRow {
  id: UUID;
  href: string | null;
  values: Record<string, RecordValue>;
}

export interface RecordPage {
  rows: RecordRow[];
  /** Matching records across every page. */
  total: number;
  /** Sums over every matching record, when they were read along with the page. */
  sums: Record<string, number> | null;
}

export interface RecordTableService {
  listPage(companyId: UUID, table: RecordTable, query: RecordQuery): Promise<RecordPage>;
  /** Footer sums over every matching record. Null for a job's money, which
   * would mean working out every job (sorting by it does that anyway). */
  sum(companyId: UUID, table: RecordTable, query: RecordQuery): Promise<Record<string, number> | null>;
}

/** Adds up the shown columns that have a footer sum. */
export function sumRows(columns: RecordColumn[], rows: Array<Pick<RecordRow, "values">>): Record<string, number> {
  return Object.fromEntries(
    columns.filter((c) => c.sum).map((c) => [c.key, Math.round(rows.reduce((t, r) => t + (Number(r.values[c.key]) || 0), 0) * 100) / 100])
  );
}
