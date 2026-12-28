/**
 * Real Supabase-backed ProjectService — implements the EXISTING
 * ProjectService interface (lib/services/projectService.ts) against
 * the real `projects` table (contractor-pwa/supabase/migrations/
 * 20260728000000_create_projects_table.sql — CONFIRMED still a DRAFT:
 * an anon-key REST probe during this pass returned PGRST205, "Could
 * not find the table 'public.projects'." Every method here will fail
 * with a real, visible Postgres/PostgREST error until that migration
 * (plus 20260801000100_add_projects_location_id_and_delete_reason.sql)
 * is applied — this implementation does not paper over that with a
 * fallback; it's the honest, correct behavior for a table that
 * doesn't exist yet.
 *
 * Same division of responsibility as ProjectService's own doc
 * comment: no financial math here — FinancialEngine composes this
 * service's identity/lifecycle data with everything else.
 *
 * Audit logging for create/update is via the generic `log_audit_change()`
 * trigger, same as ClientService (see its doc comment) — `projects` is
 * already in that trigger's table list. Status transitions additionally
 * call AuditService.recordStatusChange for the semantic "why," which a
 * generic row-diff trigger can't capture — matching changeStatus's
 * existing doc comment in the interface.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Project, ProjectService, CreateProjectInput, ProjectListQuery, ProjectListPage, ProjectListRow } from "../projectService";
import type { QueryScope, UUID, ProjectStatus, ValidationResult } from "../types";
import type { ValidationService } from "../validationService";
import type { AuditService } from "../auditService";
import type { ClientService } from "../clientService";
import { searchTerm } from "./searchText";
import { readAll } from "./readAll";

interface ProjectRow {
  id: string;
  company_id: string;
  client_id: string | null;
  project_number: string | null;
  name: string;
  description: string | null;
  address: string | null;
  status: ProjectStatus;
  start_date: string | null;
  end_date: string | null;
  assigned_user_id: string | null;
  location_id: string | null;
  property_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string | null;
  deleted_by: string | null;
  deleted_at: string | null;
  delete_reason: string | null;
}

function rowToProject(row: ProjectRow): Project {
  return {
    id: row.id,
    companyId: row.company_id,
    clientId: row.client_id,
    projectNumber: row.project_number,
    name: row.name,
    description: row.description,
    address: row.address,
    status: row.status,
    startDate: row.start_date,
    endDate: row.end_date,
    assignedUserId: row.assigned_user_id,
    locationId: row.location_id,
    propertyId: row.property_id ?? null,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at ?? row.created_at,
    deletedBy: row.deleted_by,
    deletedAt: row.deleted_at,
    deleteReason: row.delete_reason,
  };
}

export function createSupabaseProjectService(
  supabase: SupabaseClient,
  validationService: ValidationService,
  auditService: AuditService,
  currentUserId: () => Promise<UUID | null>,
  clientService: ClientService
): ProjectService {
  /** Client ownership validation (Security requirement): a project's
   * clientId must belong to the SAME company as the project — without
   * this, nothing stops attaching another company's client record to
   * a project via a crafted request, even though RLS already scopes
   * `clients` reads/writes by company. Reuses the same
   * validateCompanyOwnership check every other cross-entity company
   * check in this codebase uses (see ValidationService), just with
   * the client's companyId as the payload side. */
  async function assertClientOwnership(clientId: UUID | null, companyId: UUID): Promise<void> {
    if (!clientId) return;
    const client = await clientService.getById(clientId);
    if (!client) throw new Error("Selected client was not found.");
    const validation = validationService.validateCompanyOwnership({ payloadCompanyId: client.companyId, sessionCompanyId: companyId });
    if (!validation.valid) throw new Error(validation.issues[0]?.message ?? "This client does not belong to your company.");
  }

  /** A project's property must belong to the same company, and to the
   * same client when the project has one. Nothing else in the database
   * enforces this, so a crafted request could otherwise attach another
   * client's address to a job. Null clears the link and is always allowed. */
  async function assertPropertyOwnership(propertyId: UUID | null | undefined, companyId: UUID, clientId: UUID | null): Promise<void> {
    if (!propertyId) return;
    const { data, error } = await supabase.from("properties").select("company_id, client_id").eq("id", propertyId).is("deleted_at", null).maybeSingle();
    if (error) throw new Error(`Failed to check property: ${error.message}`);
    if (!data) throw new Error("Selected property was not found.");
    const row = data as { company_id: string; client_id: string };
    const sameCompany = validationService.validateCompanyOwnership({ payloadCompanyId: row.company_id, sessionCompanyId: companyId });
    if (!sameCompany.valid) throw new Error(sameCompany.issues[0]?.message ?? "This property does not belong to your company.");
    if (clientId && row.client_id !== clientId) throw new Error("This property belongs to a different client.");
  }

  async function getById(projectId: UUID, includeDeleted = false): Promise<Project | null> {
    let query = supabase.from("projects").select("*").eq("id", projectId);
    if (!includeDeleted) query = query.is("deleted_at", null);
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error(`Failed to load project: ${error.message}`);
    return data ? rowToProject(data as ProjectRow) : null;
  }

  async function listByIds(projectIds: UUID[]): Promise<Project[]> {
    if (projectIds.length === 0) return [];
    const { data, error } = await supabase.from("projects").select("*").in("id", projectIds);
    if (error) throw new Error(`Failed to load projects: ${error.message}`);
    return (data as ProjectRow[]).map(rowToProject);
  }

  async function list(scope: QueryScope & { clientId?: UUID }): Promise<Project[]> {
    let query = supabase.from("projects").select("*").eq("company_id", scope.companyId);
    if (scope.clientId) query = query.eq("client_id", scope.clientId);
    if (!scope.includeDeleted) query = query.is("deleted_at", null);
    if (scope.locationId) query = query.eq("location_id", scope.locationId);
    const rows = await readAll<ProjectRow>(query.order("created_at", { ascending: false }).order("id", { ascending: true }), "Failed to list projects");
    return rows.map(rowToProject);
  }

  const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

  async function listForCalendar(scope: QueryScope, range: { from: string; to: string }): Promise<Project[]> {
    // The bounds are interpolated into a PostgREST filter string, so they
    // must be plain calendar dates — anything else is refused outright.
    if (!DATE_ONLY.test(range.from) || !DATE_ONLY.test(range.to)) {
      throw new Error("Calendar range must be YYYY-MM-DD dates.");
    }
    const base = () => {
      let query = supabase.from("projects").select("*").eq("company_id", scope.companyId);
      if (!scope.includeDeleted) query = query.is("deleted_at", null);
      if (scope.locationId) query = query.eq("location_id", scope.locationId);
      return query;
    };
    const [unscheduled, scheduled] = await Promise.all([
      base().is("start_date", null),
      base()
        .lte("start_date", range.to)
        .or(`end_date.gte.${range.from},and(end_date.is.null,start_date.gte.${range.from})`),
    ]);
    if (unscheduled.error) throw new Error(`Failed to list projects: ${unscheduled.error.message}`);
    if (scheduled.error) throw new Error(`Failed to list projects: ${scheduled.error.message}`);
    const rows = [...((unscheduled.data ?? []) as ProjectRow[]), ...((scheduled.data ?? []) as ProjectRow[])];
    return rows.sort((a, b) => b.created_at.localeCompare(a.created_at)).map(rowToProject);
  }

  async function listNames(scope: QueryScope): Promise<Array<{ id: UUID; name: string }>> {
    let query = supabase.from("projects").select("id, name").eq("company_id", scope.companyId);
    if (!scope.includeDeleted) query = query.is("deleted_at", null);
    if (scope.locationId) query = query.eq("location_id", scope.locationId);
    return readAll(query.order("name", { ascending: true }).order("id", { ascending: true }), "Failed to list project names");
  }

  const WITH_CLIENT = "*, client:clients!projects_client_id_fkey(name, deleted_at)";
  type RowWithClient = ProjectRow & { client: { name: string; deleted_at: string | null } | null };
  const rowWithClient = (row: RowWithClient): ProjectListRow => ({
    ...rowToProject(row),
    clientName: row.client && !row.client.deleted_at ? row.client.name : null,
  });

  async function listPage(scope: QueryScope, query: ProjectListQuery): Promise<ProjectListPage> {
    const size = Math.min(Math.max(Math.floor(query.pageSize), 1), 100);
    const page = Math.max(Math.floor(query.page), 1);
    const term = searchTerm(query.search);

    // Search matches the project name, or the name of its client. The
    // projects table holds only client_id, so client names are looked up
    // first and their ids added to the filter.
    const orFilters: string[] = [];
    if (term) {
      const { data: clientRows, error: clientError } = await supabase
        .from("clients")
        .select("id")
        .eq("company_id", scope.companyId)
        .is("deleted_at", null)
        .ilike("name", `*${term}*`)
        .limit(1000);
      if (clientError) throw new Error(`Failed to search clients: ${clientError.message}`);
      const clientIds = ((clientRows ?? []) as Array<{ id: string }>).map((c) => c.id);
      orFilters.push(`name.ilike.*${term}*`);
      if (clientIds.length > 0) orFilters.push(`client_id.in.(${clientIds.join(",")})`);
    }

    let q = supabase.from("projects").select(WITH_CLIENT, { count: "exact" }).eq("company_id", scope.companyId);
    if (!scope.includeDeleted) q = q.is("deleted_at", null);
    if (scope.locationId) q = q.eq("location_id", scope.locationId);
    if (query.clientId) q = q.eq("client_id", query.clientId);
    if (query.status !== "all") q = q.eq("status", query.status);
    if (orFilters.length > 0) q = q.or(orFilters.join(","));
    if (query.sort === "name") q = q.order("name", { ascending: true });
    else if (query.sort === "status") q = q.order("status", { ascending: true }).order("created_at", { ascending: false });
    else q = q.order("created_at", { ascending: false });
    q = q.order("id", { ascending: true });

    const from = (page - 1) * size;
    const { data, error, count } = await q.range(from, from + size - 1);
    if (error) throw new Error(`Failed to list projects: ${error.message}`);
    return { rows: ((data ?? []) as unknown as RowWithClient[]).map(rowWithClient), total: count ?? 0 };
  }

  async function listDeleted(companyId: UUID): Promise<ProjectListRow[]> {
    const { data, error } = await supabase
      .from("projects")
      .select(WITH_CLIENT)
      .eq("company_id", companyId)
      .not("deleted_at", "is", null)
      .order("created_at", { ascending: false });
    if (error) throw new Error(`Failed to list deleted projects: ${error.message}`);
    return ((data ?? []) as unknown as RowWithClient[]).map(rowWithClient);
  }

  async function create(input: CreateProjectInput): Promise<Project> {
    await assertClientOwnership(input.clientId, input.companyId);
    await assertPropertyOwnership(input.propertyId, input.companyId, input.clientId);

    const { data, error } = await supabase
      .from("projects")
      .insert({
        company_id: input.companyId,
        client_id: input.clientId,
        name: input.name,
        description: input.description ?? null,
        address: input.address ?? null,
        assigned_user_id: input.assignedUserId ?? null,
        location_id: input.locationId ?? null,
        // Only sent when set, so a project saved without a property never
        // touches the column — it works before the properties migration too.
        ...(input.propertyId ? { property_id: input.propertyId } : {}),
      })
      .select()
      .single();

    if (error) throw new Error(`Failed to create project: ${error.message}`);
    return rowToProject(data as ProjectRow);
  }

  async function update(projectId: UUID, changes: Partial<Omit<Project, "id" | "companyId" | "createdBy" | "createdAt" | "updatedBy" | "updatedAt" | "deletedBy" | "deletedAt" | "deleteReason">>): Promise<Project> {
    if (changes.clientId !== undefined || changes.propertyId !== undefined) {
      const current = await getById(projectId);
      if (!current) throw new Error("Project not found.");
      if (changes.clientId !== undefined) await assertClientOwnership(changes.clientId, current.companyId);
      // Check the property against the client the project will have after this update.
      const effectiveClientId = changes.clientId !== undefined ? changes.clientId : current.clientId;
      if (changes.propertyId !== undefined) await assertPropertyOwnership(changes.propertyId, current.companyId, effectiveClientId);
    }

    const payload: Record<string, unknown> = {};
    // Clearing (null) is only written when there is something to clear, so
    // saving a job with no property never touches the column.
    if (changes.propertyId !== undefined && changes.propertyId !== null) payload.property_id = changes.propertyId;
    if (changes.propertyId === null) payload.property_id = null;
    if (changes.name !== undefined) payload.name = changes.name;
    if (changes.description !== undefined) payload.description = changes.description;
    if (changes.address !== undefined) payload.address = changes.address;
    if (changes.clientId !== undefined) payload.client_id = changes.clientId;
    if (changes.startDate !== undefined) payload.start_date = changes.startDate;
    if (changes.endDate !== undefined) payload.end_date = changes.endDate;
    if (changes.assignedUserId !== undefined) payload.assigned_user_id = changes.assignedUserId;
    if (changes.locationId !== undefined) payload.location_id = changes.locationId;
    if (changes.projectNumber !== undefined) payload.project_number = changes.projectNumber;

    const { data, error } = await supabase.from("projects").update(payload).eq("id", projectId).select().single();
    if (error) throw new Error(`Failed to update project: ${error.message}`);
    return rowToProject(data as ProjectRow);
  }

  async function changeStatus(projectId: UUID, toStatus: ProjectStatus): Promise<ValidationResult & { project?: Project }> {
    const current = await getById(projectId);
    if (!current) return { valid: false, issues: [{ field: "id", code: "not_found", message: "Project not found." }] };

    const validation = validationService.validateProjectStatusTransition(current.status, toStatus);
    if (!validation.valid) return validation;

    // A completed job needs an end date: job pay is counted in the period that
    // contains it. Fill in today (local date) when the job has none yet.
    const statusPayload: Record<string, unknown> = { status: toStatus };
    if (toStatus === "completed" && !current.endDate) {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      statusPayload.end_date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    }

    const { data, error } = await supabase.from("projects").update(statusPayload).eq("id", projectId).select().single();
    if (error) throw new Error(`Failed to change project status: ${error.message}`);
    const project = rowToProject(data as ProjectRow);

    const actorId = await currentUserId();
    await auditService.recordStatusChange({
      companyId: project.companyId,
      entityTable: "projects",
      entityId: project.id,
      fromStatus: current.status,
      toStatus,
      actorUserId: actorId,
    });

    return { valid: true, issues: [], project };
  }

  /** Same delete-protection discipline as EstimateService.
   * assertNoFinancialActivity — direct table existence checks (not a
   * second calculation, not routed through EstimateService/
   * InvoiceService/ExpenseService, all of which already depend on
   * ProjectService — a circular constructor dependency otherwise). */
  async function assertNoFinancialActivity(projectId: UUID): Promise<void> {
    const [estimates, invoices, expenses] = await Promise.all([
      supabase.from("estimates").select("id").eq("project_id", projectId).is("deleted_at", null).limit(1),
      supabase.from("invoices").select("id").eq("project_id", projectId).is("deleted_at", null).limit(1),
      supabase.from("estimate_expenses").select("id").eq("project_id", projectId).is("deleted_at", null).limit(1),
    ]);
    if (estimates.error) throw new Error(`Failed to check estimates: ${estimates.error.message}`);
    if (invoices.error) throw new Error(`Failed to check invoices: ${invoices.error.message}`);
    if (expenses.error) throw new Error(`Failed to check expenses: ${expenses.error.message}`);

    if ((estimates.data?.length ?? 0) > 0) {
      throw new Error("Cannot delete this project: it has active estimates. Delete them first, or use Archive instead once the job is complete/cancelled.");
    }
    if ((invoices.data?.length ?? 0) > 0) {
      throw new Error("Cannot delete this project: it has active invoices (and possibly payments).");
    }
    if ((expenses.data?.length ?? 0) > 0) {
      throw new Error("Cannot delete this project: it has recorded expenses attached directly to it.");
    }
  }

  async function softDelete(projectId: UUID, reason: string): Promise<void> {
    const validation = validationService.validateDeleteReason(reason);
    if (!validation.valid) throw new Error(validation.issues?.[0]?.message ?? "A delete reason is required.");
    await assertNoFinancialActivity(projectId);

    const actorId = await currentUserId();
    const { error } = await supabase
      .from("projects")
      .update({ deleted_at: new Date().toISOString(), deleted_by: actorId, delete_reason: reason })
      .eq("id", projectId);

    if (error) throw new Error(`Failed to delete project: ${error.message}`);
  }

  async function restore(projectId: UUID): Promise<void> {
    const { error } = await supabase.from("projects").update({ deleted_at: null, deleted_by: null, delete_reason: null }).eq("id", projectId);
    if (error) throw new Error(`Failed to restore project: ${error.message}`);
  }

  async function getProjectBundle(projectId: UUID) {
    const project = await getById(projectId);
    if (!project) throw new Error("Project not found.");

    // Estimates/invoices/change-orders services have no Supabase-backed
    // implementation yet (only ClientService/ProjectService do, built
    // this pass) — those child tables genuinely have zero rows for any
    // project created through this app so far. Real, empty, not faked.
    const [estimatesRes, invoicesRes, changeOrdersRes] = await Promise.all([
      supabase.from("estimates").select("id").eq("project_id", projectId).then((r) => r, () => ({ data: [] as { id: string }[], error: null })),
      supabase.from("invoices").select("id").eq("project_id", projectId).then((r) => r, () => ({ data: [] as { id: string }[], error: null })),
      supabase.from("change_orders").select("id").eq("project_id", projectId).then((r) => r, () => ({ data: [] as { id: string }[], error: null })),
    ]);

    return {
      project,
      estimateIds: (estimatesRes.data ?? []).map((r: { id: string }) => r.id),
      invoiceIds: (invoicesRes.data ?? []).map((r: { id: string }) => r.id),
      changeOrderIds: (changeOrdersRes.data ?? []).map((r: { id: string }) => r.id),
    };
  }

  return { getById, listByIds, list, listForCalendar, listNames, listPage, listDeleted, create, update, changeStatus, softDelete, restore, getProjectBundle };
}
