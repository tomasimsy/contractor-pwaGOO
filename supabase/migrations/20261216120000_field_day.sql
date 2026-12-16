-- =====================================================================
-- Field day — ADDITIVE ONLY.
--
-- Stage 1 of the field jobs plan: the office enters a job once (on the
-- estimate form or a Calendar event) and each field agent or crew
-- member sees only their own jobs for the day.
--
-- What this migration does:
--   * Adds appointments.assigned_user_id (nullable, references
--     profiles), so a Calendar event can be assigned to a field agent
--     (a login on the Team / "Field agents" tab), not only to an
--     employee. Existing events keep NULL and read exactly as before.
--   * Adds public.my_field_jobs(p_from, p_to, p_tz): the signed-in
--     person's jobs and events between two dates. A job is an estimate
--     they are on (Field agents tab or Employees tab) whose project
--     dates overlap the range. An event is a Calendar appointment
--     assigned to them. It returns no prices and no money columns.
--
-- What it does NOT do:
--   * No change to any existing column, RLS policy, financial table or
--     function. No backfill.
--
-- Run BEFORE deploying the code that reads assigned_user_id or calls
-- my_field_jobs.
--
-- To undo:
--   drop function if exists public.my_field_jobs(date, date, text);
--   alter table public.appointments drop column if exists assigned_user_id;
-- =====================================================================

alter table public.appointments
  add column if not exists assigned_user_id uuid references public.profiles(id) on delete set null;

create index if not exists appointments_assigned_user_idx
  on public.appointments (company_id, assigned_user_id) where assigned_user_id is not null;

comment on column public.appointments.assigned_user_id is
  'Field agent (a login, profiles.id) this event is assigned to. Separate from assigned_employee_id (crew). Either, both or neither may be set.';

drop function if exists public.my_field_jobs(date, date, text);

create function public.my_field_jobs(p_from date, p_to date, p_tz text default 'UTC')
returns table (
  kind text,              -- 'job' or 'event'
  id uuid,                -- estimate id for a job, appointment id for an event
  estimate_id uuid,
  project_id uuid,
  title text,
  project_name text,
  client_name text,
  address text,
  start_date date,        -- jobs: project dates; events: local date of starts_at
  end_date date,
  starts_at timestamptz,  -- events only
  ends_at timestamptz,
  all_day boolean,
  details text,
  crew text[],            -- everyone on the job, by name
  completed boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with me as (
    select auth.uid() as uid, public.current_company_id() as cid
  ),
  my_emp as (
    select emp.id
    from public.employees emp, me
    where emp.profile_id = me.uid
      and emp.company_id = me.cid
      and emp.deleted_at is null
  ),
  my_estimates as (
    select etm.estimate_id
    from public.estimate_team_members etm, me
    where etm.user_id = me.uid
      and etm.company_id = me.cid
      and etm.deleted_at is null
    union
    select ee.estimate_id
    from public.estimate_employees ee
    where ee.employee_id in (select id from my_emp)
  )
  select
    'job'::text,
    e.id,
    e.id,
    pr.id,
    coalesce(nullif(btrim(e.title), ''), pr.name),
    pr.name,
    c.name,
    coalesce(
      nullif(concat_ws(', ', nullif(btrim(prop.street), ''), nullif(btrim(prop.city), ''),
        nullif(btrim(concat_ws(' ', nullif(btrim(prop.state), ''), nullif(btrim(prop.zip), ''))), '')), ''),
      nullif(btrim(pr.address), '')
    ),
    pr.start_date,
    coalesce(pr.end_date, pr.start_date),
    null::timestamptz,
    null::timestamptz,
    true,
    coalesce(nullif(btrim(pr.description), ''), nullif(btrim(e.description), '')),
    array(
      select coalesce(nullif(btrim(pf.full_name), ''), split_part(u.email, '@', 1))
      from public.estimate_team_members t
      join public.profiles pf on pf.id = t.user_id
      left join auth.users u on u.id = t.user_id
      where t.estimate_id = e.id and t.deleted_at is null
      union all
      select emp2.name
      from public.estimate_employees ee2
      join public.employees emp2 on emp2.id = ee2.employee_id and emp2.deleted_at is null
      where ee2.estimate_id = e.id
    ),
    (pr.status = 'completed')
  from public.estimates e
  join me on e.company_id = me.cid
  join public.projects pr on pr.id = e.project_id and pr.deleted_at is null
  left join public.clients c on c.id = coalesce(e.client_id, pr.client_id)
  left join public.properties prop on prop.id = coalesce(e.property_id, pr.property_id) and prop.deleted_at is null
  where e.id in (select estimate_id from my_estimates)
    and e.deleted_at is null
    and pr.start_date is not null
    and pr.start_date <= p_to
    and coalesce(pr.end_date, pr.start_date) >= p_from

  union all

  select
    'event'::text,
    a.id,
    null::uuid,
    a.project_id,
    a.title,
    pr.name,
    c.name,
    coalesce(
      nullif(concat_ws(', ', nullif(btrim(prop.street), ''), nullif(btrim(prop.city), ''),
        nullif(btrim(concat_ws(' ', nullif(btrim(prop.state), ''), nullif(btrim(prop.zip), ''))), '')), ''),
      nullif(btrim(pr.address), ''),
      nullif(btrim(c.address), '')
    ),
    (a.starts_at at time zone p_tz)::date,
    (coalesce(a.ends_at, a.starts_at) at time zone p_tz)::date,
    a.starts_at,
    a.ends_at,
    a.all_day,
    nullif(btrim(a.notes), ''),
    array[]::text[],
    false
  from public.appointments a
  join me on a.company_id = me.cid
  left join public.projects pr on pr.id = a.project_id and pr.deleted_at is null
  left join public.clients c on c.id = coalesce(a.client_id, pr.client_id)
  left join public.properties prop on prop.id = pr.property_id and prop.deleted_at is null
  where a.deleted_at is null
    and (a.assigned_user_id = me.uid or a.assigned_employee_id in (select id from my_emp))
    and (a.starts_at at time zone p_tz)::date <= p_to
    and (coalesce(a.ends_at, a.starts_at) at time zone p_tz)::date >= p_from
$$;

revoke all on function public.my_field_jobs(date, date, text) from public;
grant execute on function public.my_field_jobs(date, date, text) to authenticated;

comment on function public.my_field_jobs(date, date, text) is
  'The signed-in person''s jobs (estimates they are on, by project dates) and Calendar events (assigned to them) between p_from and p_to. No prices. Used by the field Today screen.';
