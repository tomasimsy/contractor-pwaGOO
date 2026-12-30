-- Hide job costs from crew in Notes.
--
-- When a field agent submits a report, the app posts a "Report summary" note
-- with materials, labor rate and total. field_job_notes gave every note to
-- everyone on the job, so crew could read those costs. Now only the job's
-- field agents get notes that carry the "Total: $..." line. Office pages
-- read estimate_notes directly and are unchanged.
--
-- Crew logins (role employee) also lose the direct read of estimate_notes;
-- they only ever use field_job_notes.
--
-- Safe to run more than once. No data is changed.
-- Undo: re-run field_job_notes from 20261217090000_field_jobs_stage2.sql and
--   drop policy if exists estimate_notes_employee_block on public.estimate_notes;

create or replace function public.field_job_notes(p_estimate_id uuid)
returns table (id uuid, body text, author text, created_at timestamptz, mine boolean)
language sql
stable
security definer
set search_path = public
as $$
  select n.id, n.body, public.field_person_name(n.created_by), n.created_at, n.created_by = auth.uid()
  from public.estimate_notes n
  where n.estimate_id = p_estimate_id
    and n.deleted_at is null
    and public.field_job_can_access(p_estimate_id)
    and (public.field_job_is_agent(p_estimate_id) or n.body !~ '(^|\n)Total: \$')
  order by n.created_at desc
  limit 200
$$;

revoke all on function public.field_job_notes(uuid) from public;
grant execute on function public.field_job_notes(uuid) to authenticated;

drop policy if exists estimate_notes_employee_block on public.estimate_notes;
create policy estimate_notes_employee_block on public.estimate_notes
  as restrictive for select to authenticated
  using (coalesce(public.current_user_role(), '') <> 'employee');
