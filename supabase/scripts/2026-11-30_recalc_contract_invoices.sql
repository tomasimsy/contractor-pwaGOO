-- One-time correction: contract invoices must bill the estimate only
-- (items + markup - discount + tax), not approved change orders. Change
-- orders are billed on their own invoices.
--
-- Run in two steps:
--   1. Run the SELECT below to review what will change.
--   2. Run the UPDATE block. It ends in ROLLBACK; change it to COMMIT once
--      the preview looks right.
--
-- Invoices with payments are included. Their status and remaining balance are
-- recalculated the same way the app does it.

-- ---------- 1. Preview ----------
with contract_totals as (
  select
    e.id as estimate_id,
    e.company_id,
    coalesce((select sum(i.total) from public.estimate_items i
              where i.estimate_id = e.id and i.deleted_at is null), 0) as items_subtotal,
    coalesce(e.markup, 0) as markup,
    coalesce(e.discount, 0) as discount,
    coalesce(e.tax_rate, 0) as tax_rate
  from public.estimates e
),
computed as (
  select
    estimate_id, company_id,
    items_subtotal + markup - discount + (items_subtotal * tax_rate / 100) as contract_total
  from contract_totals
)
select
  inv.id as invoice_id,
  inv.invoice_number,
  inv.total as current_total,
  round(c.contract_total, 2) as new_total,
  inv.amount_paid
from public.invoices inv
join computed c on c.estimate_id = inv.estimate_id and c.company_id = inv.company_id
where inv.change_order_id is null
  and inv.is_deleted = false
  and abs(inv.total - round(c.contract_total, 2)) > 0.005
order by inv.invoice_number;

-- ---------- 2. Update (ROLLBACK until the preview is confirmed) ----------
begin;

with contract_totals as (
  select
    e.id as estimate_id,
    e.company_id,
    coalesce((select sum(i.total) from public.estimate_items i
              where i.estimate_id = e.id and i.deleted_at is null), 0) as items_subtotal,
    coalesce(e.markup, 0) as markup,
    coalesce(e.discount, 0) as discount,
    coalesce(e.tax_rate, 0) as tax_rate
  from public.estimates e
),
computed as (
  select
    estimate_id, company_id,
    round(items_subtotal + markup - discount + (items_subtotal * tax_rate / 100), 2) as contract_total
  from contract_totals
)
update public.invoices inv
set
  total = c.contract_total,
  remaining_balance = c.contract_total - coalesce(inv.amount_paid, 0),
  status = case
    when coalesce(inv.amount_paid, 0) = 0 then 'pending'
    when coalesce(inv.amount_paid, 0) >= c.contract_total then 'paid'
    else 'partial'
  end,
  payment_status = case
    when coalesce(inv.amount_paid, 0) = 0 then 'unpaid'
    when coalesce(inv.amount_paid, 0) >= c.contract_total then 'paid'
    else 'partial'
  end
from computed c
where inv.estimate_id = c.estimate_id
  and inv.company_id = c.company_id
  and inv.change_order_id is null
  and inv.is_deleted = false;

-- Check the result, then change ROLLBACK to COMMIT.
rollback;
