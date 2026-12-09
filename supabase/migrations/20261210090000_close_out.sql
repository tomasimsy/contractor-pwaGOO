-- =====================================================================
-- Close-out: hide finished paperwork from the working lists, never delete it.
--
--   * estimates.closed_out_at / closed_out_reason
--   * invoices.closed_out_at  / closed_out_reason
--
-- A closed-out row is NOT deleted: deleted_at is untouched, every report,
-- tax figure and FinancialEngine sum still reads it exactly as before. The
-- marker only decides which list tab shows it.
--
-- Reasons:
--   paid         invoice paid in full (nightly job)
--   no_response  estimate sent, customer never answered (nightly job,
--                after the "estimate_closeout_notice" email)
--   manual       staff pressed Close out
--
-- Also:
--   * the invoice list functions get a `closed_out` tab and count, and
--     every other tab leaves closed-out invoices out. The money strip
--     (outstanding / overdue / drafts / paid in full) is unchanged: it
--     still covers every invoice.
--   * email_automations accepts the new `estimate_closeout_notice` key.
--
-- ADDITIVE and idempotent: safe to re-run.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------

alter table public.estimates add column if not exists closed_out_at timestamptz;
alter table public.estimates add column if not exists closed_out_reason text;
alter table public.invoices add column if not exists closed_out_at timestamptz;
alter table public.invoices add column if not exists closed_out_reason text;

alter table public.estimates drop constraint if exists estimates_closed_out_reason_check;
alter table public.estimates add constraint estimates_closed_out_reason_check
  check (closed_out_reason is null or closed_out_reason in ('paid', 'no_response', 'manual'));
alter table public.invoices drop constraint if exists invoices_closed_out_reason_check;
alter table public.invoices add constraint invoices_closed_out_reason_check
  check (closed_out_reason is null or closed_out_reason in ('paid', 'no_response', 'manual'));

comment on column public.estimates.closed_out_at is
  'Set when the estimate is closed out (hidden from working lists). Not a delete: the row and its history stay. Null = open.';
comment on column public.invoices.closed_out_at is
  'Set when the invoice is closed out (hidden from working lists). Not a delete, not a void: still counts in every report. Null = open.';

create index if not exists estimates_company_closed_out_idx on public.estimates (company_id, closed_out_at);
create index if not exists invoices_company_closed_out_idx on public.invoices (company_id, closed_out_at);

-- ---------------------------------------------------------------------
-- 2. New automation key
-- ---------------------------------------------------------------------

alter table public.email_automations drop constraint if exists email_automations_automation_key_check;
alter table public.email_automations add constraint email_automations_automation_key_check
  check (automation_key in (
    'payment_receipt', 'google_review',
    'estimate_followup_1', 'estimate_followup_2', 'estimate_followup_3',
    'estimate_closeout_notice',
    'invoice_due_reminder', 'invoice_overdue_reminder',
    'job_completion_thankyou', 'post_job_checkin',
    'future_project_checkin', 'warranty_checkin'
  ));

-- ---------------------------------------------------------------------
-- 3. Invoice list: carry closed_out_at through. The view gains a column
--    at the end (allowed by create or replace); the two table functions
--    change shape, so they are dropped and recreated.
-- ---------------------------------------------------------------------

create or replace view public.invoice_list_rows
with (security_invoker = true)
as
select
  i.id,
  i.company_id,
  i.project_id,
  i.estimate_id,
  i.client_id,
  i.invoice_number,
  i.issue_date,
  i.due_date,
  i.created_at,
  coalesce(i.total, 0) as total,
  public.invoice_lifecycle(i.lifecycle_status, i.status, i.is_locked) as lifecycle_status,
  coalesce(paid.amount_paid, 0) as amount_paid,
  i.closed_out_at
from public.invoices i
left join lateral (
  select sum(p.amount) as amount_paid
  from public.invoice_payments p
  where p.invoice_id = i.id
    and p.deleted_at is null
) paid on true
where i.deleted_at is null;

drop function if exists public.list_invoices_page(uuid, date, text, text, text, integer, integer);
drop function if exists public.invoice_list_summary(uuid, date);
drop function if exists public.invoice_list_base(uuid, date);

create function public.invoice_list_base(p_company_id uuid, p_today date)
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
  amount_paid numeric,
  status text,
  remaining_balance numeric,
  project_name text,
  client_name text,
  estimate_title text,
  closed_out_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    r.id,
    r.company_id,
    r.project_id,
    r.estimate_id,
    r.client_id,
    r.invoice_number,
    r.issue_date,
    r.due_date,
    r.created_at,
    r.total,
    r.lifecycle_status,
    r.amount_paid,
    public.invoice_derived_status(r.lifecycle_status, r.total, r.amount_paid, r.due_date, p_today) as status,
    r.total - r.amount_paid as remaining_balance,
    p.name as project_name,
    c.name as client_name,
    e.title as estimate_title,
    r.closed_out_at
  from public.invoice_list_rows r
  left join public.projects p on p.id = r.project_id and p.deleted_at is null
  left join public.clients c on c.id = r.client_id and c.deleted_at is null
  left join public.estimates e on e.id = r.estimate_id and e.deleted_at is null
  where r.company_id = p_company_id
$$;

create function public.list_invoices_page(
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
  if p_tab not in ('all', 'open', 'draft', 'paid', 'cancelled', 'void', 'closed_out') then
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
        (p_tab = 'closed_out' and b.closed_out_at is not null)
        or (
          p_tab <> 'closed_out'
          and b.closed_out_at is null
          and (
            p_tab = 'all'
            or (p_tab = 'open' and b.status in ('sent', 'viewed', 'partially_paid', 'overdue'))
            or (p_tab = 'draft' and b.status = 'draft')
            or (p_tab = 'paid' and b.status = 'paid')
            or (p_tab in ('cancelled', 'void') and b.status = p_tab)
          )
        )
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
    case when p_sort = 'total' then f.total end desc,
    case when p_sort = 'dueDate' then f.due_date end asc nulls first,
    f.created_at desc,
    f.id
  limit p_page_size
  offset (p_page - 1) * p_page_size;
end
$$;

-- Tab counts leave closed-out invoices out (closed_out_count has them).
-- The money strip below the counts still covers every invoice.
create function public.invoice_list_summary(p_company_id uuid, p_today date)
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
    count(*) filter (where b.closed_out_at is null),
    count(*) filter (where b.closed_out_at is null and b.status in ('sent', 'viewed', 'partially_paid', 'overdue')),
    count(*) filter (where b.closed_out_at is null and b.status = 'draft'),
    count(*) filter (where b.closed_out_at is null and b.status = 'paid'),
    count(*) filter (where b.closed_out_at is null and b.status = 'cancelled'),
    count(*) filter (where b.closed_out_at is null and b.status = 'void'),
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

revoke all on public.invoice_list_rows from anon;
grant select on public.invoice_list_rows to authenticated, service_role;

revoke execute on function public.invoice_list_base(uuid, date) from public, anon;
revoke execute on function public.list_invoices_page(uuid, date, text, text, text, integer, integer) from public, anon;
revoke execute on function public.invoice_list_summary(uuid, date) from public, anon;

grant execute on function public.invoice_list_base(uuid, date) to authenticated, service_role;
grant execute on function public.list_invoices_page(uuid, date, text, text, text, integer, integer) to authenticated, service_role;
grant execute on function public.invoice_list_summary(uuid, date) to authenticated, service_role;

commit;
