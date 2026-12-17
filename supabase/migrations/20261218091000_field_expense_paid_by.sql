-- =====================================================================
-- Field "I paid" expenses: store who paid as the LOGIN (profile) id.
--
-- Master spec R3. field_job_add_expense stored paid_by_id = employees.id.
-- Everywhere else (office expense dialog, Payroll's reimbursement list,
-- payee_payments.profile_id foreign key) an employee payer is the
-- profile id, so these reimbursements showed as an unnamed "Team member"
-- row on Payroll and paying them back failed the foreign key.
--
-- Also R19: the expense date is the business day (America/New_York),
-- not the database's UTC day, so evening entries stay on the right day.
--
-- This migration:
--   1. replaces field_job_add_expense: paid_by_id = auth.uid(); a field
--      agent with no employee record can now choose "Me" too;
--   2. backfills rows written the old way: paid_by = 'employee' and
--      paid_by_id equal to an employees.id are moved to that employee's
--      profile id (rows whose employee has no login are left as they are
--      and listed by the check query at the bottom).
--
-- Idempotent: safe to re-run.
-- =====================================================================

begin;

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
  v_paid_by text := 'company';
  v_paid_by_id uuid;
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

  -- Paid back through Payroll, which finds reimbursements by LOGIN
  -- (profile) id, the same id the office expense dialog stores. No
  -- employee record is needed.
  if p_paid_by = 'me' then
    v_paid_by := 'employee';
    v_paid_by_id := auth.uid();
  end if;

  insert into public.estimate_expenses (
    company_id, estimate_id, project_id, category, expense_type, description, amount,
    expense_date, paid_by, paid_by_id, reimbursable, reimbursement_status,
    receipt_url, receipt_storage_path, receipt_file_name, created_by, updated_by
  ) values (
    public.current_company_id(), p_estimate_id, v_project, coalesce(p_category, 'other'), v_type,
    nullif(btrim(p_description), ''), p_amount, (now() at time zone 'America/New_York')::date, v_paid_by, v_paid_by_id,
    v_paid_by <> 'company', case when v_paid_by <> 'company' then 'pending' else 'not_applicable' end,
    p_receipt_url, p_receipt_path, p_receipt_name, auth.uid(), auth.uid()
  )
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function public.field_job_add_expense(uuid, numeric, text, text, text, text, text, text) from public;
grant execute on function public.field_job_add_expense(uuid, numeric, text, text, text, text, text, text) to authenticated;

-- Backfill (R3).
update public.estimate_expenses x
set paid_by_id = emp.profile_id
from public.employees emp
where x.paid_by = 'employee'
  and x.paid_by_id = emp.id
  and emp.profile_id is not null
  and x.company_id = emp.company_id
  and not exists (select 1 from public.profiles pf where pf.id = x.paid_by_id);

commit;

-- Check after running: should return 0 rows. Any row listed is an
-- out-of-pocket expense whose employee has no login; link the login on
-- the Employees page, then run this file again.
--   select x.id, x.amount, x.expense_date, emp.name
--   from public.estimate_expenses x
--   join public.employees emp on emp.id = x.paid_by_id
--   where x.paid_by = 'employee' and x.deleted_at is null;
