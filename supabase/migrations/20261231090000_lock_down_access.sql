-- Locks down who can read and change what. Fixes the 4 critical and 4 high
-- findings of the 2026-12-31 security audit.
--
-- RUN ONLY AFTER the app version from the "customer pages read on the server"
-- pull request is live. Before that, customer pages would stop opening.
-- Safe to run more than once. Changes rules only: no row is changed or deleted.
-- All or nothing: if any line fails, nothing is applied.
--
-- New table later? The company_id rule is not enough: add rules with
-- has_role(), and in "revoke execute" name anon too, because
-- "from public" does not remove Supabase's own grant to anon.

begin;

-- ---------------------------------------------------------------------------
-- Who is asking. Only the profiles row counts, never what a login says about
-- itself (user_metadata can be edited by the user). Turned off = nobody.
-- ---------------------------------------------------------------------------
create or replace function public.current_company_id() returns uuid
language sql stable set search_path to 'public' as $$
  select company_id from public.profiles where id = auth.uid() and disabled_at is null limit 1
$$;

create or replace function public.has_role(variadic p_roles text[]) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and disabled_at is null and company_id is not null
      and (role = any (p_roles) or role = 'owner') -- 'owner' is the old name for admin
  )
$$;
revoke execute on function public.has_role(text[]) from public, anon;
grant execute on function public.has_role(text[]) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1. Nobody changes their own role or company. The app changes profiles only
--    from the server, on the Team page.
-- ---------------------------------------------------------------------------
drop policy if exists profiles_update_own_row on public.profiles;
revoke insert, update, delete, truncate on public.profiles from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3 and 4. Functions that need no login. The first eight take only an id and
-- are not used by this app. The rest return more than the customer page shows,
-- so only the app's server may call them.
-- ---------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in (
      'get_public_estimate_bundle', 'get_public_invoice_bundle', 'sign_public_estimate', 'sign_public_invoice',
      'remove_public_estimate_signature', 'approve_public_change_order', 'reject_public_change_order',
      'track_public_estimate_view',
      'get_customer_portal', 'get_portal_change_orders', 'get_portal_estimate_areas', 'get_portal_estimate_items',
      'get_portal_estimate_pdf_data', 'get_portal_estimate_photos', 'get_portal_estimate_profile_id',
      'get_portal_invoice_profile_id', 'get_public_invoice', 'get_estimate_terms_template')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

-- Whole-row reads by customer token (these included tax ID and markup).
drop policy if exists estimates_public_token_select on public.estimates;
drop policy if exists estimate_items_public_token_select on public.estimate_items;
drop policy if exists change_orders_public_token_select on public.change_orders;
drop policy if exists change_orders_public_estimate_token_select on public.change_orders;
drop policy if exists clients_public_invoice_token_select on public.clients;
drop policy if exists company_settings_public_invoice_token_select on public.company_settings;
drop policy if exists invoices_public_token_select on public.invoices;
drop policy if exists invoice_items_public_token_select on public.invoice_items;
drop policy if exists invoice_payments_public_token_select on public.invoice_payments;

-- A brand's details: the app's server, or someone in the same company.
create or replace function public.get_company_profile(p_profile_id uuid) returns json
language sql stable security definer set search_path to 'public' as $$
  select row_to_json(cp)
  from (
    select id, company_id, company_name, logo_url, company_phone, company_email, bcc_email, company_website, company_address, footer_message, portal_domain, email_message_template, payment_receipt_message_template
    from public.company_profiles
    where id = p_profile_id
      and deleted_at is null
      and (auth.uid() is null or company_id = public.current_company_id())
  ) cp;
