-- =====================================================================
-- Standalone calendar appointments / events.
--
-- Phase 2 of the Calendar section. Phase 1 put `projects` (jobs) on a
-- month/week grid. This adds the things that are NOT full jobs — site
-- visits, inspections, meetings — so they can be scheduled and shown on
-- the same calendar next to jobs.
--
-- Shape copied from `projects`/`clients` (the two canonical
-- company-scoped, soft-deletable tables): same audit columns
-- (created_by/updated_by/deleted_by via auth.users, created_at/
-- updated_at, deleted_at/delete_reason), the same three generic triggers
-- (set_audit_fields, log_audit_change, soft_delete_instead), the same
-- RLS shape (company_id = current_company_id() on every verb), and the
-- same partial indexes (WHERE deleted_at IS NULL).
--
--   * No financial columns and no ledger side effects — an appointment
--     is a schedule entry, never a cost or revenue event, so it does not
--     touch financial_transactions and AppointmentService needs no
--     reason math beyond the standard required-reason soft delete.
--   * starts_at/ends_at are timestamptz. ends_at is nullable (a point-
--     in-time or single-day event). all_day marks events whose time of
--     day is not meaningful (the calendar then ignores the clock part).
--   * project_id / client_id / assigned_employee_id are all optional
--     links, ON DELETE SET NULL — removing a job, client or employee
--     must never cascade-delete the calendar entry that referenced it,
--     the same rule projects uses for its own optional FKs.
--
-- ADDITIVE and idempotent: safe to re-run.
-- =====================================================================

begin;

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,

  title text not null,
  type text not null default 'other'
    check (type in ('site_visit', 'inspection', 'meeting', 'other')),

  starts_at timestamptz not null,
  ends_at timestamptz,
  all_day boolean not null default false,

  -- Optional links. SET NULL on delete: the schedule entry outlives the
  -- thing it pointed at, same as projects' own optional FKs.
  project_id uuid references public.projects(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  assigned_employee_id uuid references public.employees(id) on delete set null,

  notes text,

  -- Standard audit / soft-delete columns, identical to `projects`.
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  deleted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  delete_reason text,

  -- ends_at, when present, must not precede starts_at.
  constraint appointments_ends_after_starts
    check (ends_at is null or ends_at >= starts_at)
);

comment on table public.appointments is
  'Standalone calendar events that are not full jobs — site visits, inspections, meetings. Company-scoped, soft-deletable, shown on the Calendar alongside projects. Holds no financial data and writes no ledger rows.';
comment on column public.appointments.type is
  'site_visit | inspection | meeting | other. Drives the calendar chip colour.';
comment on column public.appointments.all_day is
  'When true the time-of-day part of starts_at/ends_at is not meaningful; the calendar shows it as an all-day event.';
comment on column public.appointments.delete_reason is
  'Required by ValidationService.validateDeleteReason at the application layer for any user-initiated delete; nullable at the column level only as a safety net for the soft-delete trigger''s stray-DELETE interception path, same convention as projects.';

-- Indexes mirror projects': company scoping and the common lookups, all
-- partial on (deleted_at IS NULL) so the hot path never scans tombstones.
create index if not exists appointments_company_id_idx
  on public.appointments using btree (company_id) where (deleted_at is null);
create index if not exists appointments_starts_at_idx
  on public.appointments using btree (company_id, starts_at) where (deleted_at is null);
create index if not exists appointments_project_id_idx
  on public.appointments using btree (project_id) where (deleted_at is null);
create index if not exists appointments_client_id_idx
  on public.appointments using btree (client_id) where (deleted_at is null);
create index if not exists appointments_assigned_employee_id_idx
  on public.appointments using btree (assigned_employee_id) where (deleted_at is null);

-- The same three generic triggers every audited, soft-deletable table
-- carries (see projects). set_audit_fields populates created_by/
-- updated_by/timestamps; log_audit_change writes audit_logs; and
-- soft_delete_instead turns a real DELETE into deleted_at = now().
drop trigger if exists trg_audit_fields on public.appointments;
create trigger trg_audit_fields
  before insert or update on public.appointments
  for each row execute function public.set_audit_fields();

drop trigger if exists trg_audit_log on public.appointments;
create trigger trg_audit_log
  after insert or delete or update on public.appointments
  for each row execute function public.log_audit_change();

drop trigger if exists trg_soft_delete on public.appointments;
create trigger trg_soft_delete
  before delete on public.appointments
  for each row execute function public.soft_delete_instead();

-- RLS: company isolation on every verb, exactly as projects/clients.
alter table public.appointments enable row level security;

drop policy if exists appointments_select on public.appointments;
create policy appointments_select on public.appointments
  for select using (company_id = public.current_company_id());

drop policy if exists appointments_insert on public.appointments;
create policy appointments_insert on public.appointments
  for insert with check (company_id = public.current_company_id());

drop policy if exists appointments_update on public.appointments;
create policy appointments_update on public.appointments
  for update using (company_id = public.current_company_id());

drop policy if exists appointments_delete on public.appointments;
create policy appointments_delete on public.appointments
  for delete using (company_id = public.current_company_id());

commit;
