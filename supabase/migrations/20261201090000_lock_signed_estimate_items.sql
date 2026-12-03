-- QA fix: a signed estimate's line items and scope can't be changed by staff, in the database
-- and not only in the browser (the form lock was UI-only).
--
-- DO NOT RUN until reviewed and approved. Run on a backup first, then run the verification queries at the bottom.
--
-- Rules:
--   * While estimates.signature is set, its line items cannot be inserted, changed or deleted.
--   * While signed, changing markup, discount, tax_rate, deposit_amount, title or description is refused.
--   * Removing the signature (signature set to null) is still allowed, so staff can void it and edit.
--   * total and subtotal are NOT locked: approved change orders update them on signed estimates.

create or replace function public.block_signed_estimate_items()
returns trigger
language plpgsql
as $$
declare
  parent_id uuid := coalesce(new.estimate_id, old.estimate_id);
begin
  if exists (select 1 from public.estimates e where e.id = parent_id and e.signature is not null) then
    raise exception 'This estimate is signed. Remove the signature before changing its line items.';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists estimate_items_block_when_signed on public.estimate_items;
create trigger estimate_items_block_when_signed
  before insert or update or delete on public.estimate_items
  for each row execute function public.block_signed_estimate_items();

create or replace function public.block_signed_estimate_pricing()
returns trigger
language plpgsql
as $$
begin
  if old.signature is not null and new.signature is not null and (
       new.markup is distinct from old.markup
    or new.discount is distinct from old.discount
    or new.tax_rate is distinct from old.tax_rate
    or new.deposit_amount is distinct from old.deposit_amount
    or new.title is distinct from old.title
    or new.description is distinct from old.description
  ) then
    raise exception 'This estimate is signed. Remove the signature before changing its pricing or scope.';
  end if;
  return new;
end;
$$;

drop trigger if exists estimates_block_pricing_when_signed on public.estimates;
create trigger estimates_block_pricing_when_signed
  before update on public.estimates
  for each row execute function public.block_signed_estimate_pricing();

-- ---------------------------------------------------------------------------
-- Verification (run after applying, on the backup first)
-- ---------------------------------------------------------------------------
-- select tgname from pg_trigger where tgname in ('estimate_items_block_when_signed', 'estimates_block_pricing_when_signed');
--   expect: 2 rows
-- Test on a backup: sign a test estimate, then try to change one of its line items. Expect the error above.

-- ---------------------------------------------------------------------------
-- Rollback
-- ---------------------------------------------------------------------------
-- drop trigger if exists estimate_items_block_when_signed on public.estimate_items;
-- drop trigger if exists estimates_block_pricing_when_signed on public.estimates;
-- drop function if exists public.block_signed_estimate_items();
-- drop function if exists public.block_signed_estimate_pricing();
