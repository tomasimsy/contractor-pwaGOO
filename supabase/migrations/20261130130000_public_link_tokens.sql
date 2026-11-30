-- Customer links (/public/estimates/:id, /public/invoices/:id).
-- Viewing stays open to anyone with the link. Anything that changes data
-- (signing, removing a signature, approving or rejecting a change order)
-- now also needs the record's secret token, carried in the link as ?t=.
--
-- Tokens live in their own table, not on estimates/invoices, because the
-- public bundle functions return whole rows (to_json(e)); a token column
-- there would hand the token to anyone who opens the bare link.

create table if not exists public.customer_link_tokens (
  record_type text not null check (record_type in ('estimate', 'invoice')),
  record_id uuid not null,
  token uuid not null default gen_random_uuid(),
  primary key (record_type, record_id)
);

-- Locked down: nothing reads this table directly. Only the security
-- definer functions below touch it.
alter table public.customer_link_tokens enable row level security;

insert into public.customer_link_tokens (record_type, record_id)
select 'estimate', id from public.estimates
on conflict do nothing;

insert into public.customer_link_tokens (record_type, record_id)
select 'invoice', id from public.invoices
on conflict do nothing;

-- Used by the app (signed-in users) to build a customer link.
create or replace function public.get_customer_link_token(p_type text, p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token uuid;
begin
  insert into public.customer_link_tokens (record_type, record_id)
  values (p_type, p_id)
  on conflict do nothing;
  select token into v_token from public.customer_link_tokens
  where record_type = p_type and record_id = p_id;
  return v_token;
end;
$$;

create or replace function public.customer_link_token_matches(p_type text, p_id uuid, p_token uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.customer_link_tokens
    where record_type = p_type and record_id = p_id and token = p_token
  );
$$;

-- Replace the old, token-less action functions.
drop function if exists public.sign_public_estimate(uuid, jsonb);
drop function if exists public.remove_public_estimate_signature(uuid);
drop function if exists public.approve_public_change_order(uuid);
drop function if exists public.reject_public_change_order(uuid);
drop function if exists public.sign_public_invoice(uuid, jsonb);

create or replace function public.sign_public_estimate(p_estimate_id uuid, p_token uuid, p_signature jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.customer_link_token_matches('estimate', p_estimate_id, p_token) then
    raise exception 'This link is not valid for this estimate';
  end if;
  update public.estimates set signature = p_signature, status = 'approved'
  where id = p_estimate_id;
end;
$$;

create or replace function public.remove_public_estimate_signature(p_estimate_id uuid, p_token uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.customer_link_token_matches('estimate', p_estimate_id, p_token) then
    raise exception 'This link is not valid for this estimate';
  end if;
  update public.estimates set signature = null, status = 'pending'
  where id = p_estimate_id;
end;
$$;

create or replace function public.sign_public_invoice(p_invoice_id uuid, p_token uuid, p_signature jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.customer_link_token_matches('invoice', p_invoice_id, p_token) then
    raise exception 'This link is not valid for this invoice';
  end if;
  update public.invoices set signature = p_signature, status = 'signed'
  where id = p_invoice_id;
end;
$$;

create or replace function public.reject_public_change_order(p_change_order_id uuid, p_token uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_estimate_id uuid;
begin
  select estimate_id into v_estimate_id from public.change_orders where id = p_change_order_id;
  if v_estimate_id is null or not public.customer_link_token_matches('estimate', v_estimate_id, p_token) then
    raise exception 'This link is not valid for this change order';
  end if;
  update public.change_orders set status = 'rejected', rejected_at = now()
  where id = p_change_order_id;
end;
$$;

-- Approving a change order recomputes the estimate total the same way the
-- app does (items + markup - discount + tax + approved change orders) and
-- keeps contract invoices in step, so a customer approving from the link
-- cannot leave a different total than the one the estimate and PDFs show.
create or replace function public.approve_public_change_order(p_change_order_id uuid, p_token uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_estimate_id uuid;
  v_items numeric;
  v_markup numeric;
  v_discount numeric;
  v_rate numeric;
  v_tax numeric;
  v_approved numeric;
  v_total numeric;
  v_contract numeric;
begin
  select estimate_id into v_estimate_id from public.change_orders where id = p_change_order_id;
  if v_estimate_id is null or not public.customer_link_token_matches('estimate', v_estimate_id, p_token) then
    raise exception 'This link is not valid for this change order';
  end if;

  update public.change_orders set status = 'approved', approved_at = now()
  where id = p_change_order_id;

  select coalesce(sum(total), 0) into v_items
  from public.estimate_items where estimate_id = v_estimate_id and deleted_at is null;
  select coalesce(markup, 0), coalesce(discount, 0), coalesce(tax_rate, 0)
    into v_markup, v_discount, v_rate
  from public.estimates where id = v_estimate_id;
  v_tax := round(v_items * v_rate / 100, 2);
  select coalesce(sum(total_amount), 0) into v_approved
  from public.change_orders
  where estimate_id = v_estimate_id and status = 'approved' and deleted_at is null;
  v_total := v_items + v_markup - v_discount + v_tax + v_approved;

  update public.estimates set total = v_total where id = v_estimate_id;

  -- Contract invoices bill the estimate only; change orders have their own invoices.
  v_contract := v_total - v_approved;
  update public.invoices i set
    total = v_contract,
    remaining_balance = v_contract - coalesce(i.amount_paid, 0),
    status = case
      when coalesce(i.amount_paid, 0) = 0 then 'pending'
      when coalesce(i.amount_paid, 0) >= v_contract then 'paid'
      else 'partial' end,
    payment_status = case
      when coalesce(i.amount_paid, 0) = 0 then 'unpaid'
      when coalesce(i.amount_paid, 0) >= v_contract then 'paid'
      else 'partial' end,
    paid_at = case
      when coalesce(i.amount_paid, 0) > 0 and coalesce(i.amount_paid, 0) >= v_contract
        then coalesce(i.paid_at, now())
      else i.paid_at end
  where i.estimate_id = v_estimate_id and i.change_order_id is null and i.is_deleted = false;
end;
$$;

grant execute on function public.get_customer_link_token(text, uuid) to authenticated;
grant execute on function public.sign_public_estimate(uuid, uuid, jsonb) to anon, authenticated;
grant execute on function public.remove_public_estimate_signature(uuid, uuid) to anon, authenticated;
grant execute on function public.sign_public_invoice(uuid, uuid, jsonb) to anon, authenticated;
grant execute on function public.approve_public_change_order(uuid, uuid) to anon, authenticated;
grant execute on function public.reject_public_change_order(uuid, uuid) to anon, authenticated;
