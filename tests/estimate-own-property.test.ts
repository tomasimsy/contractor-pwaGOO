/**
 * A project can be done at several of a client's properties, so each
 * estimate may carry its own property (estimates.property_id). It is only
 * saved when it differs from the project's own property; otherwise the
 * estimate reads the project's property, exactly as before.
 */
import { describe, test, expect, beforeEach } from "vitest";
import { createInMemoryServices, createInMemoryStore, type InMemoryServices } from "../lib/services/testing/inMemoryServices";
import { createEstimateForClient } from "../lib/services/estimateCreationWorkflow";
import { estimateJobPropertyId } from "../lib/services/estimateService";
import type { Property } from "../lib/services/propertyService";

const COMPANY_ID = "own-property-co";
const CLIENT_ID = "client-1";

let services: InMemoryServices;
let lake: Property;
let oak: Property;

beforeEach(async () => {
  services = createInMemoryServices(createInMemoryStore());
  lake = await services.propertyService.create({ companyId: COMPANY_ID, clientId: CLIENT_ID, street: "4 Shore Rd" });
  oak = await services.propertyService.create({ companyId: COMPANY_ID, clientId: CLIENT_ID, street: "12 Oak St" });
});

const deps = () => ({ projectService: services.projectService, estimateService: services.estimateService });
const input = () => ({
  companyId: COMPANY_ID, clientId: CLIENT_ID, clientName: "Maria", title: "Roof",
  lineItems: [], markup: 0, discount: 0, taxRate: 0,
});

describe("estimate property", () => {
  test("chosen project + another property: project kept, property saved on the estimate", async () => {
    const job = await services.projectService.create({ companyId: COMPANY_ID, clientId: CLIENT_ID, name: "Job", propertyId: lake.id });
    const { estimate } = await createEstimateForClient(deps(), { ...input(), projectId: job.id, property: oak });
    expect(estimate.projectId).toBe(job.id);
    expect(estimate.propertyId).toBe(oak.id);
    expect((await services.projectService.getById(job.id))?.propertyId).toBe(lake.id);
    expect(estimateJobPropertyId(estimate, job)).toBe(oak.id);
  });

  test("chosen project + its own property: nothing saved on the estimate (reads as before)", async () => {
    const job = await services.projectService.create({ companyId: COMPANY_ID, clientId: CLIENT_ID, name: "Job", propertyId: lake.id });
    const { estimate } = await createEstimateForClient(deps(), { ...input(), projectId: job.id, property: lake });
    expect(estimate.propertyId ?? null).toBeNull();
    expect(estimateJobPropertyId(estimate, job)).toBe(lake.id);
  });

  test("Auto + property: job at that property, nothing extra saved on the estimate", async () => {
    const { estimate, project } = await createEstimateForClient(deps(), { ...input(), property: oak });
    expect(project?.propertyId).toBe(oak.id);
    expect(estimate.propertyId ?? null).toBeNull();
  });

  test("no property chosen: estimate has none and reads the project's", async () => {
    const job = await services.projectService.create({ companyId: COMPANY_ID, clientId: CLIENT_ID, name: "Job", propertyId: lake.id });
    const { estimate } = await createEstimateForClient(deps(), { ...input(), projectId: job.id });
    expect(estimate.propertyId ?? null).toBeNull();
    expect(estimateJobPropertyId(estimate, job)).toBe(lake.id);
  });

  test("update sets and clears the estimate's own property", async () => {
    const job = await services.projectService.create({ companyId: COMPANY_ID, clientId: CLIENT_ID, name: "Job", propertyId: lake.id });
    const { estimate } = await createEstimateForClient(deps(), { ...input(), projectId: job.id });
    expect((await services.estimateService.update(estimate.id, { propertyId: oak.id })).propertyId).toBe(oak.id);
    expect(Array.from((await services.estimateService.propertyIdsFor([estimate.id])).values())).toEqual([oak.id]);
    expect((await services.estimateService.update(estimate.id, { propertyId: null })).propertyId).toBeNull();
  });
});
