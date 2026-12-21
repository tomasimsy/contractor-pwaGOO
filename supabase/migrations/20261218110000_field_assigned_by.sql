-- =====================================================================
-- Field "assigned by" — ADDITIVE ONLY (replaces two read functions).
--
-- Needs 20261216120000_field_day.sql and 20261217090000_field_jobs_stage2.sql.
--
-- What this migration does:
--   * my_field_jobs (Today screen) and field_job (job page) each return
--     one more column, assigned_by: the name of the office person who
--     put the signed-in field agent or crew member on the job (their
--     Field agents / Employees row's created_by, falling back to whoever
--     created the estimate). For a Calendar event it is the event's
--     creator. Everything else they return is unchanged.
--   * The return type changes, so each function is dropped and created
--     again in one transaction, with the same grants.
--
-- What it does NOT do:
--   * No table, column, policy or financial change. Team member first
--     and last names need no SQL: they are saved to the existing
--     profiles.full_name column.
--
-- Safe to run before or after the code deploys: the current live code
-- ignores the extra column, the new code shows nothing when it is
-- missing.
--
-- To undo: re-run the my_field_jobs part of 20261216120000_field_day.sql
-- and the field_job part of 20261217090000_field_jobs_stage2.sql (each
-- after "drop function if exists ..." for that function).
-- =====================================================================

begin;

drop function if exists public.my_field_jobs(date, date, text);

create or replace function public.my_field_jobs(p_from date, p_to date, p_tz text default 'UTC')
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
  completed boolean,
  assigned_by text        -- who put the caller on this job or event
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
    (pr.status = 'completed'),
    public.field_person_name(coalesce(
      (select t.created_by from public.estimate_team_members t
        where t.estimate_id = e.id and t.user_id = me.uid and t.deleted_at is null
        order by t.created_at desc limit 1),
      (select ee.created_by from public.estimate_employees ee
        where ee.estimate_id = e.id and ee.employee_id in (select id from my_emp)
        order by ee.created_at desc limit 1),
      e.created_by
    ))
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
    false,
    public.field_person_name(a.created_by)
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

drop function if exists public.field_job(uuid, date);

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
  can_add_expense boolean,
  assigned_by text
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
    ),
    public.field_person_name(coalesce(
      (select t.created_by from public.estimate_team_members t
        where t.estimate_id = e.id and t.user_id = auth.uid() and t.deleted_at is null
        order by t.created_at desc limit 1),
      (select ee.created_by from public.estimate_employees ee
        join public.employees emp on emp.id = ee.employee_id
        where ee.estimate_id = e.id and emp.profile_id = auth.uid() and emp.deleted_at is null
        order by ee.created_at desc limit 1),
      e.created_by
    ))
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

commit;
