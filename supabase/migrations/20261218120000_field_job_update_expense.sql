-- =====================================================================
-- Field agents can change or delete an expense they added from the
-- field job page.
--
-- Adds field_job_update_expense and field_job_delete_expense. They touch only a row
-- that the signed-in person created themselves, on a job where they are
-- on the Field agents tab (the same check field_job_add_expense uses).
-- Crew (Employees tab) still cannot add or change expenses.
--
-- Rules:
--   * A field agent changes only their own expense (created_by = them).
--   * An expense already paid back (reimbursement_status = 'reimbursed')
--     is locked: the office changes it.
--   * Once the office marks the job complete (estimates.job_completed_at)
--     or closes it out (estimates.closed_out_at), the field agent's
--     expenses on it are locked too. Read through to_jsonb so this works
--     even if those columns' migrations have not run yet.
--   * Delete is a soft delete (deleted_at / deleted_by / delete_reason),
--     the same as the office's delete, so the office can restore it.
--   * Null p_category or p_paid_by keeps what is stored, so a value the
--     office set from the full expense dialog is not overwritten.
--   * Receipt: a new p_receipt_path replaces it, p_remove_receipt clears
--     it, otherwise the stored receipt stays.
--   * The expense date is not changed.
--
-- No table, column or policy changes. Field leads still get no prices:
-- the function returns nothing and field_lead_block policies stay.
--
-- Safe to re-run (create or replace).
--
-- To undo:
--   drop function if exists public.field_job_update_expense(uuid, numeric, text, text, text, text, text, text, boolean);
--   drop function if exists public.field_job_delete_expense(uuid);
--   drop function if exists public.field_job_expense_check(uuid);
-- =====================================================================

begin;

-- Shared checks for change and delete. Returns the locked row; raises
-- a plain-English error when the caller may not touch it.
create or replace function public.field_job_expense_check(p_expense_id uuid)
returns public.estimate_expenses
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.estimate_expenses%rowtype;
  v_job jsonb;
begin
  select * into v_row
  from public.estimate_expenses x
  where x.id = p_expense_id
    and x.deleted_at is null
    and x.created_by = auth.uid()
    and x.company_id = public.current_company_id()
  for update;
  if not found then
    raise exception 'You can only change expenses you added.';
  end if;

  if not exists (
    select 1 from public.estimate_team_members t
    where t.estimate_id = v_row.estimate_id and t.user_id = auth.uid() and t.deleted_at is null
      and t.company_id = public.current_company_id()
  ) then
    raise exception 'Only the field agent on this job can change expenses.';
  end if;

  if v_row.reimbursement_status = 'reimbursed' then
    raise exception 'This expense was already paid back. Ask the office to change it.';
  end if;

  select to_jsonb(e) into v_job from public.estimates e where e.id = v_row.estimate_id;
  if v_job is null or (v_job ->> 'deleted_at') is not null then
    raise exception 'That job no longer exists.';
  end if;
  if (v_job ->> 'job_completed_at') is not null or (v_job ->> 'closed_out_at') is not null then
    raise exception 'This job is marked complete. Ask the office to change its expenses.';
  end if;

  return v_row;
end
$$;

revoke all on function public.field_job_expense_check(uuid) from public, anon, authenticated;

create or replace function public.field_job_update_expense(
  p_expense_id uuid,
  p_amount numeric,
  p_category text,
  p_description text,
  p_paid_by text,
  p_receipt_url text,
  p_receipt_path text,
  p_receipt_name text,
  p_remove_receipt boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.estimate_expenses%rowtype;
  v_category text;
  v_type text;
  v_paid_by text;
  v_paid_by_id uuid;
begin
  v_row := public.field_job_expense_check(p_expense_id);

  if p_amount is null or p_amount <= 0 then
    raise exception 'An expense amount must be greater than zero.';
  end if;
  if p_receipt_path is not null
     and p_receipt_path not like ('receipts/' || public.current_company_id()::text || '/%') then
    raise exception 'That receipt does not belong to this company.';
  end if;

  -- Category: same mapping as field_job_add_expense.
  v_category := coalesce(p_category, v_row.category);
  v_type := case
    when p_category is null then v_row.expense_type
    when p_category = 'materials' then 'materials'
    when p_category = 'tools' then 'equipment'
    else 'miscellaneous'
  end;

  -- Paid by: same rule as field_job_add_expense ('me' = the caller's
  -- login id, paid back through Payroll).
  v_paid_by := v_row.paid_by;
  v_paid_by_id := v_row.paid_by_id;
  if p_paid_by = 'me' then
    v_paid_by := 'employee';
    v_paid_by_id := auth.uid();
  elsif p_paid_by = 'company' then
    v_paid_by := 'company';
    v_paid_by_id := null;
  end if;

  update public.estimate_expenses x set
    amount = p_amount,
    category = v_category,
    expense_type = v_type,
    description = nullif(btrim(p_description), ''),
    paid_by = v_paid_by,
    paid_by_id = v_paid_by_id,
    reimbursable = case when p_paid_by is null then x.reimbursable else v_paid_by <> 'company' end,
    reimbursement_status = case
      when p_paid_by is null then x.reimbursement_status
      when v_paid_by <> 'company' then 'pending'
      else 'not_applicable'
    end,
    receipt_url = case when p_receipt_path is not null then p_receipt_url when p_remove_receipt then null else x.receipt_url end,
    receipt_storage_path = case when p_receipt_path is not null then p_receipt_path when p_remove_receipt then null else x.receipt_storage_path end,
    receipt_file_name = case when p_receipt_path is not null then p_receipt_name when p_remove_receipt then null else x.receipt_file_name end,
    updated_by = auth.uid(),
    updated_at = now()
  where x.id = p_expense_id;
end
$$;

revoke all on function public.field_job_update_expense(uuid, numeric, text, text, text, text, text, text, boolean) from public;
grant execute on function public.field_job_update_expense(uuid, numeric, text, text, text, text, text, text, boolean) to authenticated;

-- Delete one of the caller's own field expenses (soft delete).
create or replace function public.field_job_delete_expense(p_expense_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.field_job_expense_check(p_expense_id);
  update public.estimate_expenses x set
    deleted_at = now(),
    deleted_by = auth.uid(),
    delete_reason = 'Deleted by the field agent from the job page',
    updated_by = auth.uid(),
    updated_at = now()
  where x.id = p_expense_id;
end
$$;

revoke all on function public.field_job_delete_expense(uuid) from public;
grant execute on function public.field_job_delete_expense(uuid) to authenticated;

commit;
