-- =====================================================================
-- Invoice list queries: server-side status, search, sort, paging, tab
-- counts and totals.
--
-- An invoice's status is DERIVED, never stored. The TypeScript formula is
-- the reference (lib/services/financialCalculations.ts, deriveInvoiceStatus
-- and derivePaymentStatus; lib/services/supabase/invoiceService.ts,
-- toLifecycleStatus and readLifecycleStatus). Until now the invoices page
-- read every invoice and derived its status in the browser, so it could
-- not page. The functions below derive the same values in SQL so the
-- database can filter, sort, page and count the list.
--
--   invoice_to_lifecycle     <- toLifecycleStatus
--   invoice_lifecycle        <- readLifecycleStatus
--   invoice_payment_status   <- derivePaymentStatus
--   invoice_derived_status   <- deriveInvoiceStatus
--
-- Both sides must agree. supabase/checks/invoice_status_parity.sql holds the
-- expected value for every input class and fails loudly if they drift.
--
-- Reads only: no table, column or existing row is changed. Every function
-- and the view run as SECURITY INVOKER, so row-level security on invoices,
-- invoice_payments, projects, clients and estimates still decides what each
-- caller can see. Nothing here bypasses company isolation.
--
-- ADDITIVE and idempotent: safe to re-run.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Lifecycle: the document's own state, as the app reads it.
-- ---------------------------------------------------------------------

create or replace function public.invoice_to_lifecycle(raw text)
returns text
language sql
immutable
set search_path = public
as $$
  select case raw
    when 'draft' then 'draft'
    when 'pending' then 'draft'
    when 'sent' then 'sent'
    when 'signed' then 'sent'
    when 'viewed' then 'viewed'
    when 'cancelled' then 'cancelled'
    when 'void' then 'void'
    -- Legacy payment-ish values: the document was issued, and whether it is
    -- paid is decided by payment rows, not by this column.
    when 'paid' then 'sent'
    when 'partial' then 'sent'
    when 'partially_paid' then 'sent'
    when 'overdue' then 'sent'
    else 'draft'
  end
$$;

comment on function public.invoice_to_lifecycle(text) is
  'SQL mirror of toLifecycleStatus (invoiceService.ts). Keep the two in step.';

create or replace function public.invoice_lifecycle(lifecycle_status text, legacy_status text, is_locked boolean)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when coalesce(lifecycle_status, '') <> '' then public.invoice_to_lifecycle(lifecycle_status)
    -- A locked invoice was issued by definition, never an editable draft.
    when public.invoice_to_lifecycle(legacy_status) = 'draft' and coalesce(is_locked, false) then 'sent'
    else public.invoice_to_lifecycle(legacy_status)
  end
$$;

comment on function public.invoice_lifecycle(text, text, boolean) is
  'SQL mirror of readLifecycleStatus (invoiceService.ts). Keep the two in step.';

-- ---------------------------------------------------------------------
-- 2. Payment and derived status.
-- ---------------------------------------------------------------------

create or replace function public.invoice_payment_status(total numeric, paid numeric)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when total > 0 and paid > total then 'overpaid'
    when total > 0 and paid >= total then 'paid'
    when paid > 0 then 'partial'
    else 'unpaid'
  end
$$;

comment on function public.invoice_payment_status(numeric, numeric) is
  'SQL mirror of derivePaymentStatus (financialCalculations.ts). Callers pass non-null values.';

create or replace function public.invoice_derived_status(
  lifecycle text,
  total numeric,
  paid numeric,
  due_date date,
  today date
)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  pay text := public.invoice_payment_status(total, paid);
begin
  if lifecycle in ('cancelled', 'void') then
    return lifecycle;
  end if;
  if pay in ('paid', 'overpaid') then
    return 'paid';
  end if;
  if lifecycle in ('sent', 'viewed') and due_date is not null and due_date < today then
    return 'overdue';
  end if;
  if pay = 'partial' then
    return 'partially_paid';
  end if;
  return lifecycle;
end
$$;

comment on function public.invoice_derived_status(text, numeric, numeric, date, date) is
  'SQL mirror of deriveInvoiceStatus (financialCalculations.ts). `today` is the business date the app passes in (businessDateString), never the database clock.';

