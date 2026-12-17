-- =====================================================================
-- Field agents can change an expense they added from the field job page.
--
-- Adds one function, field_job_update_expense. It changes only a row
-- that the signed-in person created themselves, on a job where they are
-- on the Field agents tab (the same check field_job_add_expense uses).
-- Crew (Employees tab) still cannot add or change expenses.
--
-- Rules:
--   * A field agent changes only their own expense (created_by = them).
--   * An expense already paid back (reimbursement_status = 'reimbursed')
--     is locked: the office changes it.
--   * Null p_category or p_paid_by keeps what is stored, so a value the
--     office set from the full expense dialog is not overwritten.
--   * Receipt: a new p_receipt_path replaces it, p_remove_receipt clears
--     it, otherwise the stored receipt stays.
--   * The expense date is not changed.
--
-- No table, column or policy changes. Field leads still get no prices:
-- the function returns nothing and field_lead_block policies stay.
--
-- To undo:
--   drop function if exists public.field_job_update_expense(uuid, numeric, text, text, text, text, text, text, boolean);
-- =====================================================================

begin;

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

commit;
