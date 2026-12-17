-- =====================================================================
-- Job completion belongs to the estimate (the job), not the project.
--
-- Owner decisions, Dec 17 2026 (master spec, questions 1 and 2):
--   * A job is complete when the field agent taps Done and the office
--     confirms it. Pay (job pay, field agent amounts) is earned then.
--   * One project per signed estimate. Completing or archiving one job
--     must never touch another.
--
-- Until now "complete" was projects.status = 'completed', so:
--   R1  archiving a completed project dropped earned pay from Payroll;
--   R2  "Mark complete" on one estimate completed every estimate in the
--       client's shared project.
--
-- This migration:
--   1. adds estimates.job_completed_at / job_completed_by;
--   2. backfills them so nothing that counts as complete today stops
--      counting: every estimate in a project that is completed OR
--      archived (archived now keeps its pay: R1), and legacy estimates
--      whose own status is 'completed' or 'converted'.
--
-- ADDITIVE and idempotent: safe to re-run. The backfill only fills
-- rows that are still null.
--
-- To undo:
--   alter table public.estimates drop column if exists job_completed_by;
--   alter table public.estimates drop column if exists job_completed_at;
-- =====================================================================

begin;

alter table public.estimates add column if not exists job_completed_at timestamptz;
alter table public.estimates add column if not exists job_completed_by uuid references public.profiles(id) on delete set null;

comment on column public.estimates.job_completed_at is
  'Set when the office confirms the job is done (normally after the field taps Done). Job pay and field agent amounts are earned from this moment. Null = job not complete. Independent of the project status.';

create index if not exists estimates_company_job_completed_idx
  on public.estimates (company_id, job_completed_at);

-- Backfill: keep everything that is complete today complete, and make
-- archived-from-completed jobs count again.
update public.estimates e
set job_completed_at = coalesce(p.end_date::timestamptz, p.updated_at, now())
from public.projects p
where p.id = e.project_id
  and p.status in ('completed', 'archived')
  and e.job_completed_at is null
  and e.deleted_at is null;

update public.estimates e
set job_completed_at = coalesce(e.updated_at, now())
where e.status::text in ('completed', 'converted')
  and e.job_completed_at is null
  and e.deleted_at is null;

commit;

-- Check after running (should list the jobs that now count as complete):
--   select estimate_number, status, job_completed_at from public.estimates
--   where job_completed_at is not null order by job_completed_at desc;
