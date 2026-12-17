# OSRPros Master Specification: Data Flows, Formulas and State

**Status:** audit snapshot, read-only. No app code was changed to write this.
**Code audited:** branch `PWA-v2` at `9f18247` (Merge PR #34, Dec 16 2026), the branch the live site builds from.
**Also used:** owner decisions saved in project memory (signed-estimate edits, total approval, field jobs, estimate number consistency, client properties) and the existing design docs (`BUSINESS_RULES.MD`, `docs/CPA_YEAR_END_PACKAGE.md`, `docs/TAX_TODO.md`, `lib/services/*.md`).

Where this document and an older doc disagree, this document describes what the code does today. Line numbers refer to `9f18247`.

How to read it:

- Sections 1 to 8 are the source of truth: what the data is, how it moves, and every formula.
- Section 9 is the sync-risk register: places where an estimate, labor, material, expense, payout or tax change can get lost or disagree between screens. Each item has a severity, file and line references, and a suggested fix.
- Section 10 lists code that is ambiguous and needs a test or a look at live data.
- Section 11 lists the questions only the owner can answer.

---

## 1. The money model in one page

```
Client ─┬─ Property (job sites)
        └─ Project  ("<Client> Project", reused while open)      ← the "job" container
              ├─ Estimate (one per job / proposal)                 ← price
              │    ├─ scope: estimate_items  OR  roof areas + area line items
              │    ├─ markup $, discount $, tax rate %, deposit $
              │    ├─ signature (+ signed_snapshot, pendingTotal, approvedTotals)
              │    ├─ change orders (approved ones add revenue)
              │    ├─ people: subcontractors, sales agents, field agents (team), employees (job pay)
              │    ├─ expenses (estimate_expenses rows)                    ← cost
              │    ├─ time entries (employees' hours)                       ← labor cost
              │    └─ field status / notes / photos (field_job_status …)
              ├─ Invoice(s)  (made at signing, or by hand)                ← billed
              │    └─ Payments (invoice_payments)                          ← collected (cash)
              └─ Expenses with no estimate (project-level costs)
Company-level, no project: vendor bills, overhead expenses, employee wages (payee_payments)
```

Three different profit views exist, on purpose, and they will never show the same number:

| View | Where it shows | Revenue | Cost | Basis |
|---|---|---|---|---|
| **Estimate (job) profit** | Estimate page money panel | estimate total + approved change orders | expense rows on the estimate + unpaid assigned people + approved labor | committed / accrual |
| **Project profit** | Project page | non-void invoice totals + approved change orders not yet on an invoice | expense rows on the project + unpaid assigned people + approved labor | committed / accrual |
| **Company profit (period)** | Dashboard, Accounting, Reports (CPA package) | customer payments dated in the period | paid expense rows dated in the period + employee wages paid in the period | cash |

"Final profit" for a job is therefore the **Estimate** or **Project** view. Taxes use the **Company cash** view. Section 9 explains where these drift apart.

There is **no double-entry general ledger** in production. "Updating the ledger" means writing source rows (`estimate_expenses`, `invoice_payments`, `payee_payments`); every figure is computed from those rows on every read (Section 7).

---

## 2. Entities and the tables that hold them

| Entity | Table(s) | Owning code | Notes |
|---|---|---|---|
| Client | `clients` | `clientService.ts` | |
| Property | `properties` | `propertyService.ts` | `projects.property_id` = default; `estimates.property_id` overrides (PR 27) |
| Project (job container) | `projects` | `projectService.ts`, `estimateCreationWorkflow.ts` | Auto-created per client, reused while not completed/cancelled/archived (`estimateCreationWorkflow.ts:59`) |
| Estimate | `estimates` | `estimateService.ts`, `supabase/estimateService.ts` | `subtotal`/`total` are derived, only `recalculateTotal` writes them |
| Scope lines | `estimate_items` (standard) or `estimate_areas` + `estimate_area_line_items` (roofing) | `getScopeLines` (`supabase/estimateService.ts:349`) | |
| Signature and approvals | `estimates.signature` jsonb, `estimates.signed_snapshot` | `estimateWorkflow.ts`, `totalApproval.ts`, `totalApprovalWorkflow.ts` | snapshot written by DB trigger at signing |
| Change order | `change_orders`, `change_order_line_items` | `changeOrderService.ts`, `changeOrderInvoiceSync.ts` | |
| Invoice | `invoices`, `invoice_items` | `invoiceService.ts`, `supabase/invoiceService.ts` | status is derived, only `lifecycle_status` stored |
| Customer payment | `invoice_payments` | `paymentService.ts` | |
| Expense (every cost) | `estimate_expenses` | `expenseService.ts` | One payment = one expense row (subs, agents, team labor, materials, bills) |
| Subcontractor assignment | `estimate_subcontractors` | `subcontractorService.ts` | contracted amount; no cost by itself |
| Sales agent assignment | `estimate_agents` | `agentCommissionService.ts` | assigned amount; no cost by itself |
| Field agent (team) assignment | `estimate_team_members` | `teamAssignmentService.ts` | `user_id` = profile (login) id; fixed amount per job |
| Employee | `employees`, `employee_pay_rates` | `employeeService.ts`, `lib/payRates.ts` | hourly or daily rate, weekly/biweekly |
| Time entry | `time_entries` | `timeEntryService.ts` | rate copied onto the entry; only approved counts |
| Job pay | `job_pays` | `jobPay.ts` | fixed amount per employee per estimate, mode replace/add |
| Payroll payment | `payee_payments` | `payeePaymentService.ts`, `payeeOwed.ts` | employee wages, team payouts, reimbursements, adjustments |
| Field status | `field_job_status` | migration `20261217090000` | On the way / Started / Done, per job per day |
| Legacy ledger mirror | `financial_transactions` | DB triggers only | written by triggers, read by nothing in the app (Section 7) |

---

## 3. State machines

### 3.1 Estimate status

Source: `ESTIMATE_TRANSITIONS`, `lib/services/validationService.ts:30-54`.

```
draft ──► sent ──► viewed ──► approved ──► converted_to_invoice
  │         │                    ▲  │                │
  │         └──► rejected ──► draft │                │
  └──────────────────────────────────┘ (sign-first)   │
approved ──► draft (signature removed)                │
converted_to_invoice ──► draft (signature removed, no payments)
```

| Trigger | Effect | Code |
|---|---|---|
| Customer signs (portal) or staff signs | signature saved first and never rolled back; `draft/sent/viewed → approved`; closed-out estimate is reopened; project nudged `draft → active → in_progress`; if no invoice exists for the estimate and total > $0, invoice created (due in 30 days) and status `→ converted_to_invoice` | `estimateWorkflow.ts:143-263` |
| Signature removed | blocked if any payment exists on the estimate's invoices; otherwise every invoice for the estimate is soft-deleted, signature cleared, status `→ draft` | `estimateWorkflow.ts:278-322` |
| Close-out (marker, not a status) | `closed_out_at` + reason (`paid`, `no_response`, `manual`); nightly job closes sent+unsigned estimates 7 days after the day-30 notice; still counted in every money figure | `closeOut.ts`, `BUSINESS_RULES.MD` §15 |
| Manual "convert to invoice" | `InvoiceBuilder` calls `createFromEstimate` but does **not** change the estimate status | `components/invoices/InvoiceBuilder.tsx:97` |

Legacy values `converted` and `completed` exist in live data and are treated as "job complete" only by the payables worklist (`financialCalculations.ts:247-251`).

### 3.2 Signed estimate edits and total approval (owner decisions Dec 14-15)

Source: `totalApproval.ts`, `totalApprovalWorkflow.ts:36-66`, `estimateInvoiceSync.ts:43-103`.

1. A signed estimate stays editable and keeps its signature. The signed version is kept in `estimates.signed_snapshot`.
2. After a save, `agreedTotal` = last `signature.approvedTotals` entry, else `signed_snapshot.total`.
3. If the new total equals the agreed total: any pending request is dropped and the invoice follows right away.
4. If the total changed: `signature.pendingTotal` is set; the invoice is **not** touched until the customer taps approve on the portal (`/api/portal/approve-total`).
5. Invoice follow rules (`syncInvoiceWithEstimate`): targets the oldest active invoice; never creates one; updates draft or sent invoices; leaves an invoice alone once any payment exists and tells staff to bill the difference; keeps change-order lines; skips a $0 estimate.

### 3.3 Project (job container) status

Source: `PROJECT_TRANSITIONS`, `validationService.ts:16-28`.

```
draft → active → in_progress → completed → archived
          │          │   ▲          │
          └► on_hold ◄┘   └──────────┘ (undo complete)
any open state → cancelled → archived
```

- Signing pushes `draft/active → in_progress` (best effort).
- "Mark Project Complete" is a button on the **estimate** page. It is allowed only when every invoice **of that estimate** is paid and at least one is paid (`components/estimates/EstimateDetail.tsx:533-563`), but it completes the **whole project**, which may hold the client's other estimates (see risk R2).
- `completed` is what makes job pay and field-agent (team) amounts "earned" (Section 5).

### 3.4 Invoice status

Stored lifecycle (`validationService.ts:63-69`): `draft → sent → viewed`, `draft → cancelled`, `sent/viewed → void`. Displayed status is derived on every read (`deriveInvoiceStatus`, `financialCalculations.ts:354-376`):

1. `cancelled` / `void` win.
2. `paid` if payments ≥ total (overpaid also shows paid).
3. `overdue` if sent/viewed, balance owed and due date < today (partial payments still overdue; drafts never overdue).
4. `partially_paid` if some money received.
5. otherwise the lifecycle status.

Void and cancelled invoices never count as revenue (`isRevenueInvoice`, `financialEngine.ts:372`). A payment on a voided invoice is frozen and still counts as cash collected.

### 3.5 Change orders

`draft → pending → approved | rejected`; `approved → invoiced` is reserved and not reached by any UI (`validationService.ts:71-77`). On approval the change order is appended to the estimate's oldest active invoice as a line `Change Order N` with description `change-order:<uuid>` and unit price = `totalAmount + tax` (`changeOrderInvoiceSync.ts`, `supabase/invoiceService.ts:675-685`). This works on draft and sent invoices, **including ones with payments** (`appendChangeOrderLines`, `supabase/invoiceService.ts:750-764`).

### 3.6 Expenses and reimbursements

- `is_paid` (vendor settled?) defaults to `true` (`schema-snapshot.sql:1959`). An unpaid vendor bill is `is_paid=false` with a `due_date`.
- `paid_by` (who fronted the cash): company, agent, subcontractor, employee, customer. Anything not `company` sets `reimbursable=true` and `reimbursement_status=pending`.
- Reimbursement settled on Payroll → `reimbursement_status=reimbursed`; reversing the Payroll payment sets it back to pending (`supabase/payeePaymentService.ts:265-296`).
- Delete is always soft (`deleted_at` + reason). Deleting an expense whose reimbursement is already settled is blocked.

### 3.7 Time entries

`submitted → approved`. Editing an approved entry sends it back to `submitted` (cost disappears until re-approved). Hours inside a pay period that has been paid are locked; corrections are Payroll adjustments (`supabase/timeEntryService.ts:84-96`). Unpaid hours re-rate when a pay rate is back-dated; paid hours never change (`lib/payRates.ts`, migration `20261029080000`).

### 3.8 Payroll payments (`payee_payments`)

`payment_kind`: `pay` | `reimbursement` | `adjustment`. Never deleted; reversed with a reason (`reversed_at`). Reversal soft-deletes the labor expenses that payment created and re-opens settled reimbursements.

### 3.9 Field job status

Per job per day: `on_the_way → started → done` taps (`field_job_status`, migration `20261217090000`). Display only. **"Done" does not complete the project, close the estimate or make anyone's pay earned.**

---

## 4. End-to-end flow: estimate to final profit

| # | Step | Who | Rows written | Money effect |
|---|---|---|---|---|
| 1 | Create estimate | office or `/field` app | `estimates` (+ project auto-created if the client has no open one), scope rows; optional field-agent date/people on the create form | none (estimate profit view starts showing estimate total as revenue immediately) |
| 2 | Assign people | estimate page tabs: Subs, Sales agents, Field agents (team), Employees | `estimate_subcontractors`, `estimate_agents`, `estimate_team_members`, `job_pays` | the unpaid amount is **committed cost** on the estimate and project at once |
| 3 | Send | office | `estimate_emails`; status `sent` | none |
| 4 | Customer signs | portal or staff | signature, `signed_snapshot`; status `approved`; invoice + `invoice_items` (scope lines, one Markup/Discount line, approved change orders, flat tax); status `converted_to_invoice`; project `in_progress` | project revenue now = invoice total |
| 5 | Work happens | field agent / crew | `field_job_status`, notes, photos, field expenses (`estimate_expenses`), clock-in `time_entries` | each expense is cost at once; hours become cost when approved |
| 6 | Changes | office | change orders (appended to invoice), estimate edits (pending customer approval if total moved) | revenue moves; invoice may or may not follow (Section 3.2, 3.5) |
| 7 | Customer pays | office | `invoice_payments` | cash revenue (company view); invoice status derives to partial/paid |
| 8 | Mark project complete | office, from an estimate page | `projects.status=completed` | job pay and team fixed amounts become earned on Payroll; job pay enters job cost |
| 9 | Pay people | Payroll | subs/agents: expense row typed `subcontractor`/`agent_commission`; team: `labor` expense row + `payee_payments`; employees: `payee_payments` only | committed cost moves into paid expense (job total unchanged); company cash cost rises |
| 10 | Reimburse out-of-pocket | Payroll | `payee_payments` kind `reimbursement`; expenses marked `reimbursed` | no new cost (already counted when entered) |
| 11 | Close out | nightly job / office | `closed_out_at` on paid invoices and stale estimates | none |
| 12 | Year end | Reports → CPA package | none (read-only) | cash-basis income, expenses, payees, net profit |

---

## 5. Formulas

All money formulas live in `lib/services/financialCalculations.ts` (pure) and are composed in `lib/services/financialEngine.ts`.

### 5.1 Estimate price

```
line total            = quantity × unit price                                     (calculateLineItemTotal :51)
roof area base        = material cost + labor cost  (estimated_repair_cost)       (calculateAreaRepairCost :65)
roof area subtotal    = estimated_repair_cost + Σ that area's line items           (areaSubtotals.ts)
subtotal              = Σ scope lines (standard items OR all roof areas)           (getScopeLines)
taxedBase             = subtotal + markup$ − discount$                             (calculateDocumentTotal :85)
tax                   = taxedBase × taxRate% / 100
total                 = taxedBase + tax
balance after deposit = max(0, total − deposit)        (display only; EstimateForm.tsx:547)
```

Rules: discount ≥ 0 and ≤ subtotal + markup (`validateDiscount :128`); deposit ≥ 0 and ≤ total, $0 always allowed (`validateDepositAmount :134`). Markup is stored in dollars; the form's markup % is derived as `markup / subtotal × 100` on load and is not stored (`estimateDraft.ts:62-75, 170-173`). Stored totals self-heal on read if they drift from the scope rows (`needsTotalRecalculation :102`).

Customer outputs (portal, PDFs) spread markup into every price with one factor `(subtotal + markup) / subtotal`; no Markup row is shown (owner rule, Dec 16).

The material and labor figures on a roof area are **sell prices**, not budgeted costs. Nothing compares them to actual expenses.

### 5.2 Invoice made from an estimate

`buildEstimateInvoiceLines` (`estimateInvoiceLines.ts`) plus `createFromEstimate` (`supabase/invoiceService.ts:653-716`):

```
lines     = every scope line
          + one "Markup" (or "Discount") line = taxedBase − subtotal, if not $0
          + one line per approved change order = CO.totalAmount + CO.tax
invoice.tax   = estimate tax (taxedBase × rate)            ← change-order tax is NOT in here
invoice.total = Σ lines + invoice.tax                       (calculateInvoiceTotal :179)
```

A guard refuses the invoice if the change-order lines don't add up to the approved change-order revenue. A $0 estimate is refused. Standalone invoices (no estimate) always have `tax = 0` (`createStandalone :718`).

### 5.3 Customer payments and balances

```
amountPaid        = Σ active invoice_payments
remainingBalance  = total − amountPaid      (negative = overpaid)       (:383)
payment status    = overpaid | paid | partial | unpaid                 (derivePaymentStatus :229)
```

Overpayment is refused unless `allowOverpayment` (`supabase/paymentService.ts:163-170`).

### 5.4 Change-order revenue

```
CO revenue                 = totalAmount + tax                          (:167)
approved CO total          = Σ CO revenue where status = approved       (:202)
estimate revised total     = estimate.total + approved CO total         (:214)
```

### 5.5 Job cost and profit (estimate view and project view)

One definition, `calculateJobProfit` (`financialCalculations.ts:490-503`):

```
totalExpenses = expenseItems            (every non-deleted expense row: materials, labor, subs, agents, permits…)
              + mileageCosts            (always 0 today: no mileage table wired)
              + committedRemaining      (assigned but not yet paid, per payee: max(0, assigned − paid))
              + laborCost               (approved employee hours × rate, + job pay once project completed)

grossProfit   = revenue − (subcontractor expense rows + agent commission expense rows)
netProfit     = revenue − totalExpenses
margin %      = netProfit / revenue × 100   (0 when revenue is 0)
```

Paying a sub, agent or field agent moves the money from `committedRemaining` into `expenseItems`, so the job's total cost does not change when they are paid.

Revenue differs by view:

| | Revenue | Code |
|---|---|---|
| Estimate view | `estimate.total + approved change orders` (estimate price, signed or not, invoiced or not) | `financialEngine.ts:847` |
| Project view | `Σ non-void/cancelled invoice totals + approved change orders not yet on an invoice` | `financialEngine.ts:555-581` |

Cost differs by view: the estimate view sees only expenses tagged with that estimate and only sub/agent assignments that name that estimate; the project view sees every expense on the project (including ones with no estimate) and every assignment on the project.

### 5.6 Employee labor cost

`entryLaborCosts` (`timeEntryService.ts`) and `applyJobPay` (`jobPay.ts`):

```
hourly entry   = hours × rate (rate frozen on the entry), approved entries only
daily entry    = day rate × (entry hours / that person's hours that day)   → one day paid once, split across jobs
job pay        = fixed $ per employee per estimate, counted only when the estimate's PROJECT status = completed
   mode replace: that employee's hourly cost on that estimate becomes 0
   mode add:     hourly cost stays, job pay is on top
company time   = entries with no estimate: in company payroll, never in a job's cost
```

### 5.7 What people are owed (Payroll)

`computePayees` (`payeeOwed.ts`) and `subcontractorPayroll.ts`:

| Person | Earned | Paid | Owed |
|---|---|---|---|
| Employee | approved hourly (up to the pay-period end) + job pay on completed projects | live `pay` payments | `max(0, earned − paid + adjustments) + pending reimbursements` |
| Field agent (team) | fixed amount per job, **only once the project is completed** | labor expense rows paid to them on that job | `max(0, amount − paid)` per job |
| Subcontractor / sales agent | assignment amount | expense rows typed `subcontractor` / `agent_commission` naming that payee (and job) | per job, `max(0, assigned − paid)`; estimate-less assignments share unclaimed payments oldest first (`allocatePaidAcrossContracts`) |

A payable is "due" when its job is complete. Which jobs count as complete differs by screen (risk R1).

### 5.8 Sales agent commission helper

`calculateAgentCommissionSplit` (`financialCalculations.ts:533`), used by the expense dialog (`components/expenses/ExpenseDialog.tsx:182`):

```
base           = estimate netProfit (Section 5.5, estimate view)
total          = base × commission %
per agent      = total / number of agents selected
company keeps  = base − total
```

The amount saved is whatever the user leaves in the per-agent box (they can override it).

### 5.9 Company (period, cash) figures: Dashboard, Accounting

`getCompanyFinancials` (`financialEngine.ts:1258-1407`):

```
revenue             = Σ customer payments dated in range
expenseItems        = Σ expense rows with is_paid = true, dated in range (expense_date)
laborCost           = Σ employee wage payments (payee_payments kind=pay, not reversed, minus reimbursement parts) paid in range
totalExpenses       = expenseItems + mileage + laborCost
netProfit           = revenue − totalExpenses
totalInvoiced       = Σ billed (non-draft, non-void) invoices issued in range
totalOutstanding    = totalInvoiced − revenue   (both period-scoped)
payables            = lifetime outstanding to subs + agents (not period-scoped)
```

### 5.10 Tax figures

There is **one** tax-liability formula in the code, `getTaxSummary` (`financialEngine.ts:1615-1665`), and **no page calls it**. The Tax Center page is a placeholder (`app/(app)/tax-center/page.tsx`).

```
taxableRevenue      = Σ customer payments in range                       (includes sales tax collected)
deductibleExpenses  = Σ paid expense rows in range + mileage + wages paid in range (wages only when no filter)
netTaxableIncome    = taxableRevenue − deductibleExpenses
estimatedTaxLiability = max(0, netTaxableIncome) × 0.25   (flat default rate)
approvedCosts       = sub + agent commission share of deductibleExpenses  (breakdown only)
```

The year-end CPA package (`cpaPackageService.ts`, Reports page) uses the same cash rules: `netProfitLoss = cash collected − (paid expense rows + wages)` (`cpaPackageService.ts:517`). It has no tax rate and no liability figure.

Not built (documented as on hold in `docs/TAX_TODO.md`): payroll withholding, employer payroll taxes, W-2/1099 forms, sales tax reporting, quarterly estimates, entity type.

How payout and margin changes reach tax: only through **cash**. A raised estimate price, a new change order or an assigned-but-unpaid sub changes job profit at once but changes taxable income only when the customer pays or the sub is paid. Committed costs never reduce taxable income until paid.

---

## 6. Payouts and out-of-pocket expenses, end to end

| Who | How money is promised | How they are paid | Row that carries the cost | When it hits job profit | When it hits company profit / tax |
|---|---|---|---|---|---|
| Subcontractor | assignment on estimate (Subs tab) | Payroll writes an expense typed `subcontractor` | `estimate_expenses` | at assignment (committed) | when paid (expense date) |
| Sales agent | assignment (Sales agents tab) | Payroll writes `agent_commission` expense | `estimate_expenses` | at assignment | when paid |
| Field agent (login, Team tab) | fixed amount on estimate | Payroll writes a `labor` expense per job + `payee_payments` row | `estimate_expenses` | at assignment | when paid |
| Employee (hourly/daily) | time entries, optional job pay | Payroll writes `payee_payments` (no expense row) | `time_entries` / `job_pays` for jobs, `payee_payments` for company | when hours approved; job pay when project completed | when wages paid |
| Vendor / materials | expense or vendor bill | mark bill paid | `estimate_expenses` | at entry | when `is_paid` and dated in range |
| Someone's own money (out of pocket) | expense with `paid_by` ≠ company | Payroll reimbursement, kind `reimbursement` | the original expense | at entry, once | at entry date (`is_paid` defaults true), **not** at reimbursement |

Reimbursement never adds cost (it repays a cost already counted). Reversal of any Payroll payment soft-deletes the expense rows it created and re-opens reimbursements.

---

## 7. The "ledger"

- **There is no general ledger in production.** `transactionService` is wired as `createNoLedgerTransactionService()` in both the browser and server (`components/providers/ServicesProvider.tsx:203`, `lib/services/server.ts:97`). `generalLedgerService.ts` and the chart of accounts exist but have nothing to read.
- The database table `financial_transactions` is filled by triggers on `estimate_expenses`, `invoice_payments`, `subcontractor_payments` and `agent_payments` (`schema-snapshot.sql:4253-4274`). Nothing in the app reads it. It has **no trigger on `payee_payments`**, so employee wages and team payouts are not in it, and it records unpaid bills as if paid.
- "Updating the ledger" when an estimate becomes a job therefore means: the invoice rows (billed), payment rows (collected), expense rows (spent) and payroll rows (wages). Every screen recomputes from those.

If the books are ever synced to QuickBooks or an accountant from `financial_transactions`, it will be missing wages and will treat unpaid bills as spent. Use the CPA package instead.

---

## 8. Edge cases the code already handles (verified)

- Deleting anything financial is a soft delete with a required reason; history stays.
- An invoice with payments cannot be deleted; void it instead. A voided invoice's payments are frozen.
- A signature can't be removed once any payment exists.
- A $0 estimate can be signed but never makes a $0 invoice.
- Net-discount estimates bill a negative "Discount" line (allowed only for that line).
- Change orders are counted once: as an invoice line once billed, otherwise as standalone revenue.
- Reimbursements are never counted as a second cost.
- Daily-rate employees splitting a day across jobs are paid the day rate once.
- Paid pay periods lock their hours.
- Pay-rate changes re-rate only unpaid hours.
- Payments for one job can't settle another job's assignment for the same person (per-job matching in payables).
- Close-out hides rows from lists but never from money figures.
- Signature on a closed-out estimate reopens it.

---

## 9. Sync-risk register

Severity: **High** = money is wrong or lost in normal use; **Medium** = wrong in a specific but realistic path; **Low** = edge case or presentation.

### R1. "Job complete" means three different things, and archiving undoes earned pay — High

- Payroll and labor cost: an estimate's job pay and field-agent (team) amounts are earned only while the project status is exactly `completed` (`financialEngine.ts:511`, `supabase/payeePaymentService.ts:70`, `payeeOwed.ts:249-250`).
- Payables worklist: complete if the **estimate** status is `completed`, `converted` or `converted_to_invoice`, **or** the project is `completed` (`payablesWorklist.ts:127-132`, `financialCalculations.ts:247-253`). So every signed-and-invoiced estimate counts as "done" here even if no work started.
- Expenses page filter: `completed` **or** `archived` (`app/(app)/expense-v2/page.tsx:210-216`).
- Field "Done" taps complete nothing (Section 3.9).

Effect: moving a completed project to `archived` removes its job pay from job cost and drops unpaid field-agent and job-pay amounts from Payroll ("owed" goes to $0), so people can silently go unpaid. Payroll and the payables tile can disagree about who is due.
Fix: one exported `isJobComplete(estimate, project)` used everywhere, treating `archived` (from completed) as complete; decide whether Field "Done" should count.

### R2. "Mark project complete" on one estimate completes the client's whole project — High

The button is gated on **that estimate's** invoices being paid (`EstimateDetail.tsx:533-547`) but calls `projectService.changeStatus(project.id, "completed")` (`:560`). New estimates for a client reuse the client's open project (`estimateCreationWorkflow.ts:59`), so a project often holds several jobs. Completing it makes job pay and field-agent amounts earned on the other, unfinished jobs too, and blocks new estimates from reusing it.
Fix: decide whether completion belongs to the estimate (job) or the project (Question 1-2).

### R3. Field "I paid" expenses are stored against the employee id, Payroll looks for the login id — High

`field_job_add_expense` sets `paid_by_id = employees.id` (`supabase/migrations/20261217090000_field_jobs_stage2.sql:443-460`). Everywhere else `paid_by_id` for an employee is the **profile (login) id**: the office expense dialog (`components/expenses/ExpenseDialog.tsx:107`), Payroll's reimbursement list (`supabase/payeePaymentService.ts:96-104`), the Field agents panel (`components/estimates/TeamMembersPanel.tsx:75`) and the original table design (`20260806000000_estimate_team_members.sql:34`).
Effect: the reimbursement never attaches to the person's Payroll row. It shows as an unnamed "Team member" row, and paying it inserts `payee_payments.profile_id = <employee id>`, which the foreign key to `profiles` rejects (`20261023000000_payee_payments.sql:18`). The cost is counted on the job, but the person cannot be paid back through Payroll.
Fix: store `auth.uid()` (profile id) in `paid_by_id`; backfill rows where `paid_by='employee'` and `paid_by_id` matches an `employees.id`. Also, field agents with no employee record can't choose "I paid" at all.

### R4. Sales tax is counted as income — High

Company revenue, taxable revenue and CPA net profit are customer payments, which include the sales tax collected (`financialEngine.ts:1278`, `:1621`; `cpaPackageService.ts:517`). Nothing subtracts tax collected or tracks it as a liability. Change-order tax is folded into the change-order line price (`supabase/invoiceService.ts:680-685`), so `invoice.tax` understates the tax billed on any invoice with change orders. Standalone invoices can't carry tax at all (`:718-728`).
Fix: carry tax as its own figure through invoices (including change orders), split each payment into tax and non-tax parts, and exclude tax from revenue and taxable income.

### R5. The estimate view and the project view use different revenue — High

Estimate revenue = `estimate.total + approved COs` (`financialEngine.ts:847`). Project revenue = `invoices + unbilled approved COs` (`:555-581`). They diverge when:
- the estimate isn't signed or invoiced yet (estimate shows full profit, project shows $0 revenue);
- a signed estimate's total changed and is still waiting for customer approval (estimate counts the new total immediately; the invoice hasn't moved);
- the invoice has payments, so an estimate edit didn't reach it (R8);
- a standalone invoice was raised for the difference (not linked to the estimate);
- costs sit on the project with no estimate (project only).
The sales-agent commission helper uses the estimate figure (R16).
Fix: label the estimate figure "projected" until signed and invoiced, or base it on the estimate's invoices once one exists, and show the pending-approval amount separately.

