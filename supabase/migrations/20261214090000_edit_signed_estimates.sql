-- =====================================================================
-- Signed estimates can be edited. The signature stays.
--
-- Owner decision (Dec 14, 2026): staff may change a signed estimate's
-- line items, pricing, title and scope without removing the signature and
-- without the customer signing again.
--
--   1. Removes the two lock triggers from 20261201090000_lock_signed_estimate_items.sql
--      (they refused every save of a signed estimate).
--   2. Adds estimates.signed_snapshot: what the customer actually signed
--      (title, scope, pricing, totals, line items), written by the database
--      the moment a signature is recorded and cleared when it is removed.
--      Staff edits never touch it, so the signed version stays on record.
--   3. Backfills a snapshot for estimates that are already signed, from their
--      current values (marked "backfilled": they could not be edited while the
--      lock was on, so current values are the signed ones).
--
-- Every change to estimates is already written to audit_logs by the generic
-- trg_audit_log trigger (old and new values), so edits after signing are
-- logged with who made them.
--
-- ADDITIVE and idempotent: safe to re-run. Rollback at the bottom.
-- =====================================================================

begin;

-- 1. Remove the lock -------------------------------------------------------
drop trigger if exists estimate_items_block_when_signed on public.estimate_items;
drop trigger if exists estimates_block_pricing_when_signed on public.estimates;
drop function if exists public.block_signed_estimate_items();
drop function if exists public.block_signed_estimate_pricing();

-- 2. Signed snapshot -------------------------------------------------------
alter table public.estimates add column if not exists signed_snapshot jsonb;

create or replace function public.estimate_signed_snapshot_json(est public.estimates, captured text)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'captured', captured,
    'signed_at', coalesce(est.signature->>'date', now()::text),
    'title', est.title,
    'description', est.description,
    'subtotal', est.subtotal,
    'markup', est.markup,
    'discount', est.discount,
    'tax_rate', est.tax_rate,
    'deposit_amount', est.deposit_amount,
    'total', est.total,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', i.name,
        'description', i.description,
        'quantity', i.quantity,
        'unit', i.unit,
        'unit_price', i.unit_price,
        'total', i.total
      ) order by i.created_at)
      from public.estimate_items i
      where i.estimate_id = est.id and i.deleted_at is null
    ), '[]'::jsonb)
  );
$$;

create or replace function public.capture_estimate_signed_snapshot()
returns trigger
language plpgsql
as $$
begin
  if new.signature is not null and old.signature is null then
    new.signed_snapshot := public.estimate_signed_snapshot_json(new, 'at_signing');
  elsif new.signature is null and old.signature is not null then
    new.signed_snapshot := null;
  elsif new.signed_snapshot is distinct from old.signed_snapshot then
    -- Only the database writes this column.
    new.signed_snapshot := old.signed_snapshot;
  end if;
  return new;
end;
$$;

drop trigger if exists estimates_capture_signed_snapshot on public.estimates;
create trigger estimates_capture_signed_snapshot
  before update on public.estimates
  for each row execute function public.capture_estimate_signed_snapshot();

-- 3. Backfill already-signed estimates --------------------------------------
-- The trigger above keeps signed_snapshot unchanged on ordinary updates, so
-- the backfill turns it off for this one statement.
alter table public.estimates disable trigger estimates_capture_signed_snapshot;
update public.estimates e
   set signed_snapshot = public.estimate_signed_snapshot_json(e, 'backfilled')
 where e.signature is not null and e.signed_snapshot is null;
alter table public.estimates enable trigger estimates_capture_signed_snapshot;

commit;

-- ---------------------------------------------------------------------------
-- Verification
-- ---------------------------------------------------------------------------
-- select tgname from pg_trigger where tgname in ('estimate_items_block_when_signed', 'estimates_block_pricing_when_signed');
--   expect: 0 rows
-- select count(*) from public.estimates where signature is not null and signed_snapshot is null;
--   expect: 0

-- ---------------------------------------------------------------------------
-- Rollback (puts the lock back; keeps the snapshot column, which is harmless)
-- ---------------------------------------------------------------------------
-- drop trigger if exists estimates_capture_signed_snapshot on public.estimates;
-- drop function if exists public.capture_estimate_signed_snapshot();
-- then re-run 20261201090000_lock_signed_estimate_items.sql
