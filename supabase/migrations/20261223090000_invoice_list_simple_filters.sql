-- =====================================================================
-- Invoice list: simpler filters.
--
--   * Paid keeps every paid invoice. The nightly close-out used to move
--     them to a separate "Closed out" group; that mark no longer hides an
--     invoice from any filter.
--   * New 'active' group ("All open"): drafts and everything still owed.
--   * Overdue invoices come first in the default order.
--
-- Replaces two read-only functions. Changes no data, and the app version
-- before this one keeps working with it. Safe to run more than once.
-- =====================================================================

begin;

create or replace function public.list_invoices_page(
  p_company_id uuid,
  p_today date,
  p_tab text default 'open',
  p_search text default '',
  p_sort text default 'createdAt',
  p_page integer default 1,
  p_page_size integer default 50
)
returns table (
  id uuid,
  company_id uuid,
  project_id uuid,
  estimate_id uuid,
  client_id uuid,
  invoice_number text,
  issue_date date,
  due_date date,
  created_at timestamp,
  total numeric,
  lifecycle_status text,
  status text,
  amount_paid numeric,
  remaining_balance numeric,
  project_name text,
  client_name text,
  estimate_title text,
  closed_out_at timestamptz,
  total_count bigint
)
language plpgsql
stable
security invoker
set search_path = public
as $$
#variable_conflict use_column
declare
  q text := lower(btrim(coalesce(p_search, '')));
begin
  if p_tab not in ('all', 'active', 'open', 'draft', 'paid', 'cancelled', 'void', 'closed_out') then
    raise exception 'Unknown invoice tab: %', p_tab using errcode = '22023';
  end if;
  if p_sort not in ('createdAt', 'dueDate', 'total') then
    raise exception 'Unknown invoice sort: %', p_sort using errcode = '22023';
  end if;
  if p_page < 1 or p_page_size < 1 or p_page_size > 200 then
    raise exception 'Page must be 1 or more, and page size 1 to 200' using errcode = '22023';
  end if;

  return query
  with filtered as (
    select b.*
    from public.invoice_list_base(p_company_id, p_today) b
    where (
        p_tab = 'all'
        or (p_tab = 'active' and b.status not in ('paid', 'cancelled', 'void'))
        or (p_tab = 'open' and b.status in ('sent', 'viewed', 'partially_paid', 'overdue'))
        or (p_tab in ('draft', 'paid', 'cancelled', 'void') and b.status = p_tab)
        or (p_tab = 'closed_out' and b.closed_out_at is not null)
      )
      and (
        q = ''
        or position(q in lower(coalesce(b.invoice_number, ''))) > 0
        or position(q in lower(coalesce(b.project_name, ''))) > 0
        or position(q in lower(coalesce(b.client_name, ''))) > 0
        or position(q in lower(coalesce(b.estimate_title, ''))) > 0
      )
  )
  select
    f.id, f.company_id, f.project_id, f.estimate_id, f.client_id,
    f.invoice_number, f.issue_date, f.due_date, f.created_at,
    f.total, f.lifecycle_status, f.status, f.amount_paid, f.remaining_balance,
    f.project_name, f.client_name, f.estimate_title, f.closed_out_at,
    count(*) over () as total_count
  from filtered f
  order by
    (f.status = 'paid'),
    (p_sort = 'createdAt' and f.status = 'overdue') desc,
    case when p_sort = 'total' then f.total end desc,
    case when p_sort = 'dueDate' then f.due_date end asc nulls first,
    f.created_at desc,
    f.id
  limit p_page_size
  offset (p_page - 1) * p_page_size;
end
$$;

-- Every count covers every invoice, closed out or not.
create or replace function public.invoice_list_summary(p_company_id uuid, p_today date)
returns table (
  all_count bigint,
  open_count bigint,
  draft_count bigint,
  paid_count bigint,
  cancelled_count bigint,
  void_count bigint,
  closed_out_count bigint,
  outstanding_amount numeric,
  outstanding_count bigint,
  overdue_amount numeric,
  overdue_count bigint,
  drafts_amount numeric,
  drafts_count bigint,
  paid_in_full_amount numeric,
  paid_in_full_count bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with b as (
    select * from public.invoice_list_base(p_company_id, p_today)
  )
  select
    count(*),
    count(*) filter (where b.status in ('sent', 'viewed', 'partially_paid', 'overdue')),
    count(*) filter (where b.status = 'draft'),
    count(*) filter (where b.status = 'paid'),
    count(*) filter (where b.status = 'cancelled'),
    count(*) filter (where b.status = 'void'),
    count(*) filter (where b.closed_out_at is not null),
    coalesce(sum(b.remaining_balance) filter (
      where b.lifecycle_status not in ('void', 'cancelled')
        and b.status <> 'draft'
        and b.status not in ('paid', 'cancelled', 'void')
        and b.total > 0
    ), 0),
    count(*) filter (
      where b.lifecycle_status not in ('void', 'cancelled')
        and b.status <> 'draft'
        and b.status not in ('paid', 'cancelled', 'void')
        and b.total > 0
    ),
    coalesce(sum(b.remaining_balance) filter (where b.status = 'overdue'), 0),
    count(*) filter (where b.status = 'overdue'),
    coalesce(sum(b.total) filter (where b.status = 'draft'), 0),
    count(*) filter (where b.status = 'draft'),
    coalesce(sum(b.total) filter (where b.status = 'paid'), 0),
    count(*) filter (where b.status = 'paid')
  from b
$$;

commit;