$$;
revoke execute on function public.get_company_profile(uuid) from public, anon;
grant execute on function public.get_company_profile(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. What a crew or field login may know about the company: the letterhead.
-- ---------------------------------------------------------------------------
create or replace function public.my_company_card() returns json
language sql stable security definer set search_path to 'public' as $$
  select json_build_object(
    'company_name', coalesce(nullif(c.name, ''), cs.company_name), 'dba', cs.dba, 'logo_url', cs.logo_url,
    'company_address', cs.company_address, 'city', cs.city, 'state', cs.state, 'zip', cs.zip,
    'company_phone', cs.company_phone, 'company_email', cs.company_email, 'company_website', cs.company_website)
  from public.companies c
  left join public.company_settings cs on cs.company_id = c.id
  where c.id = public.current_company_id()
  limit 1
$$;
revoke execute on function public.my_company_card() from public, anon;
grant execute on function public.my_company_card() to authenticated, service_role;

-- Everyone's email address and role: office people only.
create or replace function public.list_company_members()
returns table(id uuid, email text, role text, disabled_at timestamp with time zone)
language sql security definer set search_path to 'public' as $$
  select p.id, u.email, p.role, p.disabled_at
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.company_id = public.current_company_id()
    and public.has_role('admin', 'office', 'sales', 'project_manager', 'accountant')
$$;

-- A field agent clocks crew in; the hours still need the right rate although
-- the agent may no longer read pay rates.
alter function public.time_entries_apply_rate() security definer;

-- ---------------------------------------------------------------------------
-- 5, 7 and 8. Who may read and change each table. These sit on top of the
-- company rules: both must pass. Mirrors lib/services/permissions.ts.
--   a admin, o office, s sales, p project manager, c accountant (money),
--   x subcontractor, g agent. Field agents and crew are in none of these:
--   their pages go through the field_job functions, own job only.
--   '' = nobody. A blocked change gives an error, never a silent no-op.
-- Sales and project managers may change an ESTIMATE's invoice, because
-- signing or repricing an estimate writes it; never a stand-alone invoice.
-- Accountants may update estimates and projects, because billing moves their
-- status; they cannot create, delete or edit priced lines.
-- ---------------------------------------------------------------------------
do $$
declare
  t record; r text; cond text; roles text[];
  names constant jsonb := '{"a":"admin","o":"office","s":"sales","p":"project_manager","c":"accountant","x":"subcontractor","g":"agent"}';
begin
  for t in
    select * from (values
      -- table                     read       insert   update   delete
      ('clients',                  'aospc',   'aospc', 'aospc', 'aospc'),
      ('properties',               'aospc',   'aospc', 'aospc', 'aospc'),
      ('projects',                 'aospcxg', 'aosp',  'aospc', 'ao'),
      ('project_milestones',       'aospc',   'aosp',  'aosp',  'aosp'),
      ('appointments',             'aospc',   'aospc', 'aospc', 'aospc'),
      ('estimates',                'aospc',   'aos',   'aospc', 'aos'),
      ('estimate_items',           'aospc',   'aosp',  'aosp',  'aosp'),
      ('estimate_areas',           'aospc',   'aosp',  'aosp',  'aosp'),
      ('estimate_area_line_items', 'aospc',   'aosp',  'aosp',  'aosp'),
      ('estimate_area_photos',     'aospc',   'aosp',  'aosp',  'aosp'),
      ('estimate_photos',          'aospc',   'aosp',  'aosp',  'aosp'),
      ('estimate_images',          'aospc',   'aosp',  'aosp',  'aosp'),
      ('estimate_signatures',      'aospc',   'aosp',  'aosp',  'aosp'),
      ('estimate_notes',           'aospc',   'aospc', 'aospc', 'aospc'),
      ('estimate_emails',          'aospc',   'aospc', 'aospc', 'aospc'),
      ('roofing_area_templates',   'aospc',   'aosp',  'aosp',  'aosp'),
      ('change_orders',            'aospc',   'aosp',  'aospc', 'aosp'),
      ('change_order_line_items',  'aospc',   'aosp',  'aosp',  'aosp'),
      ('invoices',                 'aospc',   'aospc', 'aospc', 'aoc'),
      ('invoice_items',            'aospc',   'aospc', 'aospc', 'aospc'),
      ('invoice_change_orders',    'aospc',   'aospc', 'aospc', 'aospc'),
      ('invoice_sequences',        'aospc',   'aospc', 'aospc', 'aoc'),
      ('invoice_payments',         'aospc',   'aoc',   'aoc',   'aoc'),
      ('financial_transactions',   'aospc',   'aoc',   'aoc',   'aoc'),
      ('estimate_expenses',        'aospc',   'aospc', 'aopc',  'aopc'),
      ('expense_receipts',         'aospc',   'aospc', 'aopc',  'aopc'),
      ('bill_schedules',           'aospc',   'aospc', 'aopc',  'aopc'),
      ('mileage_trips',            'aospc',   'aospc', 'aopc',  'aopc'),
      ('subcontractors',           'aospc',   'aospc', 'aospc', 'aop'),
      ('subcontractor_documents',  'aospc',   'aospc', 'aospc', 'aopc'),
      ('subcontractor_tax_info',   'aopc',    'aoc',   'aoc',   'aoc'),
      ('estimate_subcontractors',  'aospc',   'aosp',  'aosp',  'aop'),
      ('subcontractor_payments',   'aospc',   'aopc',  'aopc',  'aoc'),
      ('agents',                   'aospc',   'aospc', 'aospc', 'aop'),
      ('agent_tax_info',           'aopc',    'aoc',   'aoc',   'aoc'),
      ('estimate_agents',          'aospc',   'aosp',  'aosp',  'aop'),
      ('agent_payments',           'aospc',   'aopc',  'aopc',  'aoc'),
      ('estimate_team_members',    'aospc',   'aosp',  'aosp',  'aosp'),
      ('documents',                'aospc',   'aospc', 'aospc', 'ao'),
      ('company_documents',        'aospc',   'a',     'a',     'a'),
      ('audit_logs',               'aospc',   'aospc', '',      ''),
      ('tax_audit_log',            'aoc',     'aoc',   '',      ''),
      ('automation_email_log',     'aospc',   'aospc', '',      ''),
      ('company_tax_settings',     'aospc',   'ac',    'ac',    'a'),
      ('company_settings',         'aospc',   'a',     'a',     ''),
      ('company_profiles',         'aospc',   'a',     'a',     'a'),
      ('email_automations',        'aospc',   'a',     'a',     'a'),
      ('company_invites',          'a',       'a',     'a',     'a'),
      ('companies',                'aospc',   '',      'a',     '')
    ) v(tbl, sel, ins, upd, del)
  loop
    if to_regclass('public.' || t.tbl) is null then
      raise notice 'Skipped %, not in this database', t.tbl;
      continue;
    end if;
    execute format('alter table public.%I enable row level security', t.tbl);
    foreach r in array array['select', 'insert', 'update', 'delete'] loop
      select coalesce(array_agg(quote_literal(names ->> ch)), '{}') into roles
        from regexp_split_to_table(case r when 'select' then t.sel when 'insert' then t.ins when 'update' then t.upd else t.del end, '') ch
        where ch <> '';
      cond := case when cardinality(roles) = 0 then 'false'
                   else format('(select public.has_role(%s))', array_to_string(roles, ', ')) end;
      if t.tbl = 'invoices' and r in ('insert', 'update') then
        cond := cond || ' and (estimate_id is not null or (select public.has_role(''admin'', ''office'', ''accountant'')))';
      end if;
      execute format('drop policy if exists role_%s on public.%I', r, t.tbl);
      execute format('create policy role_%s on public.%I as restrictive for %s to authenticated %s', r, t.tbl, r,
        case r when 'insert' then format('with check (%s)', cond)
               when 'update' then format('using (true) with check (%s)', cond)
               else format('using (%s)', cond) end);
    end loop;
  end loop;
end $$;

-- Loose duplicates of stricter rules on the tax rate.
drop policy if exists "Users can update tax settings for their company" on public.company_tax_settings;

-- Pay rates: the people who run payroll. Others only for the employees they can
-- already see: yourself, or for a field agent the crew on their own jobs.
drop policy if exists role_select on public.employee_pay_rates;
create policy role_select on public.employee_pay_rates as restrictive for select to authenticated using (
  (select public.has_role('admin', 'office', 'project_manager', 'accountant'))
  or employee_id in (select e.id from public.employees e));
drop policy if exists role_insert on public.employee_pay_rates;
create policy role_insert on public.employee_pay_rates as restrictive for insert to authenticated
  with check ((select public.has_role('admin', 'office', 'project_manager')));
drop policy if exists role_update on public.employee_pay_rates;
create policy role_update on public.employee_pay_rates as restrictive for update to authenticated
  using (true) with check ((select public.has_role('admin', 'office', 'project_manager')));

-- Who is on which job: office people see all, field agents and crew their own jobs.
drop policy if exists role_select on public.estimate_employees;
create policy role_select on public.estimate_employees as restrictive for select to authenticated using (
  (select public.has_role('admin', 'office', 'sales', 'project_manager', 'accountant'))
  or estimate_id in (select public.my_field_estimate_ids()));

-- Turned-off logins: every other table too (own profile row excepted).
do $$
declare t record;
begin
  for t in
    select c.relname from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relrowsecurity
      and c.relname <> 'profiles'
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'role_select')
      and pg_get_userbyid(c.relowner) = current_user
  loop
    execute format('drop policy if exists role_active on public.%I', t.relname);
    execute format('create policy role_active on public.%I as restrictive to authenticated using ((select public.current_company_id()) is not null)', t.relname);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Files. Field and crew photos and receipts go through the app's server, so
