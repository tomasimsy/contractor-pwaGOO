/**
 * Supabase sends at most 1,000 rows per request. Totals and pay are added up
 * from these lists, so they must keep asking until every row has arrived.
 */
import { describe, test, expect } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseTimeEntryService } from "../lib/services/supabase/timeEntryService";
import { createSupabasePaymentService } from "../lib/services/supabase/paymentService";
import type { ValidationService } from "../lib/services/validationService";

/** The real client against a pretend server that stops at 1,000 rows. */
function server(rows: Record<string, unknown>[]) {
  const urls: URL[] = [];
  const client = createClient("http://db.test", "key", {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        urls.push(url);
        const from = Number(url.searchParams.get("offset") ?? 0);
        const limit = Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000);
        const ids = url.searchParams.get("invoice_id")?.match(/inv-\d+/g);
        const found = ids ? rows.filter((r) => ids.includes(r.invoice_id as string)) : rows;
        return new Response(JSON.stringify(found.slice(from, from + limit)), { status: 200, headers: { "content-type": "application/json" } });
      },
    },
  });
  return { client, urls };
}

const entry = (i: number) => ({
  id: `e-${i}`, employee_id: "w1", estimate_id: "est", work_date: "2026-01-01", hours: 1, rate: 10, pay_type: "hourly", status: "approved",
});
const entries = (n: number) => Array.from({ length: n }, (_, i) => entry(i));

describe("lists longer than one request", () => {
  test.each([[0, 1], [999, 1], [1000, 2], [2500, 3]])("%i time entries all arrive, in %i requests", async (count, requests) => {
    const { client, urls } = server(entries(count));
    const rows = await createSupabaseTimeEntryService(client, {} as ValidationService, async () => null).listForPay("co");
    expect(rows.map((r) => r.id)).toEqual(entries(count).map((r) => r.id));
    expect(urls).toHaveLength(requests);
    // Without a last sort that never ties, a row could be on two pages or none.
    for (const url of urls) expect(url.searchParams.get("order")).toMatch(/,id\.asc$/);
  });

  test("a row pushed onto the next page by a new one is counted once", async () => {
    const rows = entries(1500);
    rows.splice(1000, 0, entry(999));
    const { client } = server(rows);
    const read = await createSupabaseTimeEntryService(client, {} as ValidationService, async () => null).listForPay("co");
    expect(read).toHaveLength(1500);
  });

  test("balances of many invoices count every payment, with short URLs", async () => {
    const invoices = Array.from({ length: 1200 }, (_, i) => ({ id: `inv-${i}`, total: 100 }));
    const payments = invoices.flatMap((inv, i) => [0, 1].map((n) => ({ id: `p-${i}-${n}`, invoice_id: inv.id, amount: 30 })));
    const { client, urls } = server(payments);
    const result = await createSupabasePaymentService(client, {} as ValidationService, async () => null).getSummariesForInvoices(invoices);
    expect(Object.values(result).every((s) => s.totalPaid === 60 && s.remainingBalance === 40)).toBe(true);
    expect(Math.max(...urls.map((u) => u.href.length))).toBeLessThan(8000);
  });
});
