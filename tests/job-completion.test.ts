/**
 * Job completion is per estimate (owner decisions Dec 17 2026, master
 * spec R1 and R2): completing one job never completes another job in the
 * same project, the project only follows once every job is done, and
 * archiving never un-earns pay.
 */
import { describe, test, expect, beforeEach } from "vitest";
import { createInMemoryServices, createInMemoryStore, type InMemoryServices } from "../lib/services/testing/inMemoryServices";
import { completeJob, reopenJob } from "../lib/services/jobCompletion";
import { isJobComplete } from "../lib/services/financialCalculations";

const COMPANY = "job-completion-co";
let services: InMemoryServices;

beforeEach(() => {
  services = createInMemoryServices(createInMemoryStore());
});

async function projectWithTwoJobs() {
  const project = await services.projectService.create({ companyId: COMPANY, clientId: "c1", name: "Shared legacy project" });
  await services.projectService.changeStatus(project.id, "active");
  await services.projectService.changeStatus(project.id, "in_progress");
  const line = [{ category: "material" as const, name: "Scope", description: null, quantity: 1, unitPrice: 1000, taxable: false }];
  const a = await services.estimateService.create({ companyId: COMPANY, projectId: project.id, clientId: "c1", title: "Roof", lineItems: line, markup: 0, discount: 0, taxRate: 0 });
  const b = await services.estimateService.create({ companyId: COMPANY, projectId: project.id, clientId: "c1", title: "Gutters", lineItems: line, markup: 0, discount: 0, taxRate: 0 });
  return { project, a, b };
}

const deps = () => ({ estimateService: services.estimateService, projectService: services.projectService });

describe("completeJob", () => {
  test("completes only that job; the other job in the project stays open (R2)", async () => {
    const { project, a, b } = await projectWithTwoJobs();
    const result = await completeJob(deps(), a.id);

    expect(isJobComplete(result.estimate)).toBe(true);
    expect(isJobComplete(await services.estimateService.getById(b.id))).toBe(false);
    expect((await services.projectService.getById(project.id))?.status).toBe("in_progress");
  });

  test("the project follows once every job in it is complete", async () => {
    const { project, a, b } = await projectWithTwoJobs();
    await completeJob(deps(), a.id);
    await completeJob(deps(), b.id);
    expect((await services.projectService.getById(project.id))?.status).toBe("completed");
  });

  test("reopening a job reopens a completed project but leaves the other job complete", async () => {
    const { project, a, b } = await projectWithTwoJobs();
    await completeJob(deps(), a.id);
    await completeJob(deps(), b.id);
    await reopenJob(deps(), a.id);

    expect(isJobComplete(await services.estimateService.getById(a.id))).toBe(false);
    expect(isJobComplete(await services.estimateService.getById(b.id))).toBe(true);
    expect((await services.projectService.getById(project.id))?.status).toBe("in_progress");
  });

  test("archiving the project keeps the job complete, so its pay stays earned (R1)", async () => {
    const { project, a, b } = await projectWithTwoJobs();
    await completeJob(deps(), a.id);
    await completeJob(deps(), b.id);
    const archived = await services.projectService.changeStatus(project.id, "archived");
    expect(archived.valid).toBe(true);
    expect(isJobComplete(await services.estimateService.getById(a.id))).toBe(true);
  });

  test("a project still in draft is walked forward to completed", async () => {
    const project = await services.projectService.create({ companyId: COMPANY, clientId: "c1", name: "Draft" });
    const line = [{ category: "material" as const, name: "Scope", description: null, quantity: 1, unitPrice: 1000, taxable: false }];
    const e = await services.estimateService.create({ companyId: COMPANY, projectId: project.id, clientId: "c1", title: "Roof", lineItems: line, markup: 0, discount: 0, taxRate: 0 });
    await completeJob(deps(), e.id);
    expect((await services.projectService.getById(project.id))?.status).toBe("completed");
  });
});

describe("isJobComplete", () => {
  test("reads only the job marker", () => {
    expect(isJobComplete({ jobCompletedAt: "2026-12-17T10:00:00Z" })).toBe(true);
    expect(isJobComplete({ jobCompletedAt: null })).toBe(false);
    expect(isJobComplete({})).toBe(false);
    expect(isJobComplete(null)).toBe(false);
  });
});
