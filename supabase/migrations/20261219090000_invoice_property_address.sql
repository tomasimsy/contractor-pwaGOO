-- The customer's invoice link (/invoice/[id]) and its PDF now show the
-- job site address (Property), like the estimate portal and PDF do.
--
-- get_public_invoice's body lives outside this repo, so rather than
-- rewrite it this adds one small token-scoped function, the same shape
-- as get_portal_invoice_profile_id. New function only: no table, column,
-- RLS or grant changes on existing objects.
--
-- Which property: the invoice's estimate's own property, else that
-- estimate's project's, else the invoice's own project's. Same one-line
-- format as get_portal_estimate_pdf_data's 'property_address'.
-- estimates.property_id is read through row_to_json so this runs whether
-- or not 20261215120000_estimate_property has been applied.
--
-- Verification (run after applying):
-- select invoice_number, public.get_portal_invoice_property_address(customer_token)
--   from public.invoices where customer_token is not null and deleted_at is null limit 5;

create or replace function public.get_portal_invoice_property_address(p_token text)
returns text
language sql
security definer
stable
set search_path = public
as $$
  select nullif(array_to_string(array[
    nullif(trim(pr.street), ''),
    nullif(concat_ws(', ', nullif(trim(pr.city), ''), nullif(trim(pr.state), '')), ''),
    nullif(trim(pr.zip), '')
  ], ', '), '')
  from public.invoices i
  left join public.estimates e on e.id = i.estimate_id
  join public.properties pr on pr.id = coalesce(
    (row_to_json(e)->>'property_id')::uuid,
    (select pj.property_id from public.projects pj where pj.id = e.project_id),
    (select pj.property_id from public.projects pj where pj.id = i.project_id)
  )
  where i.customer_token = p_token
    and i.deleted_at is null
  limit 1;
$$;

grant execute on function public.get_portal_invoice_property_address(text) to anon, authenticated;
