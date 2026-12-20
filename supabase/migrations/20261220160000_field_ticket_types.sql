-- Field ticket types: Service, Field bid, Inspection.
-- Add-only. Safe to run more than once.

alter table public.estimates
  add column if not exists field_ticket_type text;

do $$ begin
  alter table public.estimates
    add constraint estimates_field_ticket_type_check
    check (field_ticket_type is null or field_ticket_type in ('service','field_bid','inspection'));
exception when duplicate_object then null; end $$;

alter table public.company_settings
  add column if not exists inspection_disclaimer text;

-- Visit type (+ inspection fine print) for jobs the caller can open.
-- No prices. Field agents read it here because field_lead_block hides estimates.
create or replace function public.field_job_tickets(p_estimate_ids uuid[])
returns table (estimate_id uuid, ticket_type text, disclaimer text)
language sql
stable
security definer
set search_path = public
as $$
  select e.id,
         e.field_ticket_type,
         case when e.field_ticket_type = 'inspection'
              then (select nullif(btrim(cs.inspection_disclaimer), '')
                    from public.company_settings cs where cs.company_id = e.company_id limit 1)
         end
  from public.estimates e
  where e.id = any(p_estimate_ids)
    and e.deleted_at is null
    and public.field_job_can_access(e.id)
$$;

revoke all on function public.field_job_tickets(uuid[]) from public;
grant execute on function public.field_job_tickets(uuid[]) to authenticated;