-- ---------------------------------------------------------------------
-- 3. The live rows: non-deleted invoices with their amount paid.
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
  coalesce(paid.amount_paid, 0) as amount_paid
from public.invoices i
left join lateral (
  select sum(p.amount) as amount_paid
  from public.invoice_payments p
  where p.invoice_id = i.id
    and p.deleted_at is null
) paid on true
where i.deleted_at is null;

comment on view public.invoice_list_rows is
  'Non-deleted invoices with lifecycle and amount paid. Status is derived per call, because it depends on the business date.';

-- ---------------------------------------------------------------------
-- 4. Every invoice in a company, with its derived status and the names
--    the list shows and searches by. Names of deleted projects, clients
--    and estimates are left out, as the page already leaves them out.
-- ---------------------------------------------------------------------

create or replace function public.invoice_list_base(p_company_id uuid, p_today date)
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
  estimate_title text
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
    e.title as estimate_title
  from public.invoice_list_rows r
  left join public.projects p on p.id = r.project_id and p.deleted_at is null
  left join public.clients c on c.id = r.client_id and c.deleted_at is null
  left join public.estimates e on e.id = r.estimate_id and e.deleted_at is null
  where r.company_id = p_company_id
$$;

-- ---------------------------------------------------------------------
-- 5. One page of the list: tab, search, sort and paging, as the page
--    applies them. Paid invoices sink to the bottom, as before.
--    `total_count` is the number of rows matching the tab and search
--    across all pages, so the caller can show "Showing X of Y".
-- ---------------------------------------------------------------------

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
  if p_tab not in ('all', 'open', 'draft', 'paid', 'cancelled', 'void') then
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
        or (p_tab = 'open' and b.status in ('sent', 'viewed', 'partially_paid', 'overdue'))
        or (p_tab = 'draft' and b.status = 'draft')
        or (p_tab = 'paid' and b.status = 'paid')
        or (p_tab in ('cancelled', 'void') and b.status = p_tab)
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
    f.project_name, f.client_name, f.estimate_title,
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

-- ---------------------------------------------------------------------
-- 6. Tab counts and the company-wide strip. Like the page, these ignore
--    the tab and the search, so they always show the whole picture.
--    Outstanding = billed, still open, with a balance to collect.
--    Overdue and outstanding amounts are remaining balances (total less
--    payments); drafts and paid-in-full amounts are invoice totals.
-- ---------------------------------------------------------------------

create or replace function public.invoice_list_summary(p_company_id uuid, p_today date)
returns table (
  all_count bigint,
  open_count bigint,
  draft_count bigint,
  paid_count bigint,
  cancelled_count bigint,
  void_count bigint,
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

-- ---------------------------------------------------------------------
-- Access. Callers are signed-in users; the anon role never reads invoices.
-- ---------------------------------------------------------------------

revoke all on public.invoice_list_rows from anon;
grant select on public.invoice_list_rows to authenticated, service_role;

revoke execute on function public.invoice_to_lifecycle(text) from public, anon;
revoke execute on function public.invoice_lifecycle(text, text, boolean) from public, anon;
revoke execute on function public.invoice_payment_status(numeric, numeric) from public, anon;
revoke execute on function public.invoice_derived_status(text, numeric, numeric, date, date) from public, anon;
revoke execute on function public.invoice_list_base(uuid, date) from public, anon;
revoke execute on function public.list_invoices_page(uuid, date, text, text, text, integer, integer) from public, anon;
revoke execute on function public.invoice_list_summary(uuid, date) from public, anon;

grant execute on function public.invoice_to_lifecycle(text) to authenticated, service_role;
grant execute on function public.invoice_lifecycle(text, text, boolean) to authenticated, service_role;
grant execute on function public.invoice_payment_status(numeric, numeric) to authenticated, service_role;
grant execute on function public.invoice_derived_status(text, numeric, numeric, date, date) to authenticated, service_role;
grant execute on function public.invoice_list_base(uuid, date) to authenticated, service_role;
grant execute on function public.list_invoices_page(uuid, date, text, text, text, integer, integer) to authenticated, service_role;
grant execute on function public.invoice_list_summary(uuid, date) to authenticated, service_role;

commit;
