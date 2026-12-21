-- =====================================================================
-- Field job sheet: the shorthand scope/repairs text and the Rates & Hours
-- a field agent types on /today/[id]. One sheet per job (estimate), not
-- per day. ADD-ONLY: nothing existing is altered or dropped.
--
-- New:
--   table  field_job_sheets               (RLS on, no policies: RPC only)
--   fn     field_job_is_agent(estimate)   caller is a field agent on the job
--   rpc    field_job_sheet(estimate)      read the sheet + estimate number
--
-- Who sees what: field agents (Field agents tab) read and edit the whole
-- sheet. Crew (Employees tab) get it read-only with every money line
-- removed in the database, so no dollar amount reaches them.
--   rpc    field_job_save_sheet(estimate, body, rates, expected_updated_at)
--
-- Undo:
--   drop function if exists public.field_job_save_sheet(uuid, text, jsonb, timestamptz);
--   drop function if exists public.field_job_sheet(uuid);
--   drop function if exists public.field_job_is_agent(uuid);
--   drop table if exists public.field_job_sheets;
-- =====================================================================

create table if not exists public.field_job_sheets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  estimate_id uuid not null unique references public.estimates(id) on delete cascade,
  body text not null default '',
  rates jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists field_job_sheets_company_idx on public.field_job_sheets (company_id);

alter table public.field_job_sheets enable row level security;
-- No policies on purpose: field roles reach it only through the RPCs below.

create or replace function public.field_job_is_agent(p_estimate_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.estimate_team_members t
    where t.estimate_id = p_estimate_id
      and t.user_id = auth.uid()
      and t.deleted_at is null
      and t.company_id = public.current_company_id()
  )
$$;

revoke all on function public.field_job_is_agent(uuid) from public;
grant execute on function public.field_job_is_agent(uuid) to authenticated;

-- Read. Returns one row even when no sheet is saved yet (body ''),
-- so the page can still show the estimate number.
create or replace function public.field_job_sheet(p_estimate_id uuid)
returns table (
  estimate_number text,
  body text,
  rates jsonb,
  updated_at timestamptz,
  updated_by_name text,
  can_edit boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agent boolean;
begin
  if not public.field_job_can_access(p_estimate_id) then
    raise exception 'You are not on this job.';
  end if;
  v_agent := public.field_job_is_agent(p_estimate_id);
  return query
  select e.estimate_number::text,
         case when v_agent then coalesce(s.body, '')
         else coalesce((
           -- Crew: drop money lines (m 145, 2 i @ 75, 1 i = 150, 2 15882,
           -- pasted Materials/Labor/Travel/Total lines) and any line with a $.
           select string_agg(l.line, E'\n' order by l.n)
           from unnest(string_to_array(coalesce(s.body, ''), E'\n')) with ordinality as l(line, n)
           where l.line !~* '^\s*(m\s+\$?[0-9]|\$?[0-9][0-9,.]*\s*i\s*[@=]|\$?[0-9][0-9,.]*\s+[a-z0-9_-]*[0-9][a-z0-9_-]*\s*$|travel\M|labor\M|materials:|total)'
             and position('$' in l.line) = 0
         ), '') end,
         case when v_agent then coalesce(s.rates, '{}'::jsonb) else '{}'::jsonb end,
         s.updated_at,
         case when s.updated_by is null then null else public.field_person_name(s.updated_by) end,
         v_agent
  from public.estimates e
  left join public.field_job_sheets s on s.estimate_id = e.id
  where e.id = p_estimate_id
    and e.company_id = public.current_company_id();
end
$$;

revoke all on function public.field_job_sheet(uuid) from public;
grant execute on function public.field_job_sheet(uuid) to authenticated;

-- Save (field agents only). p_expected_updated_at is the updated_at the page loaded (null when
-- it saw no sheet). If someone saved in between, this raises
-- 'sheet_conflict' and saves nothing, so nobody overwrites another person
-- silently. Returns the new updated_at.
create or replace function public.field_job_save_sheet(
  p_estimate_id uuid,
  p_body text,
  p_rates jsonb,
  p_expected_updated_at timestamptz
)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cid uuid := public.current_company_id();
  v_current timestamptz;
  v_now timestamptz := clock_timestamp();
begin
  if not public.field_job_is_agent(p_estimate_id) then
    raise exception 'Only the field agent on this job can change the sheet.';
  end if;
  if length(coalesce(p_body, '')) > 50000 then
    raise exception 'This sheet is too long.';
  end if;

  select s.updated_at into v_current
  from public.field_job_sheets s
  where s.estimate_id = p_estimate_id
  for update;

  if found then
    if p_expected_updated_at is null or date_trunc('milliseconds', v_current) <> date_trunc('milliseconds', p_expected_updated_at) then
      raise exception 'sheet_conflict';
    end if;
    update public.field_job_sheets
       set body = coalesce(p_body, ''),
           rates = coalesce(p_rates, '{}'::jsonb),
           updated_by = auth.uid(),
           updated_at = v_now
     where estimate_id = p_estimate_id;
  else
    if p_expected_updated_at is not null then
      raise exception 'sheet_conflict';
    end if;
    insert into public.field_job_sheets (company_id, estimate_id, body, rates, updated_by, updated_at)
    values (v_cid, p_estimate_id, coalesce(p_body, ''), coalesce(p_rates, '{}'::jsonb), auth.uid(), v_now);
  end if;
  return v_now;
end
$$;

revoke all on function public.field_job_save_sheet(uuid, text, jsonb, timestamptz) from public;
grant execute on function public.field_job_save_sheet(uuid, text, jsonb, timestamptz) to authenticated;
