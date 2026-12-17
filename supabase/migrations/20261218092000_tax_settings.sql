-- =====================================================================
-- Company tax settings the CPA controls (owner decisions Dec 17 2026).
--
--   income_tax_rate  rate the income-tax estimate uses, 0..1. Replaces
--                    the hard-coded 25%. Default 0: no figure is shown
--                    until the CPA sets one.
--   sales_tax_state  where sales tax is collected. North Carolina only.
--
-- Its own table, not company_settings, because company_settings is sent
-- to the customer portal and these are internal.
-- Read: office roles. Write: admin and accountant.
--
-- Idempotent: safe to re-run.
-- To undo: drop table if exists public.company_tax_settings;
-- =====================================================================

begin;

create table if not exists public.company_tax_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  income_tax_rate numeric(6,4) not null default 0 check (income_tax_rate >= 0 and income_tax_rate <= 1),
  sales_tax_state text not null default 'NC',
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid()
);

alter table public.company_tax_settings enable row level security;

drop policy if exists company_tax_settings_select on public.company_tax_settings;
create policy company_tax_settings_select on public.company_tax_settings for select using (
  company_id = public.current_company_id()
  and coalesce(public.current_user_role(), '') in ('admin', 'office', 'project_manager', 'accountant')
);

drop policy if exists company_tax_settings_write on public.company_tax_settings;
create policy company_tax_settings_write on public.company_tax_settings for all using (
  company_id = public.current_company_id()
  and coalesce(public.current_user_role(), '') in ('admin', 'accountant')
) with check (
  company_id = public.current_company_id()
  and coalesce(public.current_user_role(), '') in ('admin', 'accountant')
);

grant select, insert, update on public.company_tax_settings to authenticated;

commit;
