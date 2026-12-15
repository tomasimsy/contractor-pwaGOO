-- =====================================================================
-- Estimate property — ADDITIVE ONLY.
--
-- A project can be done at several of a client's properties, so each
-- estimate now records the property it is for.
--
-- What this migration does:
--   * Adds estimates.property_id (nullable, references properties).
--     Existing estimates keep NULL: the app then shows the project's
--     property, exactly as before, so old estimates, PDFs and portal
--     pages do not change.
--   * Recreates public.get_customer_portal with the same body as
--     20261209090000_portal_property_address.sql, except that
--     'property_address' reads the estimate's property first, then the
--     project's.
--
-- What it does NOT do:
--   * No backfill, no change to projects.property_id, no change to any
--     existing column, RLS policy or financial table.
--
-- Run BEFORE deploying the code that writes estimates.property_id.
-- Confirm the live get_customer_portal matches 20261209090000 first.
-- =====================================================================

alter table public.estimates
  add column if not exists property_id uuid references public.properties(id) on delete set null;

create index if not exists estimates_property_id_idx
  on public.estimates (property_id) where property_id is not null;

comment on column public.estimates.property_id is
  'The property (job site) this estimate is for. Nullable: NULL means use the project''s property (projects.property_id), which is how every estimate made before this column existed reads.';

CREATE OR REPLACE FUNCTION public.get_customer_portal(p_token text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select jsonb_build_object(
    'estimate', jsonb_build_object(
      'id', est.id,
      'estimate_number', est.estimate_number,
      'title', est.title,
      'description', est.description,
      'status', est.status,
      'subtotal', est.subtotal,
      'total', est.total,
      'deposit_amount', est.deposit_amount,
      'signature', est.signature,
      'created_at', est.created_at
    ),
    'line_items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', it.id, 'name', it.name, 'description', it.description,
        'quantity', it.quantity, 'unit_price', it.unit_price, 'total', it.total
      ) order by it.created_at)
      from public.estimate_items it
      where it.estimate_id = est.id and it.deleted_at is null
    ), '[]'::jsonb),
    -- APPROVED only. Pending/draft/rejected are internal deliberations;
    -- a customer must never see work we considered and declined.
    'change_orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'change_order_number', co.change_order_number,
        'title', co.title,
        'description', co.description,
        'total_amount', coalesce(co.total_amount, 0),
        'tax', coalesce(co.tax, 0),
        'approved_at', co.approved_at
      ) order by co.approved_at nulls last, co.created_at)
      from public.change_orders co
      where co.estimate_id = est.id
        and co.status = 'approved'
        and co.deleted_at is null
    ), '[]'::jsonb),
    -- Invoices raised against this estimate, each with its own payments
    -- so the portal can show a real balance per invoice. Voided and
    -- cancelled invoices are excluded — a customer should not be
    -- presented with a bill that was withdrawn.
    'invoices', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', inv.id,
        'invoice_number', inv.invoice_number,
        'status', inv.status,
        'issue_date', inv.issue_date,
        'due_date', inv.due_date,
        'subtotal', inv.subtotal,
        'tax', inv.tax,
        'total', inv.total,
        'customer_token', inv.customer_token,  -- so the portal can deep-link to the invoice's own page/PDF
        'payments', coalesce((
          select jsonb_agg(jsonb_build_object(
            'amount', p.amount, 'payment_date', p.payment_date, 'method', p.method
          ) order by p.payment_date)
          from public.invoice_payments p
          where p.invoice_id = inv.id and p.deleted_at is null
        ), '[]'::jsonb)
      ) order by inv.issue_date nulls last, inv.created_at)
      from public.invoices inv
      where inv.estimate_id = est.id
        and inv.deleted_at is null
        and coalesce(inv.status, '') not in ('void', 'cancelled')
    ), '[]'::jsonb),
    'client', (
      select jsonb_build_object('name', c.name, 'email', c.email, 'phone', c.phone, 'address', c.address)
      from public.clients c
      where c.id = est.client_id and c.deleted_at is null
    ),
    'company', (
      select jsonb_build_object(
        'company_name', cs.company_name, 'dba', cs.dba,
        'company_address', cs.company_address, 'company_phone', cs.company_phone,
        'company_email', cs.company_email, 'footer_message', cs.footer_message,
        'payment_instructions', cs.payment_instructions,
        'terms_conditions', cs.terms_conditions, 'warranty_text', cs.warranty_text
      )
      from public.company_settings cs
      where cs.company_id = est.company_id
    ),
    -- Job site address: the estimate's own property, else its project's
    -- property (estimates made before estimates.property_id existed).
    -- Same rule as loadJobPropertyAddress in lib/pdf/estimateProposal.ts.
    'property_address', (
      select nullif(array_to_string(array[
        nullif(trim(pr.street), ''),
        nullif(concat_ws(', ', nullif(trim(pr.city), ''), nullif(trim(pr.state), '')), ''),
        nullif(trim(pr.zip), '')
      ], ', '), '')
      from public.properties pr
      where pr.id = coalesce(
        est.property_id,
        (select pj.property_id from public.projects pj where pj.id = est.project_id)
      )
    )
  )
  from public.estimates est
  where est.customer_token is not null
    and est.customer_token = p_token
    and est.deleted_at is null;
$$;

-- Verification (run after applying):
-- select id, project_id, property_id from public.estimates order by created_at desc limit 5;
-- select public.get_customer_portal(customer_token) -> 'property_address' from public.estimates where customer_token is not null limit 5;