### R6. A signed $0 estimate never gets an invoice automatically — Medium

The owner's normal workflow is "customer signs scope with no price, price filled in after the job". Signing $0 creates no invoice (`estimateWorkflow.ts:208-216`). When the price is later added, the customer approves the new total on the portal, and `syncInvoiceWithEstimate` returns `no-invoice` because it never creates one (`estimateInvoiceSync.ts:56`). Nothing is billed until staff use the manual convert path, and the estimate stays `approved`, so the payables worklist doesn't treat it as done.
Fix: when a pending total is approved and no invoice exists, create it the way signing does.

### R7. Manual conversion and voided invoices — Medium

- Manual conversion (`InvoiceBuilder.tsx:97`) doesn't set `converted_to_invoice` and doesn't check whether the estimate already has an invoice; two invoices for one estimate both count as revenue.
- `findActiveInvoicesForEstimate` doesn't skip void/cancelled invoices (`estimateWorkflow.ts:117-127`), so after voiding the only invoice, re-signing won't make a new one, and un-signing soft-deletes the void invoice too.
Fix: one "ensure invoice for estimate" function used by signing, approval and the manual button, ignoring void/cancelled invoices.

### R8. Edits after a payment: estimate edits stop, change orders don't — Medium

Estimate edits are not pushed to an invoice that has any payment; staff are told to "bill the difference on a new invoice" (`estimateInvoiceSync.ts:81-88`, `supabase/invoiceService.ts:819-824`). Change orders are appended to that same paid invoice regardless (`appendChangeOrderLines`, `:750-764`). The "new invoice" staff create is standalone: no estimate link, no tax (`:718`), so the estimate's own billed/paid figures and the estimate page never see it.
Fix: one rule for both; a supplemental invoice created from the estimate (linked, taxed) for the difference.

