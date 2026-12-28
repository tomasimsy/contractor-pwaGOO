/**
 * An estimate's or a project's labor is read from its own time entries, not the
 * whole company's. The figures must be exactly what the whole company's gave.
 */
import { describe, test, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createInMemoryServices, createInMemoryStore } from "../lib/services/testing/inMemoryServices";
import { createFinancialEngine } from "../lib/services/financialEngine";
import { createSupabaseTimeEntryService } from "../lib/services/supabase/timeEntryService";
import { applyJobPay, type JobPay } from "../lib/services/jobPay";
import { laborBreakdownByEmployee } from "../lib/services/laborBreakdown";
import type { EmployeeService } from "../lib/services/employeeService";
import type { ValidationService } from "../lib/services/validationService";
import type { UUID } from "../lib/services/types";

const CO = "labor-co";
type Row = Record<string, unknown>;

/** Just enough of the query builder for reads: eq, is, in, order. Counts rows sent back. */
function fakeSupabase(rows: Row[]) {
  const sent = { rows: 0 };
  const from = () => {
    let out = rows;
    const q = {
      select: () => q,
      order: () => q,
      range: () => q,
      eq: (c: string, v: unknown) => ((out = out.filter((r) => r[c] === v)), q),
      is: (c: string, v: unknown) => ((out = out.filter((r) => (r[c] ?? null) === v)), q),
      in: (c: string, v: unknown[]) => ((out = out.filter((r) => v.includes(r[c]))), q),
      then: (done: (r: { data: Row[]; error: null }) => unknown) => {
        sent.rows += out.length;
        return Promise.resolve({ data: out, error: null }).then(done);
      },
    };
    return q;
  };
  return { client: { from } as unknown as SupabaseClient, sent };
}

/** Repeatable pseudo-random numbers. */
function dice(seed: number) {
  return (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
}

async function setUp() {
  const store = createInMemoryStore();
  const base = createInMemoryServices(store);
  const projects: UUID[] = [];
  const estimates: UUID[] = [];
  for (let p = 0; p < 30; p++) {
    const project = await base.projectService.create({ companyId: CO, clientId: "c1", name: `Job ${p}` });
    projects.push(project.id);
    for (let e = 0; e < 1 + (p % 3); e++) {
      const est = await base.estimateService.create({
        companyId: CO, projectId: project.id, clientId: "c1",
        lineItems: [{ category: "labor", name: "Work", description: "", quantity: 1, unitPrice: 5000, taxable: false }],
        markup: 0, discount: 0, taxRate: 0,
      });
      estimates.push(est.id);
      if (estimates.length % 2) store.estimates.get(est.id)!.jobCompletedAt = "2026-02-01T00:00:00Z";
      if (estimates.length % 11 === 0) store.estimates.get(est.id)!.deletedAt = "2026-02-02T00:00:00Z";
    }
  }
  const roll = dice(7);
  const rows: Row[] = Array.from({ length: 900 }, (_, i) => {
    const job = roll(estimates.length + 6);
    return {
      id: `t${i}`, company_id: roll(40) === 0 ? "other-co" : CO, employee_id: `e${roll(8)}`,
      estimate_id: estimates[job] ?? null, work_date: `2026-01-${String(1 + roll(28)).padStart(2, "0")}`,
      started_at: null, ended_at: null, hours: roll(30) === 0 ? null : 1 + roll(900) / 100, rate: 21.37 + roll(200),
      pay_type: roll(2) ? "daily" : "hourly", notes: null, status: roll(4) ? "approved" : "submitted",
      created_at: "2026-01-01T00:00:00Z", deleted_at: roll(15) === 0 ? "2026-01-30T00:00:00Z" : null,
    };
  });
  const jobPays: JobPay[] = estimates.flatMap((estimateId, i) =>
    i % 3 === 0 ? [{ estimateId, employeeId: `e${i % 8}`, amount: 100.33 + i, mode: i % 2 ? "add" : "replace" }] : []
  );
  const { client, sent } = fakeSupabase(rows);
  const timeEntryService = createSupabaseTimeEntryService(client, {} as ValidationService, async () => null);
  const employeeService = {
    listJobPays: async (_co: UUID, ids?: UUID[]) => jobPays.filter((p) => !ids || ids.includes(p.estimateId)),
  } as unknown as EmployeeService;
  const engine = createFinancialEngine({ ...base, timeEntryService, employeeService });

  // What the whole company's rows give, for comparison.
  const all = await timeEntryService.listForCompany({ companyId: CO });
  const completed = new Set(estimates.filter((id) => store.estimates.get(id)!.jobCompletedAt && !store.estimates.get(id)!.deletedAt));
  const whole = applyJobPay(all, jobPays, completed);
  const expected = (id: UUID) =>
    Math.round((all.filter((e) => e.estimateId === id).reduce((t, e) => t + (whole.entryCost.get(e.id) ?? 0), 0) + (whole.jobPayCost.get(id) ?? 0)) * 100) / 100;
  sent.rows = 0;
  return { store, engine, timeEntryService, jobPays, projects, estimates, all, completed, expected, sent };
}

describe("labor read from a job's own rows", () => {
  test("each estimate costs the same as from the whole company's entries, alone and in a batch", async () => {
    const s = await setUp();
    const batch = await s.engine.getEstimateFinancialsBatch(s.estimates);
    let withLabor = 0;
    for (const id of s.estimates) {
      const alone = await s.engine.getEstimateFinancials(id);
      expect(alone.laborCost).toBe(s.expected(id));
      expect(batch.get(id)).toEqual(alone);
      if (alone.laborCost > 0) withLabor++;
    }
    expect(withLabor).toBeGreaterThan(30);
  });

  test("a project, a page of projects and all projects agree", async () => {
    const s = await setUp();
    const all = await s.engine.getFinancialsForProjects(s.projects); // more than a page: reads the company's
    const page = await s.engine.getFinancialsForProjects(s.projects.slice(0, 20));
    for (const id of s.projects.slice(0, 20)) {
      expect(page.get(id)).toEqual(all.get(id));
      expect(await s.engine.getProjectFinancials(id)).toEqual(all.get(id));
    }
  });

  test("the split by person is the same", async () => {
    const s = await setUp();
    for (const id of s.estimates) {
      const opts = { nameById: new Map<string, string>(), estimateIds: new Set([id]), completedEstimateIds: new Set(s.completed.has(id) ? [id] : []) };
      expect(laborBreakdownByEmployee({ ...opts, entries: await s.timeEntryService.listToCostEstimates(CO, [id]), jobPays: s.jobPays.filter((p) => p.estimateId === id) }))
        .toEqual(laborBreakdownByEmployee({ ...opts, entries: s.all, jobPays: s.jobPays }));
    }
  });

  test("one estimate does not read the company's entries", async () => {
    const s = await setUp();
    await s.engine.getEstimateFinancials(s.estimates[0]);
    expect(s.sent.rows).toBeLessThan(s.all.length / 4);
  });
});
