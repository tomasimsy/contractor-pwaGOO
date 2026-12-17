-- =====================================================================
-- Customer-paid expenses are pass-through (owner decision Dec 17 2026,
-- master spec R15): shown on the job, never company cost, never owed
-- back. Older rows with paid_by = 'customer' were saved as reimbursable
-- and pending; this clears that so no "owed back" list picks them up.
-- Rows already marked reimbursed are left alone.
--
-- Idempotent: safe to re-run.
-- =====================================================================

update public.estimate_expenses
set reimbursable = false,
    reimbursement_status = 'not_applicable'
where paid_by = 'customer'
  and coalesce(reimbursement_status, 'pending') = 'pending';
