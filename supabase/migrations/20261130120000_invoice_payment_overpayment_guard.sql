-- Reject any payment that would push an invoice's paid total above its total.
-- The UI already blocks this, but the check lived only in the browser; this
-- makes the database enforce it too.
--
-- Note: a payment that is updated (not just inserted) is checked against the
-- other live payments on the invoice, so editing an existing overpayment will
-- fail until it is corrected.

create or replace function public.guard_invoice_payment_overpayment()
returns trigger
language plpgsql
as $$
declare
  inv_total numeric;
  already_paid numeric;
begin
  -- Soft-deleted rows never count toward what has been paid.
  if new.deleted_at is not null then
    return new;
  end if;

  select total into inv_total
  from public.invoices
  where id = new.invoice_id;

  select coalesce(sum(amount), 0) into already_paid
  from public.invoice_payments
  where invoice_id = new.invoice_id
    and deleted_at is null
    and id is distinct from new.id;

  -- Half-cent tolerance for numeric rounding.
  if already_paid + new.amount > coalesce(inv_total, 0) + 0.005 then
    raise exception 'Payment of % would exceed the invoice total of % (already paid %)',
      new.amount, inv_total, already_paid
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_invoice_payment_overpayment on public.invoice_payments;
create trigger trg_guard_invoice_payment_overpayment
  before insert or update on public.invoice_payments
  for each row
  execute function public.guard_invoice_payment_overpayment();
