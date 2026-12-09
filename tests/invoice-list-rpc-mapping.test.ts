import { describe, test, expect, vi } from "vitest";
import { createSupabaseInvoiceService } from "../lib/services/supabase/invoiceService";

/**
 * The Supabase invoice service sends the list to list_invoices_page and
 * invoice_list_summary and maps what comes back. These tests use a stub
 * client shaped like the functions' real output (column names and the
 * numeric values PostgREST returns), so the mapping is checked without a
 * database.
 */
const COMPANY = "00000000-0000-0000-0000-00000000000a";

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "11111111-1111-1111-1111-111111111111",
  company_id: COMPANY,
  project_id: "22222222-2222-2222-2222-222222222222",
  estimate_id: null,
  client_id: "33333333-3333-3333-3333-333333333333",
  invoice_number: "INV-1001",
  issue_date: "2027-01-05",
  due_date: "2027-03-01",
  created_at: "2026-06-01T01:00:00",
  total: 200,
  lifecycle_status: "sent",
  status: "overdue",
  amount_paid: 50,
  remaining_balance: 150,
  project_name: "Kitchen remodel",
  client_name: "Smith Roofing",
  estimate_title: null,
  total_count: 4,
  ...overrides,
});

function stubClient(rpc: (name: string, args: Record<string, unknown>) => { data: unknown; error: { message: string } | null }) {
  return { rpc: vi.fn(async (name: string, args: Record<string, unknown>) => rpc(name, args)) } as never;
}

function service(client: never) {
  return createSupabaseInvoiceService(client, {} as never, {} as never, async () => null, {} as never, {} as never);
}

describe("invoice list RPC mapping", () => {
  test("listPage sends the query as the function's arguments", async () => {
    const client = stubClient(() => ({ data: [], error: null }));

    await service(client).listPage({ companyId: COMPANY }, {
      tab: "open",
      search: "smith",
      sort: "dueDate",
      page: 3,
      pageSize: 15,
      today: "2027-03-10",
    });

    expect((client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalledWith("list_invoices_page", {
      p_company_id: COMPANY,
      p_today: "2027-03-10",
      p_tab: "open",
      p_search: "smith",
      p_sort: "dueDate",
      p_page: 3,
      p_page_size: 15,
    });
  });

  test("listPage maps rows to camelCase, numbers and names, and takes the total from the rows", async () => {
    const client = stubClient(() => ({ data: [row(), row({ id: "44444444-4444-4444-4444-444444444444", invoice_number: null, total_count: 4 })], error: null }));

    const page = await service(client).listPage({ companyId: COMPANY }, {
      tab: "all", search: "", sort: "createdAt", page: 1, pageSize: 50, today: "2027-03-10",
    });

    expect(page.total).toBe(4);
    expect(page.rows[0]).toEqual({
      id: "11111111-1111-1111-1111-111111111111",
      companyId: COMPANY,
      projectId: "22222222-2222-2222-2222-222222222222",
      estimateId: null,
      clientId: "33333333-3333-3333-3333-333333333333",
      invoiceNumber: "INV-1001",
      issueDate: "2027-01-05",
      dueDate: "2027-03-01",
      createdAt: "2026-06-01T01:00:00",
      total: 200,
      lifecycleStatus: "sent",
      status: "overdue",
      amountPaid: 50,
      remainingBalance: 150,
      projectName: "Kitchen remodel",
      clientName: "Smith Roofing",
      estimateTitle: null,
      closedOutAt: null,
    });
    expect(page.rows[1].invoiceNumber).toBe("");
  });

  test("numeric values that arrive as strings are read as numbers", async () => {
    const client = stubClient(() => ({ data: [row({ total: "200.00", amount_paid: "50.00", remaining_balance: "150.00", total_count: "1" })], error: null }));

    const page = await service(client).listPage({ companyId: COMPANY }, {
      tab: "all", search: "", sort: "total", page: 1, pageSize: 50, today: "2027-03-10",
    });

    expect(page.rows[0].total).toBe(200);
    expect(page.rows[0].remainingBalance).toBe(150);
    expect(page.total).toBe(1);
  });

  test("an empty page reports a total of zero", async () => {
    const client = stubClient(() => ({ data: [], error: null }));

    const page = await service(client).listPage({ companyId: COMPANY }, {
      tab: "all", search: "", sort: "createdAt", page: 9, pageSize: 50, today: "2027-03-10",
    });

    expect(page).toEqual({ rows: [], total: 0 });
  });

  test("a database error is raised, not swallowed", async () => {
    const client = stubClient(() => ({ data: null, error: { message: "Unknown invoice tab: nope" } }));

    await expect(
      service(client).listPage({ companyId: COMPANY }, { tab: "all", search: "", sort: "createdAt", page: 1, pageSize: 50, today: "2027-03-10" }),
    ).rejects.toThrow("Unknown invoice tab: nope");
  });

  test("listSummary maps the one summary row to counts and totals", async () => {
    const client = stubClient((name) => {
      expect(name).toBe("invoice_list_summary");
      return {
        data: [{
          all_count: 132, open_count: 59, draft_count: 7, paid_count: 26, cancelled_count: 24, void_count: 16, closed_out_count: 41,
          outstanding_amount: "114770.30", outstanding_count: 52,
          overdue_amount: 73015.55, overdue_count: 30,
          drafts_amount: 38100, drafts_count: 7,
          paid_in_full_amount: "117116.25", paid_in_full_count: 26,
        }],
        error: null,
      };
    });

    const summary = await service(client).listSummary(COMPANY, "2027-03-10");

    expect(summary.counts).toEqual({ all: 132, open: 59, draft: 7, paid: 26, cancelled: 24, void: 16, closed_out: 41 });
    expect(summary.outstanding).toEqual({ amount: 114770.3, count: 52 });
    expect(summary.overdue).toEqual({ amount: 73015.55, count: 30 });
    expect(summary.drafts).toEqual({ amount: 38100, count: 7 });
    expect(summary.paidInFull).toEqual({ amount: 117116.25, count: 26 });
  });
});
