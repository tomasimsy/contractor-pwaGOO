-- The bank balances you typed and matched. The newest one is where the next
-- check starts counting. Only adds a table: no existing row is changed.
-- Safe to run more than once. Run BEFORE the app version that uses it.

begin;

create table if not exists public.bank_balance_checks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  balance numeric(12,2) not null,
  as_of date not null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists bank_balance_checks_latest_idx on public.bank_balance_checks (company_id, created_at desc);

-- Same people who can open Accounting. Nobody edits or deletes a past check.
alter table public.bank_balance_checks enable row level security;
revoke all on public.bank_balance_checks from public, anon, authenticated;
grant select, insert on public.bank_balance_checks to authenticated;
grant all on public.bank_balance_checks to service_role;

drop policy if exists bank_balance_checks_select on public.bank_balance_checks;
create policy bank_balance_checks_select on public.bank_balance_checks for select to authenticated using (
  company_id = (select public.current_company_id())
  and (select public.has_role('admin', 'office', 'project_manager', 'accountant')));
drop policy if exists bank_balance_checks_insert on public.bank_balance_checks;
create policy bank_balance_checks_insert on public.bank_balance_checks for insert to authenticated with check (
  company_id = (select public.current_company_id())
  and (select public.has_role('admin', 'office', 'project_manager', 'accountant')));

commit;

select 'Done. Bank balance check is ready.' as result;
