/**
 * Layer 2 — owns `clients`, the same real table contractor-pwa uses
 * (see .env.local — this app shares that Supabase project). No
 * financial math lives here — a client's totals come from
 * FinancialEngine.getClientFinancials, which composes this service's
 * identity data with everything else, same division of labor as
 * ProjectService.
 */
import type { UUID, AuditedEntity, QueryScope } from "./types";

export type ClientListSort = "name" | "createdAt";

export interface ClientListQuery {
  /** Matches the client's name, email or phone. */
  search: string;
  sort: ClientListSort;
  /** 1-based. */
  page: number;
  pageSize: number;
}

export interface ClientListPage {
  rows: Client[];
  total: number;
}

export interface Client extends AuditedEntity {
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
}

export interface CreateClientInput {
  companyId: UUID;
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
}

export interface ClientService {
  /** `includeDeleted` (default false) — same contract as
   * ProjectService.getById: a soft-deleted client is "not found" for
   * direct fetch/edit purposes, but pass `true` when this client is
   * looked up purely as context for a different, still-active
   * financial record (e.g. an invoice/estimate's "Bill To" name).
   * Financial history is permanent. */
  getById(clientId: UUID, includeDeleted?: boolean): Promise<Client | null>;
  list(scope: QueryScope): Promise<Client[]>;
  /** Id and name of every live client, for lookups that only need a name
   * (a list's "Bill To" column, a search box) and not the full row. */
  listNames(scope: QueryScope): Promise<Array<{ id: UUID; name: string }>>;
  /** One page of the clients list, searched, sorted and counted on the server. */
  listPage(scope: QueryScope, query: ClientListQuery): Promise<ClientListPage>;
  create(input: CreateClientInput): Promise<Client>;
  update(clientId: UUID, changes: Partial<Pick<Client, "name" | "email" | "phone" | "address">>): Promise<Client>;

  /** Required-reason enforcement via ValidationService.validateDeleteReason
   * — same discipline as ProjectService.softDelete. */
  softDelete(clientId: UUID, reason: string): Promise<void>;
  restore(clientId: UUID): Promise<void>;
}