### R9. "Already billed" change orders are recognised by a text marker — Medium

The engine decides a change order is on an invoice by reading `change-order:<uuid>` in the line's description (`changeOrderInvoiceSync.ts:80-100`). Editing that line on a draft invoice (Invoice builder edit, `updateLineItems`) can drop the marker, and the change order is then counted twice in project revenue (once in the invoice total, once as unbilled).
Fix: lock change-order lines in the invoice editor, or store the link in a column/`invoice_change_orders` table (it exists in the schema).

### R10. Multi-step writes that are not atomic — Medium

| Path | Steps | What a mid-way failure leaves | Code |
|---|---|---|---|
| Create invoice | insert invoice, then insert items | invoice with a total and no lines | `supabase/invoiceService.ts:583-631` |
| Rewrite invoice lines | delete all items, insert new, recalc total | invoice with stale total and no lines | `:786-805` |
| Team payout | create labor expense, then payee_payments row (compensating delete on error) | cost with no payment if the compensating delete also fails | `supabase/payeePaymentService.ts:173-207` |
| Reverse payroll payment | mark reversed, then soft-delete expenses / re-open reimbursements one by one | reversed check whose job cost or reimbursements are still marked paid | `:265-296` |
| Reimbursement | insert payment, then mark each expense reimbursed | payment recorded, some expenses still pending (could be paid twice) | `:210-237` |
| Signing | signature, status, invoice, status | handled on purpose (signature kept, message shown) | `estimateWorkflow.ts` |
Fix: move these into single Postgres functions (one transaction each).

