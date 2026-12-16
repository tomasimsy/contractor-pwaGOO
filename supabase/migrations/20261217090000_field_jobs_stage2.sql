-- =====================================================================
-- Field jobs, stage 2: the job page, field updates and field expenses,
-- and field leads stop seeing prices.
--
-- Needs 20261216120000_field_day.sql first.
--
-- What this migration does:
--   1. public.field_job_status: one row each time a field person taps
--      On the way / Started / Done on a job for a day. Read through RPCs.
--   2. RPCs for the field job page. Each one checks that the signed-in
--      person is on the job (Field agents tab or Employees tab) and
--      returns no prices:
--        field_job(estimate, day)            job details + today's status
--        field_job_set_status(estimate, day, status)
--        my_field_day_status(from, to)       status per job per day (Today)
--        field_job_notes(estimate)           notes feed, add with
--        field_job_add_note(estimate, body)  (writes estimate_notes)
--        field_job_photos(estimate)          photos, add with
--        field_job_add_photo(estimate, path) (writes estimate_photos)
--        field_job_expenses(estimate)        the caller's own expenses,
--        field_job_add_expense(...)          add one (writes estimate_expenses;
--                                            field agents only, not crew)
--        field_job_can_access(estimate)      used by the photo/receipt route
--   3. Field leads lose direct read and write access to prices and
--      payments: a restrictive "field_lead_block" policy, the same shape
--      as the existing employee_block, on estimates, line items,
--      expenses, invoices, payments, change orders and partner pay.
--      Their jobs, notes, photos and own expenses reach them only through
--      the RPCs above. Office roles are not affected.
--
-- What it does NOT do:
--   * No change to any existing column, existing policy or financial
--     calculation. Field expenses land in estimate_expenses exactly like
--     an office-entered expense and count toward job cost right away.
--
-- To undo:
--   do $$ declare t text; begin
--     foreach t in array array['estimates','estimate_items','estimate_areas',
--       'estimate_area_line_items','estimate_expenses','expense_receipts',
--       'invoices','invoice_items','invoice_payments','invoice_change_orders',
--       'payments','payment_allocations','financial_transactions',
--       'change_orders','change_order_line_items','estimate_agents',
--       'estimate_subcontractors','subcontractor_payments','agent_payments',
--       'payee_payments','job_pays','mileage_trips'] loop
--       if to_regclass(format('public.%I', t)) is not null then
--         execute format('drop policy if exists field_lead_block on public.%I', t);
--       end if;
--     end loop; end $$;
--   drop function if exists public.field_job(uuid, date);
--   drop function if exists public.field_job_set_status(uuid, date, text);
--   drop function if exists public.my_field_day_status(date, date);
--   drop function if exists public.field_job_notes(uuid);
--   drop function if exists public.field_job_add_note(uuid, text);
--   drop function if exists public.field_job_photos(uuid);
--   drop function if exists public.field_job_add_photo(uuid, text);
--   drop function if exists public.field_job_expenses(uuid);
--   drop function if exists public.field_job_add_expense(uuid, numeric, text, text, text, text, text, text);
--   drop function if exists public.field_job_can_access(uuid);
--   drop function if exists public.my_field_estimate_ids();
--   drop table if exists public.field_job_status;
-- =====================================================================

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------

-- Estimates the signed-in person is on: Field agents tab or, through
-- their linked employee record, the Employees tab.
create or replace function public.my_field_estimate_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select etm.estimate_id
  from public.estimate_team_members etm
  where etm.user_id = auth.uid()
    and etm.deleted_at is null
    and etm.company_id = public.current_company_id()
  union
  select ee.estimate_id
  from public.estimate_employees ee
  join public.employees emp on emp.id = ee.employee_id
  where emp.profile_id = auth.uid()
    and emp.deleted_at is null
    and emp.company_id = public.current_company_id()
$$;

revoke all on function public.my_field_estimate_ids() from public;
grant execute on function public.my_field_estimate_ids() to authenticated;

create or replace function public.field_job_can_access(p_estimate_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.my_field_estimate_ids() id where id = p_estimate_id)
$$;

revoke all on function public.field_job_can_access(uuid) from public;
grant execute on function public.field_job_can_access(uuid) to authenticated;

