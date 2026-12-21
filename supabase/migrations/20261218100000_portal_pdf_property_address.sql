-- The customer's "Download PDF" (from the portal link) now shows the job
-- site address. That PDF is built without a login, so it cannot read
-- properties or projects itself and left the Property line out.
--
-- Same function as 20261204100000_portal_pdf_area_line_items.sql, plus one
-- key: 'property_address'. No table, column, RLS or grant changes.
-- Can run before or after 20261215120000_estimate_property.sql.
--
-- Verification (run after applying):
-- select public.get_portal_estimate_pdf_data(customer_token) ->> 'property_address'
--   from public.estimates where customer_token is not null and deleted_at is null limit 5;

create or replace function public.get_portal_estimate_pdf_data(p_token text)
returns json
language sql
security definer
stable
set search_path = public
as $$
  select case when e.id is null then null else json_build_object(
    'estimate', row_to_json(e),
    'client', (select row_to_json(cl) from public.clients cl where cl.id = e.client_id),
    'items', (
      select coalesce(json_agg(row_to_json(ei)), '[]'::json)
      from public.estimate_items ei
      where ei.estimate_id = e.id and ei.deleted_at is null
    ),
    'roofing_areas', (
      select coalesce(json_agg(row_to_json(ea) order by ea.sequence_number), '[]'::json)
      from public.estimate_areas ea
      where ea.estimate_id = e.id and ea.deleted_at is null
    ),
    'roofing_area_photos', (
      select coalesce(json_agg(row_to_json(eap) order by eap.display_order), '[]'::json)
      from public.estimate_area_photos eap
      where eap.estimate_area_id in (
        select ea.id from public.estimate_areas ea where ea.estimate_id = e.id and ea.deleted_at is null
      ) and eap.deleted_at is null
    ),
    'roofing_area_line_items', (
      select coalesce(json_agg(row_to_json(eli) order by eli.sequence_number), '[]'::json)
      from public.estimate_area_line_items eli
      where eli.estimate_area_id in (
        select ea.id from public.estimate_areas ea where ea.estimate_id = e.id and ea.deleted_at is null
      ) and eli.deleted_at is null
    ),
    'estimate_photos', (
      select coalesce(json_agg(row_to_json(ep) order by ep.display_order), '[]'::json)
      from public.estimate_photos ep
      where ep.estimate_id = e.id and ep.deleted_at is null
    ),
    'change_orders', (
      select coalesce(json_agg(json_build_object('total_amount', co.total_amount, 'tax', co.tax, 'status', co.status)), '[]'::json)
      from public.change_orders co
      where co.estimate_id = e.id and co.company_id = e.company_id and co.deleted_at is null
    ),
    'company_settings', (select row_to_json(cs) from public.company_settings cs where cs.company_id = e.company_id),
    'company_name', (select c.name from public.companies c where c.id = e.company_id),
    -- Job site address, one line, the same way the portal page builds it
    -- (get_customer_portal): the estimate's own property, else its
    -- project's. Read through row_to_json so this works whether or not
    -- 20261215120000_estimate_property has added estimates.property_id.
    'property_address', (
      select nullif(array_to_string(array[
        nullif(trim(pr.street), ''),
        nullif(concat_ws(', ', nullif(trim(pr.city), ''), nullif(trim(pr.state), '')), ''),
        nullif(trim(pr.zip), '')
      ], ', '), '')
      from public.properties pr
      where pr.id = coalesce(
        (row_to_json(e)->>'property_id')::uuid,
        (select pj.property_id from public.projects pj where pj.id = e.project_id)
      )
    )
  ) end
  from public.estimates e
  where e.customer_token = p_token
    and e.deleted_at is null;
$$;

grant execute on function public.get_portal_estimate_pdf_data(text) to anon, authenticated;
