-- Field reports: office list + Submit report / Send back to agent.
-- Add-only: one new table, new RPCs. No prices anywhere. Safe to re-run.

create table if not exists public.field_reports (
  estimate_id uuid primary key references public.estimates(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  submitted_at timestamptz,
  submitted_by uuid,
  returned_at timestamptz,
  returned_by uuid,
  return_note text,
  sent_at timestamptz,
  sent_by uuid,
  updated_at timestamptz not null default now()
);

alter table public.field_reports enable row level security;
-- Office reads directly; everyone writes only through the RPCs below.
drop policy if exists field_reports_select on public.field_reports;
create policy field_reports_select on public.field_reports
  for select using (
    company_id = public.current_company_id()
    and coalesce(public.current_user_role(), '') in ('admin', 'office', 'project_manager')
  );

create or replace function public.field_is_office()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.current_user_role(), '') in ('admin', 'office', 'project_manager')
$$;

-- Field agent: report state for one job (dates + office note).
create or replace function public.field_job_report(p_estimate_id uuid)
returns table (submitted_at timestamptz, returned_at timestamptz, return_note text, sent_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.submitted_at, r.returned_at, r.return_note, r.sent_at
  from public.field_reports r
  where r.estimate_id = p_estimate_id
    and public.field_job_can_access(p_estimate_id)
$$;

-- Field agent taps Submit report.
create or replace function public.field_job_submit_report(p_estimate_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.field_job_can_access(p_estimate_id) then
    raise exception 'Not your job';
  end if;
  insert into public.field_reports (estimate_id, company_id, submitted_at, submitted_by)
  values (p_estimate_id, public.current_company_id(), now(), auth.uid())
  on conflict (estimate_id) do update
    set submitted_at = now(), submitted_by = auth.uid(), updated_at = now();
end $$;

-- Office: Send back to agent with a note.
create or replace function public.field_report_send_back(p_estimate_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.field_is_office() then raise exception 'Office only'; end if;
  if not exists (select 1 from public.estimates e where e.id = p_estimate_id
                 and e.company_id = public.current_company_id()) then
    raise exception 'Estimate not found';
  end if;
  insert into public.field_reports (estimate_id, company_id, returned_at, returned_by, return_note)
  values (p_estimate_id, public.current_company_id(), now(), auth.uid(), nullif(btrim(p_note), ''))
  on conflict (estimate_id) do update
    set returned_at = now(), returned_by = auth.uid(),
        return_note = nullif(btrim(p_note), ''), updated_at = now();
end $$;

-- Office: mark the report as sent to the customer.
create or replace function public.field_report_mark_sent(p_estimate_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.field_is_office() then raise exception 'Office only'; end if;
  if not exists (select 1 from public.estimates e where e.id = p_estimate_id
                 and e.company_id = public.current_company_id()) then
    raise exception 'Estimate not found';
  end if;
  insert into public.field_reports (estimate_id, company_id, sent_at, sent_by)
  values (p_estimate_id, public.current_company_id(), now(), auth.uid())
  on conflict (estimate_id) do update
    set sent_at = now(), sent_by = auth.uid(), updated_at = now();
end $$;

-- Office list: every job with a field agent or a ticket type.
create or replace function public.field_reports_list()
returns table (
  estimate_id uuid, estimate_type text, estimate_number text, title text,
  client_name text, address text, ticket_type text, agents text[],
  visit_date date, defect_count int, last_tap text, completed boolean,
  submitted_at timestamptz, returned_at timestamptz, return_note text, sent_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select e.id, e.estimate_type::text, e.estimate_number::text,
    coalesce(nullif(btrim(e.title), ''), pr.name),
    c.name,
    coalesce(
      nullif(concat_ws(', ', nullif(btrim(prop.street), ''), nullif(btrim(prop.city), '')), ''),
      nullif(btrim(pr.address), '')),
    e.field_ticket_type,
    array(select coalesce(nullif(btrim(pf.full_name), ''), 'Field agent')
          from public.estimate_team_members t join public.profiles pf on pf.id = t.user_id
          where t.estimate_id = e.id and t.deleted_at is null),
    pr.start_date,
    (select count(*)::int from public.field_job_defects d where d.estimate_id = e.id and d.deleted_at is null),
    (select fs.status from public.field_job_status fs where fs.estimate_id = e.id
      order by fs.created_at desc limit 1),
    (pr.status = 'completed'),
    r.submitted_at, r.returned_at, r.return_note, r.sent_at
  from public.estimates e
  left join public.projects pr on pr.id = e.project_id
  left join public.clients c on c.id = coalesce(e.client_id, pr.client_id)
  left join public.properties prop on prop.id = coalesce(e.property_id, pr.property_id) and prop.deleted_at is null
  left join public.field_reports r on r.estimate_id = e.id
  where public.field_is_office()
    and e.company_id = public.current_company_id()
    and e.deleted_at is null
    and (e.field_ticket_type is not null
         or exists (select 1 from public.estimate_team_members t
                    where t.estimate_id = e.id and t.deleted_at is null))
$$;

revoke all on function public.field_is_office() from public;
revoke all on function public.field_job_report(uuid) from public;
revoke all on function public.field_job_submit_report(uuid) from public;
revoke all on function public.field_report_send_back(uuid, text) from public;
revoke all on function public.field_report_mark_sent(uuid) from public;
revoke all on function public.field_reports_list() from public;
grant execute on function public.field_is_office() to authenticated;
grant execute on function public.field_job_report(uuid) to authenticated;
grant execute on function public.field_job_submit_report(uuid) to authenticated;
grant execute on function public.field_report_send_back(uuid, text) to authenticated;
grant execute on function public.field_report_mark_sent(uuid) to authenticated;
grant execute on function public.field_reports_list() to authenticated;