-- Display name for a login.
create or replace function public.field_person_name(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(btrim(pf.full_name), ''), split_part(u.email, '@', 1), 'Someone')
  from public.profiles pf
  left join auth.users u on u.id = pf.id
  where pf.id = p_user_id
$$;

revoke all on function public.field_person_name(uuid) from public;

-- ---------------------------------------------------------------------
-- 1. Status log
-- ---------------------------------------------------------------------
create table if not exists public.field_job_status (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  estimate_id uuid not null references public.estimates(id) on delete cascade,
  work_date date not null,
  status text not null check (status in ('on_the_way', 'started', 'done')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists field_job_status_estimate_idx
  on public.field_job_status (estimate_id, work_date, created_at desc);

comment on table public.field_job_status is
  'Field status taps (On the way, Started, Done) per job per day. Latest row for a day is that day''s status. Written only through field_job_set_status.';

alter table public.field_job_status enable row level security;

-- Office roles read it directly (estimate page, Calendar). Field people use the RPCs.
drop policy if exists field_job_status_select on public.field_job_status;
create policy field_job_status_select on public.field_job_status for select using (
  company_id = public.current_company_id()
  and coalesce(public.current_user_role(), '') in ('admin', 'office', 'project_manager', 'sales', 'accountant')
);
-- No insert/update/delete policies: writes go through the RPC.

-- ---------------------------------------------------------------------
-- 2. Field job RPCs
-- ---------------------------------------------------------------------

-- One job, as the field sees it. No prices.
create or replace function public.field_job(p_estimate_id uuid, p_day date)
returns table (
  estimate_id uuid,
  project_id uuid,
  title text,
  project_name text,
  client_name text,
  client_phone text,
  address text,
  start_date date,
  end_date date,
  details text,
  crew text[],
  status text,
  status_at timestamptz,
  status_by text,
  can_add_expense boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    e.id,
    pr.id,
    coalesce(nullif(btrim(e.title), ''), pr.name),
    pr.name,
    c.name,
    nullif(btrim(c.phone), ''),
    coalesce(
      nullif(concat_ws(', ', nullif(btrim(prop.street), ''), nullif(btrim(prop.city), ''),
        nullif(btrim(concat_ws(' ', nullif(btrim(prop.state), ''), nullif(btrim(prop.zip), ''))), '')), ''),
      nullif(btrim(pr.address), '')
    ),
    pr.start_date,
    coalesce(pr.end_date, pr.start_date),
    coalesce(nullif(btrim(pr.description), ''), nullif(btrim(e.description), '')),
    array(
      select public.field_person_name(t.user_id)
      from public.estimate_team_members t
      where t.estimate_id = e.id and t.deleted_at is null
      union all
      select emp2.name
      from public.estimate_employees ee2
      join public.employees emp2 on emp2.id = ee2.employee_id and emp2.deleted_at is null
      where ee2.estimate_id = e.id
    ),
    s.status,
    s.created_at,
    public.field_person_name(s.created_by),
    exists (
      select 1 from public.estimate_team_members t
      where t.estimate_id = e.id and t.user_id = auth.uid() and t.deleted_at is null
    )
  from public.estimates e
  left join public.projects pr on pr.id = e.project_id and pr.deleted_at is null
  left join public.clients c on c.id = coalesce(e.client_id, pr.client_id)
  left join public.properties prop on prop.id = coalesce(e.property_id, pr.property_id) and prop.deleted_at is null
  left join lateral (
    select fs.status, fs.created_at, fs.created_by
    from public.field_job_status fs
    where fs.estimate_id = e.id and fs.work_date = p_day
    order by fs.created_at desc
    limit 1
  ) s on true
  where e.id = p_estimate_id
    and e.deleted_at is null
    and public.field_job_can_access(e.id)
$$;

revoke all on function public.field_job(uuid, date) from public;
grant execute on function public.field_job(uuid, date) to authenticated;

create or replace function public.field_job_set_status(p_estimate_id uuid, p_day date, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.field_job_can_access(p_estimate_id) then
    raise exception 'You are not on this job.';
  end if;
  if p_status not in ('on_the_way', 'started', 'done') then
    raise exception 'Unknown status %', p_status;
  end if;
  insert into public.field_job_status (company_id, estimate_id, work_date, status, created_by)
  values (public.current_company_id(), p_estimate_id, p_day, p_status, auth.uid());
end
$$;

revoke all on function public.field_job_set_status(uuid, date, text) from public;
grant execute on function public.field_job_set_status(uuid, date, text) to authenticated;

-- Latest status per job per day, for the caller's jobs (Today screen).
create or replace function public.my_field_day_status(p_from date, p_to date)
returns table (estimate_id uuid, work_date date, status text)
language sql
stable
security definer
set search_path = public
as $$
  select distinct on (fs.estimate_id, fs.work_date) fs.estimate_id, fs.work_date, fs.status
  from public.field_job_status fs
  where fs.estimate_id in (select public.my_field_estimate_ids())
    and fs.work_date between p_from and p_to
  order by fs.estimate_id, fs.work_date, fs.created_at desc
$$;

revoke all on function public.my_field_day_status(date, date) from public;
grant execute on function public.my_field_day_status(date, date) to authenticated;

-- Notes feed: the estimate's notes, newest first.
create or replace function public.field_job_notes(p_estimate_id uuid)
returns table (id uuid, body text, author text, created_at timestamptz, mine boolean)
language sql
stable
security definer
set search_path = public
as $$
  select n.id, n.body, public.field_person_name(n.created_by), n.created_at, n.created_by = auth.uid()
  from public.estimate_notes n
  where n.estimate_id = p_estimate_id
    and n.deleted_at is null
    and public.field_job_can_access(p_estimate_id)
  order by n.created_at desc
  limit 200
$$;

revoke all on function public.field_job_notes(uuid) from public;
grant execute on function public.field_job_notes(uuid) to authenticated;

create or replace function public.field_job_add_note(p_estimate_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.field_job_can_access(p_estimate_id) then
    raise exception 'You are not on this job.';
  end if;
  if coalesce(btrim(p_body), '') = '' then
    raise exception 'Write a note first.';
  end if;
  insert into public.estimate_notes (company_id, estimate_id, body, created_by)
  values (public.current_company_id(), p_estimate_id, btrim(p_body), auth.uid())
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function public.field_job_add_note(uuid, text) from public;
grant execute on function public.field_job_add_note(uuid, text) to authenticated;

-- Photos: the estimate's before/after photos (the same ones the estimate
-- page and the customer portal show).
create or replace function public.field_job_photos(p_estimate_id uuid)
returns table (id uuid, storage_path text, photo_type text, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.storage_path, p.photo_type, p.created_at
  from public.estimate_photos p
  where p.estimate_id = p_estimate_id
    and p.deleted_at is null
    and public.field_job_can_access(p_estimate_id)
  order by p.created_at desc
$$;

revoke all on function public.field_job_photos(uuid) from public;
grant execute on function public.field_job_photos(uuid) to authenticated;

-- Before the job is started the photo is a "before" photo, after that an "after" photo.
create or replace function public.field_job_add_photo(p_estimate_id uuid, p_storage_path text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_type text;
  v_order int;
begin
  if not public.field_job_can_access(p_estimate_id) then
    raise exception 'You are not on this job.';
  end if;
  if p_storage_path is null or p_storage_path not like ('estimate-photos/' || p_estimate_id::text || '/%') then
    raise exception 'That photo does not belong to this job.';
  end if;
  v_type := case
    when exists (
      select 1 from public.field_job_status fs
      where fs.estimate_id = p_estimate_id and fs.status in ('started', 'done')
    ) then 'after'
    else 'before'
  end;
  select coalesce(max(display_order), -1) + 1 into v_order
  from public.estimate_photos where estimate_id = p_estimate_id;
  insert into public.estimate_photos (estimate_id, company_id, photo_type, storage_path, display_order)
  values (p_estimate_id, public.current_company_id(), v_type, p_storage_path, v_order)
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function public.field_job_add_photo(uuid, text) from public;
grant execute on function public.field_job_add_photo(uuid, text) to authenticated;

-- The caller's own expenses on this job.
create or replace function public.field_job_expenses(p_estimate_id uuid)
returns table (id uuid, description text, category text, amount numeric, paid_by text, receipt_url text, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select x.id, x.description, x.category, x.amount, x.paid_by, x.receipt_url, coalesce(x.updated_at, x.created_at::timestamptz)
  from public.estimate_expenses x
  where x.estimate_id = p_estimate_id
    and x.created_by = auth.uid()
    and x.deleted_at is null
    and public.field_job_can_access(p_estimate_id)
  order by x.created_at desc
$$;

revoke all on function public.field_job_expenses(uuid) from public;
grant execute on function public.field_job_expenses(uuid) to authenticated;

-- Add an expense from the field. Field agents only (people on the Field
-- agents tab), not crew. p_category is one of materials, fuel, dump_fee,
-- tools, other. p_paid_by: 'company' or 'me' ('me' = the caller's own
-- employee record, reimbursed through payroll like any employee expense).
create or replace function public.field_job_add_expense(
  p_estimate_id uuid,
  p_amount numeric,
  p_category text,
  p_description text,
  p_paid_by text,
  p_receipt_url text,
  p_receipt_path text,
  p_receipt_name text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_project uuid;
  v_type text;
  v_emp uuid;
  v_paid_by text := 'company';
begin
  if not exists (
    select 1 from public.estimate_team_members t
    where t.estimate_id = p_estimate_id and t.user_id = auth.uid() and t.deleted_at is null
      and t.company_id = public.current_company_id()
  ) then
    raise exception 'Only the field agent on this job can add expenses.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'An expense amount must be greater than zero.';
  end if;
  select e.project_id into v_project from public.estimates e where e.id = p_estimate_id and e.deleted_at is null;
  if not found then
    raise exception 'That job no longer exists.';
  end if;
  if p_receipt_path is not null
     and p_receipt_path not like ('receipts/' || public.current_company_id()::text || '/%') then
    raise exception 'That receipt does not belong to this company.';
  end if;

  v_type := case p_category
    when 'materials' then 'materials'
    when 'tools' then 'equipment'
    else 'miscellaneous'
  end;

  if p_paid_by = 'me' then
    select emp.id into v_emp from public.employees emp
    where emp.profile_id = auth.uid() and emp.deleted_at is null and emp.company_id = public.current_company_id()
    limit 1;
    if v_emp is null then
      raise exception 'You have no employee record to be paid back to. Choose Company.';
    end if;
    v_paid_by := 'employee';
  end if;

  insert into public.estimate_expenses (
    company_id, estimate_id, project_id, category, expense_type, description, amount,
    expense_date, paid_by, paid_by_id, reimbursable, reimbursement_status,
    receipt_url, receipt_storage_path, receipt_file_name, created_by, updated_by
  ) values (
    public.current_company_id(), p_estimate_id, v_project, coalesce(p_category, 'other'), v_type,
    nullif(btrim(p_description), ''), p_amount, current_date, v_paid_by, v_emp,
    v_paid_by <> 'company', case when v_paid_by <> 'company' then 'pending' else 'not_applicable' end,
    p_receipt_url, p_receipt_path, p_receipt_name, auth.uid(), auth.uid()
  )
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function public.field_job_add_expense(uuid, numeric, text, text, text, text, text, text) from public;
grant execute on function public.field_job_add_expense(uuid, numeric, text, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Field leads: no direct access to prices and payments
-- ---------------------------------------------------------------------
do $$
declare
  t text;
  blocked text[] := array[
    'estimates', 'estimate_items', 'estimate_areas', 'estimate_area_line_items',
    'estimate_expenses', 'expense_receipts',
    'invoices', 'invoice_items', 'invoice_payments', 'invoice_change_orders',
    'payments', 'payment_allocations', 'financial_transactions',
    'change_orders', 'change_order_line_items',
    'estimate_agents', 'estimate_subcontractors',
    'subcontractor_payments', 'agent_payments', 'payee_payments', 'job_pays',
    'mileage_trips'
  ];
begin
  foreach t in array blocked loop
    if to_regclass(format('public.%I', t)) is null then
      raise notice 'field_lead_block: table public.% not found, skipped', t;
      continue;
    end if;
    execute format('drop policy if exists field_lead_block on public.%I', t);
    execute format(
      'create policy field_lead_block on public.%I as restrictive for all to authenticated '
      'using (coalesce(public.current_user_role(), '''') <> ''field_lead'') '
      'with check (coalesce(public.current_user_role(), '''') <> ''field_lead'')',
      t
    );
  end loop;
end
$$;
