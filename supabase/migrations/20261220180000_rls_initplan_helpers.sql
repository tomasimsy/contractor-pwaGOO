-- Page speed: evaluate RLS helper functions once per query, not once per row.
-- Rewrites every policy in schema public so that current_company_id() and
-- current_user_role() are wrapped as (select ...). Postgres then runs them
-- as an InitPlan (one call per statement). Access rules are unchanged:
-- the same function, the same comparison, just cached for the statement.
-- Safe to run twice: already-wrapped calls are skipped.
do $$
declare
  p record;
  new_qual text;
  new_check text;
  pat constant text := '(?<!select )(?<!select public\.)(public\.)?(current_company_id|current_user_role)\(\)';
  stmt text;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') ~* 'current_(company_id|user_role)\(\)'
        or coalesce(with_check, '') ~* 'current_(company_id|user_role)\(\)')
  loop
    new_qual  := regexp_replace(p.qual,       pat, '(select public.\2())', 'gi');
    new_check := regexp_replace(p.with_check, pat, '(select public.\2())', 'gi');
    if new_qual is not distinct from p.qual and new_check is not distinct from p.with_check then
      continue;
    end if;
    stmt := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if p.qual is not null then stmt := stmt || format(' using (%s)', new_qual); end if;
    if p.with_check is not null then stmt := stmt || format(' with check (%s)', new_check); end if;
    execute stmt;
  end loop;
end $$;

-- Check: should return 0 rows afterwards.
-- select tablename, policyname from pg_policies
-- where schemaname = 'public'
--   and (coalesce(qual,'') || coalesce(with_check,'')) ~* '(?<!select )current_(company_id|user_role)\(\)';