### R11. Tax summary gaps — Medium

- Not used by any screen; Tax Center is a placeholder.
- Flat 25% default; no entity type, self-employment tax, state tax or quarterly logic.
- With a project filter, wages are dropped from deductible expenses (`financialEngine.ts:1640`) while the Dashboard includes job-tagged wages under the same filter (`:1311-1321`).
- Mileage is summed for all time, not the date range, in both Dashboard and tax (`:1291`, `:1644`). Harmless today (mileage is always 0) but wrong the day a mileage table is added.
- Payroll taxes (withholding, employer share) are on hold (`docs/TAX_TODO.md`), so wage cost excludes employer taxes.

### R12. Employee checks covering several jobs lose their job split — Medium

A full Payroll payment stores `estimate_id = null` with the job split in `allocations` (`supabase/payeePaymentService.ts:403-420`). The wage reader ignores allocations except reimbursement parts (`:435-463`), so with a project filter the Dashboard leaves those wages out entirely.
Fix: expand allocations into per-job wage amounts in the wage reader.

### R13. Job labor and company labor are measured differently — Medium (by design, but they won't reconcile)

Job cost uses approved hours and job pay (accrual). Company profit uses wages actually paid (cash). Payroll adjustments (`payment_kind='adjustment'`) and pay for unapproved hours never reach any job's cost. The sum of job profits will not equal company profit even over a full year.
Fix: document on screen; optionally add adjustments to job cost when they name a job.

