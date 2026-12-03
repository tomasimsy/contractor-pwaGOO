-- QA fix: the customer portal response no longer includes internal markup, discount, or tax rate.
-- The stored total already includes them, and the portal shows that total.
--
-- DO NOT RUN until reviewed and approved. Run on a backup first, then run the verification query at the bottom.
-- Recreates public.get_customer_portal with the same body, minus three fields.
-- Source: the function as it appears in supabase/schema-snapshot.sql. Confirm the live definition matches before running.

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
    )
  )
  from public.estimates est
  where est.customer_token is not null
    and est.customer_token = p_token
    and est.deleted_at is null;
$$;

-- Verification (run after applying):
-- select pg_get_functiondef('public.get_customer_portal(text)'::regprocedure) ilike '%''markup''%';  -- expect false
