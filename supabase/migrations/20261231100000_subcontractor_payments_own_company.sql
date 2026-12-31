-- subcontractor_payments had a live rule, "Enable all for authenticated users",
-- that let the office logins of ANY company on this database read and change
-- these payments. It is not in the repo's schema snapshot; the 2026-12-31 live
-- check found it. The company rules stay, so your own team sees no difference.
-- Changes one rule, no rows. Safe to run more than once.
begin;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'subcontractor_payments'
                 and permissive = 'PERMISSIVE' and cmd in ('ALL', 'SELECT') and policyname <> 'Enable all for authenticated users'
                 and qual like '%company_id%') then
    raise exception 'Stopped: no company rule found on subcontractor_payments, so nothing was changed.';
  end if;
end $$;
drop policy if exists "Enable all for authenticated users" on public.subcontractor_payments;
commit;

-- Read only: what is left to look at.
select 'Company' as what, c.name as name,
       count(p.id) || ' logins: ' || coalesce(string_agg(u.email || ' (' || coalesce(p.role, 'no role') || ', last in ' || coalesce(u.last_sign_in_at::date::text, 'never') || ')', ', ' order by u.email), 'none') as detail,
       c.created_at::date as since
from public.companies c left join public.profiles p on p.company_id = c.id left join auth.users u on u.id = p.id
group by c.id, c.name, c.created_at
union all
select 'Login with no company', u.email, 'last in ' || coalesce(u.last_sign_in_at::date::text, 'never'), u.created_at::date
from auth.users u left join public.profiles p on p.id = u.id where p.company_id is null
union all
select 'Rule without a company check', tablename || ': ' || policyname, cmd || ' ' || left(coalesce(qual, with_check), 200), null
from pg_policies
where schemaname = 'public' and permissive = 'PERMISSIVE' and roles::text not like '%service_role%'
  and coalesce(qual, '') || coalesce(with_check, '') not like '%company_id%'
  and coalesce(qual, '') || coalesce(with_check, '') not like '%auth.uid()%'
order by 1, 4;