### R14. Out-of-pocket expenses hit cash profit on the day entered — Medium

`is_paid` defaults to true (`schema-snapshot.sql:1959`), so an employee- or agent-fronted expense counts in the period P&L, the tax summary and the CPA package on its expense date, even if the company reimburses months later. `agentReimbursementsSettled` only looks at `paid_by='agent'` (`financialEngine.ts:1305`), not employees or subcontractors. For cash-basis taxes this may be the wrong period (Question 4).

### R15. Customer-paid and "reimbursement"-type expenses — Low/Medium

- `paid_by='customer'` expenses count as company cost and as deductible (`calculateExpenseTotals` has no filter, `financialCalculations.ts:612`). If the customer paid a supplier directly, the company didn't spend that money.
- `expense_type='reimbursement'` exists (`expenseService.ts` EXPENSE_TYPES). If staff log a payback as its own expense, the original purchase is counted twice.

### R16. Commission base moves as other costs are entered — Medium

The commission suggestion is `% × estimate netProfit` (`ExpenseDialog.tsx:182`). That profit already subtracts any commission rows and unpaid agent assignments, and it uses the estimate price, not cash collected. The suggested amount changes depending on when it is calculated (before or after materials, subs or the first agent's commission are entered).
Fix: decide the base (Question 7) and freeze it on the assignment.

### R17. Project "still owed" vs Payroll "still owed" — Low

The project view floors outstanding per **payee across the whole project** (`sumOutstandingAgainstContracts`, `financialEngine.ts:465-478`), Payroll and the payables list floor per **job** (`getPayablesSummary`, `:1486-1612`). Overpaying a sub on one job hides what they're owed on another on the project page, but not on Payroll.

### R18. Editing a customer payment skips the checks — Low

`PaymentService.update` changes amount/date with no overpayment check and no voided-invoice freeze (`supabase/paymentService.ts:204-221`), unlike `record` and `softDelete`.

### R19. Field expense dates use the database's UTC date — Low

`expense_date = current_date` in `field_job_add_expense` (migration `20261217090000:459`). Evening entries (after 7 or 8 PM Eastern) land on the next day, and on the last day of a month or year, in the next period. The office app uses `businessDateString`.

### R20. Markup percent isn't stored; invoice shows a Markup line — Low

Only the dollar markup is saved. If scope changes outside the form, the dollar markup stays and the effective percent drifts. The invoice carries a visible "Markup" line (`estimateInvoiceLines.ts`), while the estimate's customer outputs spread markup into prices (owner rule). Customers see different line amounts on the estimate and the invoice.

### R21. Estimate view counts project-wide mileage on every estimate — Low

`getEstimateFinancials` adds the whole project's mileage to each estimate (`financialEngine.ts` estimate path, mileage from `listMileageForProject`). Zero today; double-counted across estimates once mileage exists.

### R22. Re-approving edited hours — Low

Editing an approved, unpaid time entry sends it back to `submitted` and its cost leaves the job until re-approved. A "replace" job pay zeroes that employee's hourly cost on the estimate even before the project completes, so the job shows no labor for them until completion.

### R23. Legacy ledger table is incomplete — Low (until something reads it)

See Section 7: no wages, unpaid bills recorded as spent.

### R24. Deposit is a label, not a bill — Low

`depositAmount` only changes the "balance after deposit" display. Signing invoices the full total, due in 30 days. A deposit is recorded as a partial payment on that invoice. There is no separate deposit invoice and no due-on-signing date.

---

## 10. Ambiguous code that needs verification

| # | What | Where | How to verify |
|---|---|---|---|
| V1 | How many live `estimate_expenses` rows have `paid_by='employee'` and `paid_by_id` equal to an `employees.id` (R3) | DB | `select count(*) from estimate_expenses x join employees e on e.id = x.paid_by_id where x.paid_by='employee';` |
| V2 | Whether any project in live data holds more than one signed estimate (R2) | DB | `select project_id, count(*) from estimates where signature is not null and deleted_at is null group by 1 having count(*)>1;` |
| V3 | Whether any project was archived with unpaid job pay or team amounts (R1) | DB | join `projects.status='archived'` with `job_pays` and `estimate_team_members` |
| V4 | Whether any estimate has two non-void invoices (R7) | DB | group `invoices` by `estimate_id` where `lifecycle_status not in ('void','cancelled') and deleted_at is null` |
| V5 | Whether any invoice has a change-order line without the `change-order:` marker (R9) | DB | `invoice_items` with name like 'Change Order %' and description not like 'change-order:%' |
| V6 | Whether `sync_expense_legacy_category` accepts the field categories `fuel`, `dump_fee`, `tools` written by the field RPC (the RPC writes `category` directly; the trigger is supposed to overwrite it) | `schema-snapshot.sql:1062-1080`, migration `20261217090000:452-460` | add one field expense in staging and read the row |
| V7 | Whether legacy `invoices.amount_paid/status/payment_status` (maintained by `trg_update_invoice_payment_totals`) are read by any remaining screen or the portal | `schema-snapshot.sql:1119`, portal RPCs | grep the portal SQL functions |
| V8 | Whether `estimate.total` changes while a total is pending approval feed anything customer-facing (portal shows new total and asks to approve; PDF?) | `app/portal/[id]/page.tsx`, `lib/pdf/estimateProposal.ts` | open a signed estimate, change price, compare portal vs PDF |
| V9 | The 13 concurrent `getCompanyFinancials` calls on the Dashboard all share one fetch via `coalesce`; a write between them can't interleave, but confirm no write path relies on reading its own write through the engine in the same tick | `financialEngine.ts:1162-1177` | review |
| V10 | `getEstimateFinancials` reads sub/agent payments as `sumPaidToPayee(expenses, …)` over the estimate's own expenses only, so a payment recorded at project level (no estimate) never reduces an estimate's remaining commitment | `financialEngine.ts:914-939` | test: assign sub on estimate, pay without estimate, compare estimate vs project |

---

## 11. Questions only the owner can answer

1. **When is a job "complete"?** When the field agent taps Done, when the office marks it complete, or when the invoice is paid? Should archiving a finished job keep everyone's pay as earned? (R1)
2. **One project per client, or one job per signed estimate?** Today all of a client's estimates share one project, and "complete" applies to all of them at once. (R2)
3. **Sales tax:** which state(s) do you collect in, is roofing labor taxable there, and should collected sales tax be kept out of revenue and profit? (R4)
4. **Income tax estimate:** what entity are you (sole prop, LLC, S-corp), cash or accrual, and what rate should the estimate use? Should out-of-pocket expenses count when the person spends the money or when you pay them back? (R11, R14)
5. **Signed with no price:** when the customer approves the price later, should the invoice be created automatically? (R6)
6. **Field agents paying out of pocket:** are field agents employees (W-2) or contractors (1099), and should they be paid back through their login or an employee record? (R3)
7. **Sales agent commission:** a percent of the price, of cash collected, or of profit, and profit after which costs? Should it be fixed when the job is sold? (R16)
8. **Price changes after the customer has paid something:** new invoice linked to the estimate, or edit the existing one? Should change orders follow the same rule? (R8)
9. **Expenses the customer paid directly:** should they count as your cost? (R15)
10. **Which profit do you trust for "final profit" on a job:** the estimate page (price-based) or the project page (invoice-based)? (R5)

---

## Appendix A. File index

| Area | Files |
|---|---|
| Pure formulas | `lib/services/financialCalculations.ts` |
| Composition (all money figures) | `lib/services/financialEngine.ts` |
| Estimate totals and scope | `lib/services/supabase/estimateService.ts`, `lib/services/estimateDraft.ts`, `lib/services/areaSubtotals.ts`, `lib/services/roofingAreaService.ts` |
| Signing, invoice creation | `lib/services/estimateWorkflow.ts`, `lib/services/estimateInvoiceLines.ts`, `lib/services/supabase/invoiceService.ts` |
| Signed edits, total approval | `lib/services/totalApproval.ts`, `lib/services/totalApprovalWorkflow.ts`, `lib/services/estimateInvoiceSync.ts`, `app/api/portal/approve-total/route.ts` |
| Change orders | `lib/services/changeOrderService.ts`, `lib/services/changeOrderWorkflow.ts`, `lib/services/changeOrderInvoiceSync.ts` |
| Payments | `lib/services/paymentService.ts`, `lib/services/supabase/paymentService.ts` |
| Expenses, bills, reimbursements | `lib/services/expenseService.ts`, `lib/services/supabase/expenseService.ts`, `components/expenses/ExpenseDialog.tsx`, `components/expenses/ExpenseFormV2.tsx` |
| Field jobs | `supabase/migrations/20261216120000_field_day.sql`, `supabase/migrations/20261217090000_field_jobs_stage2.sql`, `lib/fieldJob.ts`, `app/(app)/today` |
| Labor and payroll | `lib/services/timeEntryService.ts`, `lib/services/jobPay.ts`, `lib/payRates.ts`, `lib/payPeriods.ts`, `lib/services/payeeOwed.ts`, `lib/services/supabase/payeePaymentService.ts`, `lib/services/subcontractorPayroll.ts`, `lib/services/payablesWorklist.ts` |
| Status rules | `lib/services/validationService.ts`, `lib/services/closeOut.ts` |
| Tax and year end | `lib/services/financialEngine.ts` (`getTaxSummary`), `lib/services/taxService.ts` (interface only), `lib/services/cpaPackageService.ts`, `docs/TAX_TODO.md`, `docs/CPA_YEAR_END_PACKAGE.md` |
| Ledger (legacy) | `lib/services/transactionService.ts`, `lib/services/noLedgerTransactionService.ts`, `lib/services/generalLedgerService.ts`, `supabase/schema-snapshot.sql` (`mirror_*` triggers) |