-- their logins need only the logo.
-- ---------------------------------------------------------------------------
drop policy if exists role_files_select on storage.objects;
create policy role_files_select on storage.objects as restrictive for select to authenticated using (
  bucket_id not in ('company-documents', 'expense-receipts', 'estimate-photos')
  or (select public.has_role('admin', 'office', 'sales', 'project_manager', 'accountant'))
  or (bucket_id = 'company-documents' and (storage.foldername(name))[1] = 'logos' and (select public.current_company_id()) is not null));
drop policy if exists role_files_insert on storage.objects;
create policy role_files_insert on storage.objects as restrictive for insert to authenticated with check (
  bucket_id not in ('company-documents', 'expense-receipts', 'estimate-photos')
  or ((select public.has_role('admin', 'office', 'sales', 'project_manager', 'accountant'))
      and (bucket_id <> 'company-documents' or (storage.foldername(name))[1] <> 'logos' or (select public.has_role('admin')))));
drop policy if exists role_files_update on storage.objects;
create policy role_files_update on storage.objects as restrictive for update to authenticated using (
  bucket_id not in ('company-documents', 'expense-receipts', 'estimate-photos')
  or ((select public.has_role('admin', 'office', 'sales', 'project_manager', 'accountant'))
      and (bucket_id <> 'company-documents' or (storage.foldername(name))[1] <> 'logos' or (select public.has_role('admin')))));
drop policy if exists role_files_delete on storage.objects;
create policy role_files_delete on storage.objects as restrictive for delete to authenticated using (
  bucket_id not in ('company-documents', 'expense-receipts', 'estimate-photos')
  or ((select public.has_role('admin', 'office', 'sales', 'project_manager', 'accountant'))
      and (bucket_id <> 'company-documents' or (storage.foldername(name))[1] <> 'logos' or (select public.has_role('admin')))));

commit;

-- One line back = it worked.
select 'Done. ' || count(*) || ' access rules added.' as result
from pg_policies where policyname like 'role\_%';
