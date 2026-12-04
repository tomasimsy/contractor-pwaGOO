-- =====================================================================
-- Estimate Roof V2: allow a 'travel' category on per-area line items,
-- so each roof area can carry Labor, Material and Travel cost rows.
-- Additive only: existing rows keep their material / labor / other value.
-- =====================================================================

alter table public.estimate_area_line_items
  drop constraint if exists estimate_area_line_items_category_check;

alter table public.estimate_area_line_items
  add constraint estimate_area_line_items_category_check
  check (category in ('material', 'labor', 'travel', 'other'));
