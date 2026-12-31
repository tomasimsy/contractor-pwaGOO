-- Makes the file folders private, so a web address alone no longer opens a
-- receipt, document or job photo, and keeps job photos inside their company.
--
-- RUN ONLY AFTER the app version from "Open receipts through the login check"
-- is live. Before that, "View receipt" would stop opening.
-- No file is moved or deleted. Safe to run more than once.
-- To undo one folder: update storage.buckets set public = true where id = 'expense-receipts';

begin;

-- Is this job photo from the caller's own company? By the estimate in its
-- address, or by the photo record that points at it.
create or replace function public.own_job_photo(p_name text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.estimates e
                 where e.id::text = split_part(p_name, '/', 2) and e.company_id = public.current_company_id())
      or exists (select 1 from public.estimate_photos p join public.estimates e on e.id = p.estimate_id
                 where p.storage_path = p_name and e.company_id = public.current_company_id())
      or exists (select 1 from public.estimate_area_photos p join public.estimate_areas a on a.id = p.estimate_area_id
                 join public.estimates e on e.id = a.estimate_id
                 where p.storage_path = p_name and e.company_id = public.current_company_id())
$$;
revoke execute on function public.own_job_photo(text) from public, anon;
grant execute on function public.own_job_photo(text) to authenticated, service_role;

drop policy if exists own_photos_only on storage.objects;
create policy own_photos_only on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'estimate-photos' or public.own_job_photo(name))
  with check (bucket_id <> 'estimate-photos' or public.own_job_photo(name));

-- Nobody opens files without a login. Customer pages get theirs from the app's server.
drop policy if exists no_files_without_login on storage.objects;
create policy no_files_without_login on storage.objects as restrictive for all to anon
  using (false) with check (false);

update storage.buckets set public = false
where public and id in ('estimate-images', 'project-images', 'documents', 'expense-receipts', 'estimate-photos');

commit;

-- What came out. "Receipts the app can't open" should be 0.
select 'Folder ' || b.id as what, case when b.public then 'PUBLIC' else 'private' end as result,
       (select count(*) from storage.objects o where o.bucket_id = b.id) || ' files' as detail
from storage.buckets b
union all
select 'Receipts the app can''t open', count(*)::text, coalesce(left(string_agg(receipt_file_url, ', '), 600), 'none')
from public.expense_receipts
where receipt_file_url is not null
  and receipt_file_url not like '%/expense-receipts/receipts/' || company_id || '/%'
union all
select 'Job photos the app can''t open', count(*)::text, coalesce(left(string_agg(p.storage_path, ', '), 600), 'none')
from public.estimate_photos p
where p.deleted_at is null and not exists (select 1 from storage.objects o where o.bucket_id = 'estimate-photos' and o.name = p.storage_path)
order by 1;
