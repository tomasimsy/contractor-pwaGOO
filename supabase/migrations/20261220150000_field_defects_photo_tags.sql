-- Field defects + Before/After photo tags.
-- 1) The field agent picks Before or After for every photo (no guess from
--    job status). The tag is estimate_photos.photo_type, which already
--    decides placement on the estimate page, PDF, portal and report.
-- 2) Defects: title, what was found, what was corrected, photos.
-- Add-only: one new column, one new table, new RPCs. Safe to re-run.

alter table public.estimate_photos add column if not exists defect_id uuid;

create table if not exists public.field_job_defects (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  estimate_id uuid not null references public.estimates(id) on delete cascade,
  title text not null,
  found text,
  corrected text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists field_job_defects_estimate_idx
  on public.field_job_defects(estimate_id) where deleted_at is null;

alter table public.field_job_defects enable row level security;
-- Office reads defects directly; field people only through the RPCs below.
drop policy if exists field_job_defects_select on public.field_job_defects;
create policy field_job_defects_select on public.field_job_defects
  for select using (
    company_id = public.current_company_id()
    and coalesce(public.current_user_role(), '') in ('admin', 'office', 'project_manager')
  );

-- Replace the old 2-argument photo RPC (it guessed the tag from status).
drop function if exists public.field_job_add_photo(uuid, text);

create or replace function public.field_job_add_photo(
  p_estimate_id uuid, p_storage_path text, p_photo_type text, p_defect_id uuid default null)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare v_id uuid; v_order int;
begin
  if not public.field_job_can_access(p_estimate_id) then
    raise exception 'You are not on this job.';
  end if;
  if p_storage_path is null or p_storage_path not like ('estimate-photos/' || p_estimate_id::text || '/%') then
    raise exception 'That photo does not belong to this job.';
  end if;
  if p_photo_type not in ('before', 'after') then
    raise exception 'Pick Before or After.';
  end if;
  if p_defect_id is not null and not exists (
    select 1 from public.field_job_defects d
    where d.id = p_defect_id and d.estimate_id = p_estimate_id and d.deleted_at is null) then
    raise exception 'That defect is not on this job.';
  end if;
  select coalesce(max(display_order), -1) + 1 into v_order
  from public.estimate_photos where estimate_id = p_estimate_id;
  insert into public.estimate_photos (estimate_id, company_id, photo_type, storage_path, display_order, defect_id)
  values (p_estimate_id, public.current_company_id(), p_photo_type, p_storage_path, v_order, p_defect_id)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.field_job_add_photo(uuid, text, text, uuid) from public;
grant execute on function public.field_job_add_photo(uuid, text, text, uuid) to authenticated;

-- Change a photo's tag later (wrong pick).
create or replace function public.field_job_set_photo_type(p_photo_id uuid, p_photo_type text)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_est uuid;
begin
  select estimate_id into v_est from public.estimate_photos where id = p_photo_id and deleted_at is null;
  if v_est is null or not public.field_job_can_access(v_est) then
    raise exception 'You are not on this job.';
  end if;
  if p_photo_type not in ('before', 'after') then
    raise exception 'Pick Before or After.';
  end if;
  update public.estimate_photos set photo_type = p_photo_type where id = p_photo_id;
end $$;
revoke all on function public.field_job_set_photo_type(uuid, text) from public;
grant execute on function public.field_job_set_photo_type(uuid, text) to authenticated;

-- Photos list now also returns defect_id.
drop function if exists public.field_job_photos(uuid);
create or replace function public.field_job_photos(p_estimate_id uuid)
returns table (id uuid, storage_path text, photo_type text, created_at timestamptz, defect_id uuid)
language sql stable security definer set search_path = public
as $$
  select p.id, p.storage_path, p.photo_type, p.created_at, p.defect_id
  from public.estimate_photos p
  where p.estimate_id = p_estimate_id and p.deleted_at is null
    and public.field_job_can_access(p_estimate_id)
  order by p.created_at desc
$$;
revoke all on function public.field_job_photos(uuid) from public;
grant execute on function public.field_job_photos(uuid) to authenticated;

-- Defects on a job: everyone on the job can read (no dollars here).
create or replace function public.field_job_defects(p_estimate_id uuid)
returns table (id uuid, title text, found text, corrected text, created_at timestamptz)
language sql stable security definer set search_path = public
as $$
  select d.id, d.title, d.found, d.corrected, d.created_at
  from public.field_job_defects d
  where d.estimate_id = p_estimate_id and d.deleted_at is null
    and public.field_job_can_access(p_estimate_id)
  order by d.created_at
$$;
revoke all on function public.field_job_defects(uuid) from public;
grant execute on function public.field_job_defects(uuid) to authenticated;

-- Add (p_id null) or edit a defect. Field agents only.
create or replace function public.field_job_save_defect(
  p_estimate_id uuid, p_id uuid, p_title text, p_found text, p_corrected text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare v_id uuid;
begin
  if not public.field_job_is_agent(p_estimate_id) then
    raise exception 'Only the field agent can change defects.';
  end if;
  if coalesce(btrim(p_title), '') = '' then
    raise exception 'Give the defect a title.';
  end if;
  if p_id is null then
    insert into public.field_job_defects (company_id, estimate_id, title, found, corrected)
    values (public.current_company_id(), p_estimate_id, btrim(p_title),
            nullif(btrim(p_found), ''), nullif(btrim(p_corrected), ''))
    returning id into v_id;
  else
    update public.field_job_defects
       set title = btrim(p_title), found = nullif(btrim(p_found), ''),
           corrected = nullif(btrim(p_corrected), ''), updated_at = now()
     where id = p_id and estimate_id = p_estimate_id and deleted_at is null
    returning id into v_id;
    if v_id is null then raise exception 'That defect is gone.'; end if;
  end if;
  return v_id;
end $$;
revoke all on function public.field_job_save_defect(uuid, uuid, text, text, text) from public;
grant execute on function public.field_job_save_defect(uuid, uuid, text, text, text) to authenticated;

-- Remove a defect (soft delete). Its photos stay on the job.
create or replace function public.field_job_delete_defect(p_estimate_id uuid, p_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.field_job_is_agent(p_estimate_id) then
    raise exception 'Only the field agent can change defects.';
  end if;
  update public.field_job_defects set deleted_at = now()
   where id = p_id and estimate_id = p_estimate_id and deleted_at is null;
  update public.estimate_photos set defect_id = null where defect_id = p_id;
end $$;
revoke all on function public.field_job_delete_defect(uuid, uuid) from public;
grant execute on function public.field_job_delete_defect(uuid, uuid) to authenticated;
