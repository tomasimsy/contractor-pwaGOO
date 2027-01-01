/** The scenarios behind each page's "How [page] works" link
 * (components/ui/HowItWorks.tsx).
 *
 * Every scenario walks the same example so a reader can follow one job
 * from page to page: client John Smith, the Smith roof job, crew member
 * Khuyn at $25 an hour, subcontractor Rivera Gutters, agent Maria at 10%,
 * supplier ABC Supply.
 *
 * Keep each step to one action and what it causes. When a page changes,
 * change its scenario here too. */

export type HowStep = { title: string; detail: string };
export type HowSection = { label: string; steps: HowStep[]; note?: string };
export type HowGuide = {
  /** Fills "How {title} works". */
  title: string;
  /** One line that sets up the example. */
  example?: string;
  /** One section shows plain steps; several show one tab per feature. */
  sections: HowSection[];
  /** A closing note shown under every section. */
  note?: string;
};

const SMITH = "Example: John Smith wants his roof replaced. We call it the Smith roof job.";

export const HOW_IT_WORKS = {
  dashboard: {
    title: "Dashboard",
    example: SMITH,
    sections: [
      {
        label: "Reading the numbers",
        steps: [
          { title: "Pick a date range", detail: "The range at the top (this year by default) applies to Revenue, Payments Received, Expenses and Net Profit." },
          { title: "Revenue and Payments Received", detail: "Money actually collected in the range. Recording John's $4,000 deposit on his invoice adds $4,000 to both." },
          { title: "Outstanding Invoices", detail: "What customers still owe on sent invoices. It goes down as payments come in. Void invoices don't count." },
          { title: "Expenses and Net Profit", detail: "Job costs in the range (materials, labor, subs, commissions). Net Profit is Revenue minus Expenses." },
        ],
      },
      {
        label: "Following up",
        steps: [
          { title: "Check what needs attention", detail: "The lists below the numbers show recent invoices and estimates. Tap one to open it." },
          { title: "See where money goes", detail: "Expense Breakdown splits costs by category, so a jump in materials is easy to spot." },
          { title: "Start a new estimate", detail: "Tap New Estimate to price the next job, like the Smith roof." },
        ],
      },
    ],
    note: "The dashboard only reads. Every number comes from the invoices, payments and expenses entered on other pages.",
  },

  clients: {
    title: "Clients",
    example: SMITH,
    sections: [
      {
        label: "Clients",
        steps: [
          { title: "Add John as a client", detail: "Every project needs a client, so start here (or add him from the estimate form with New Client)." },
          { title: "Find him later", detail: "Search by name, email or phone." },
          { title: "Open his page", detail: "Tap his name to see his contact details, properties and every project." },
          { title: "Delete only mistakes", detail: "Deleting asks for a reason. Use it for duplicates, not for old customers." },
        ],
      },
    ],
  },

  records: {
    title: "All records",
    example: SMITH,
    sections: [
      {
        label: "All records",
        steps: [
          { title: "Pick what to look at", detail: "Jobs, estimates, invoices, payments, expenses, bills, hours, clients and more open in the same table." },
          { title: "Find it", detail: "Search John Smith, pick a status or choose dates. The total at the bottom counts only what matches." },
          { title: "Sort", detail: "Tap a column heading to sort by it, and again to reverse it. Tap Profit on Jobs to put the worst or best job first." },
          { title: "Choose columns", detail: "Tap Columns to show or hide them. This device remembers your choice for each table." },
          { title: "Open the record", detail: "Tap the name on the left to open the Smith job, invoice or client." },
        ],
      },
    ],
    note: "Job money matches the project page: income is what you invoiced without sales tax, and costs include what you still owe.",
  },

  clientDetail: {
    title: "the client page",
    example: SMITH,
    sections: [
      {
        label: "Client page",
        steps: [
          { title: "Check John's contact info", detail: "Phone and email here are what estimates and emails use." },
          { title: "Add his property", detail: "Tap Add property and enter the house address. Estimates for that house pick it from a list." },
          { title: "See his projects", detail: "Every project for John is listed with its estimates. Tap one to open it." },
        ],
        note: "A client holds no money of their own. Estimates, invoices and payments always belong to a project.",
      },
    ],
  },

  projects: {
    title: "Projects",
    example: SMITH,
    sections: [
      {
        label: "Projects",
        steps: [
          { title: "Create the Smith project", detail: "Tap New Project, pick John as the client and name it. The project holds the estimates, invoices and expenses for the job." },
          { title: "Find it", detail: "Search by project or client name and filter by status." },
          { title: "Scan the money", detail: "Each row shows its estimates, invoices and profit, so you can spot a job that's losing money." },
          { title: "Open it", detail: "Tap the project to see its full money summary and jobs." },
          { title: "Restore a deleted project", detail: "Deleted projects go to Deleted Projects. Nothing is removed for good, and you can restore them." },
        ],
      },
    ],
  },

  projectDetail: {
    title: "the project page",
    example: SMITH,
    sections: [
      {
        label: "Money summary",
        steps: [
          { title: "Contract", detail: "The signed estimate total plus approved change orders." },
          { title: "Collected and balance due", detail: "What John has paid and what's still owed across the project's invoices." },
          { title: "Costs and profit", detail: "Expenses, labor, subs and commissions on the job. Estimated profit is contract minus costs." },
        ],
      },
      {
        label: "Jobs",
        steps: [
          { title: "Add the estimate", detail: "Under Jobs on this project, create the Smith roof estimate. Each job shows its estimate, invoice and expenses." },
          { title: "Open a job", detail: "Tap the estimate to sign, invoice, assign crew and track costs." },
        ],
      },
      {
        label: "Subs and agents",
        steps: [
          { title: "See who is on the job", detail: "Subcontractors and agents assigned on the estimate show here with what each is owed." },
          { title: "Pay them on Payroll", detail: "Amounts owed here are the same ones Payroll shows." },
        ],
      },
      {
        label: "Activity",
        steps: [
          { title: "Check the history", detail: "Activity lists what happened and when: estimate signed, invoice sent, payment recorded." },
        ],
      },
    ],
  },

  estimatesRoof: {
    title: "Estimate Roof",
    example: SMITH,
    sections: [
      {
        label: "Finding estimates",
        steps: [
          { title: "Search and filter", detail: "Filter by estimate type and status, then sort, to find the Smith estimate fast." },
          { title: "Read the status", detail: "The status tabs show how many estimates are in each stage. The header counts the ones waiting on a signature." },
          { title: "Open it", detail: "Tap a row to see the estimate, sign it, invoice it and track its cost." },
        ],
      },
      {
        label: "New estimate",
        steps: [
          { title: "Start one", detail: "Tap New estimate to open the estimate form, or start from a saved roof template." },
          { title: "Follow it through", detail: "Once created, it appears here as a draft until John signs it." },
        ],
      },
    ],
  },

  estimateForm: {
    title: "the estimate form",
    example: SMITH,
    sections: [
      {
        label: "Client and job",
        steps: [
          { title: "Pick the client", detail: "Choose John (or tap New Client). His project loads automatically, or pick one." },
          { title: "Pick the property", detail: "Choose the house address, or add a New Property." },
          { title: "Name it", detail: "Give it a short title, like Full roof replacement, and a short description for the PDF." },
        ],
      },
      {
        label: "Roof areas",
        steps: [
          { title: "Add an area", detail: "Describe the area (Front slope), the defect and the fix. Save Area, then Add Another Area for the back slope." },
          { title: "Use a template", detail: "Load a saved template to fill an area you price often." },
          { title: "Add photos", detail: "Attach before and after photos to an area, or to the whole estimate." },
        ],
      },
      {
        label: "Line items",
        steps: [
          { title: "Add what you're charging", detail: "Shingles, underlayment, labor, dumpster: quantity, unit and price for each." },
          { title: "Check the subtotal", detail: "The subtotal adds up the items as you type." },
        ],
      },
      {
        label: "Price",
        steps: [
          { title: "Set profit %, discount and tax", detail: "The total updates on screen. A discount can't be more than the subtotal." },
          { title: "Ask for a deposit", detail: "Enter the deposit John pays at signing. The balance after deposit shows below." },
          { title: "Review and create", detail: "Check the summary, then Create Estimate. A draft is restored if you leave mid-way." },
        ],
      },
    ],
  },

  estimateDetail: {
    title: "the estimate page",
    example: SMITH,
    sections: [
      {
        label: "Send and sign",
        steps: [
          { title: "Send it to John", detail: "The green button always shows the next step. Start with Email customer, or text him from More. He sees the estimate in his portal." },
          { title: "John signs", detail: "He signs in the portal, or you sign with him here under Customer." },
          { title: "Invoice is created", detail: "Signing creates the invoice automatically, with the deposit as asked. If John just says yes, tap Create invoice yourself: that approves the estimate." },
        ],
        note: "Need a fix after signing? Just edit it. The signature stays. If the total changes, John approves the new total with one tap on his link, then the invoice updates.",
      },
      {
        label: "Billing",
        steps: [
          { title: "Send the invoice", detail: "Send invoice emails John the link, marks it Sent and locks it." },
          { title: "Record a payment", detail: "Tap Record payment when John pays. Partial payments are fine." },
          { title: "Change orders", detail: "Extra work approved after the invoice was sent needs its own invoice." },
        ],
      },
      {
        label: "Crew and costs",
        steps: [
          { title: "Assign the crew", detail: "Open Crew. Add Khuyn under Employees and Rivera Gutters or Maria under the subs and agents tabs." },
          { title: "Log expenses", detail: "Tap Add, Expense to add the ABC Supply materials." },
          { title: "Watch the profit", detail: "Job cost, under Money, adds materials, approved labor, subs and commission, and shows the profit left." },
        ],
      },
      {
        label: "Finish",
        steps: [
          { title: "Mark complete", detail: "When the roof is done, Mark Complete moves the project to Completed. Fixed job pay then counts." },
          { title: "Undo if needed", detail: "Undo Complete moves the job back to In Progress." },
          { title: "PDF", detail: "Download the estimate as a PDF any time." },
        ],
      },
    ],
  },

  roofTemplates: {
    title: "Roof Templates",
    example: SMITH,
    sections: [
      {
        label: "Templates",
        steps: [
          { title: "Save an area as a template", detail: "In the estimate form, fill a roof area and tap Save as Template." },
          { title: "Find it here", detail: "Each template shows its defect and corrective action." },
          { title: "Reuse it", detail: "Start a new estimate from it, or load it into an area you're editing." },
          { title: "Delete old ones", detail: "Deleting a template can't be undone. Built-in templates stay." },
        ],
      },
    ],
  },

  changeOrders: {
    title: "Change Orders",
    example: "Example: mid-job, the crew finds rotten decking on the Smith roof. John agrees to pay $1,200 to replace it.",
    sections: [
      {
        label: "Change orders",
        steps: [
          { title: "Create it", detail: "Tap New, pick the Smith project and estimate, and title it Replace rotten decking." },
          { title: "Price it", detail: "Add line items (additions or deductions) or enter a flat amount, plus tax if any." },
          { title: "Approve or reject", detail: "Open it and approve when John agrees. Pending and rejected ones don't change any totals." },
          { title: "Revised total", detail: "Approved, the $1,200 is added to the contract and the job's profit." },
          { title: "Bill it", detail: "If the invoice was already sent, bill the change order on a new invoice." },
        ],
      },
    ],
  },

  subcontractors: {
    title: "Subcontractors",
    example: "Example: Rivera Gutters installs the gutters on the Smith roof job.",
    sections: [
      {
        label: "Roster",
        steps: [
          { title: "Add the sub", detail: "Tap Add subcontractor and enter Rivera Gutters with a contact person." },
          { title: "Check their papers", detail: "The papers column shows what's missing or expired: W-9, insurance, license, agreement." },
          { title: "See what they're owed", detail: "Owed is the same figure Payroll shows." },
        ],
      },
      {
        label: "Sub page",
        steps: [
          { title: "Upload papers", detail: "Open Rivera Gutters and upload the W-9 and insurance with its expiry date." },
          { title: "Fill in the profile", detail: "Legal name, entity type, who checks are made out to and how they're paid." },
          { title: "See jobs and payments", detail: "Jobs lists what they're assigned to and owed. Recent payments shows what was paid." },
        ],
      },
      {
        label: "Assign and pay",
        steps: [
          { title: "Assign to the job", detail: "On the Smith estimate, add Rivera Gutters in the subcontractor tab with their price." },
          { title: "Pay them", detail: "Pay on Payroll. The owed amount drops here right away." },
        ],
      },
    ],
  },

  agents: {
    title: "Agents",
    example: "Example: Maria, a sales agent, brought in the Smith job and earns 10% commission.",
    sections: [
      {
        label: "Agents",
        steps: [
          { title: "Add Maria", detail: "Enter her name and commission %. The commission is optional and between 0 and 100." },
          { title: "Assign her to the job", detail: "On the Smith estimate, add Maria in the agents tab." },
          { title: "Track what she's owed", detail: "Total committed, total paid and outstanding cover every project she's on." },
          { title: "Pay her", detail: "Commission is paid on Payroll and counts as a job cost. Expenses she fronted are paid back the same way." },
        ],
      },
    ],
  },

  invoices: {
    title: "Invoices",
    example: SMITH,
    sections: [
      {
        label: "Invoice list",
        steps: [
          { title: "Filter by what needs doing", detail: "All open is everything unfinished: To send, then Unpaid. Cancelled and void ones sit behind More." },
          { title: "Spot late ones", detail: "Overdue invoices come first and show how many days late they are." },
          { title: "Paid ones stay under Paid", detail: "Once the full amount is recorded, an invoice moves from Unpaid to Paid and stays there." },
          { title: "Open one", detail: "Tap an invoice to send it, record a payment or download the PDF." },
        ],
      },
      {
        label: "New invoice",
        steps: [
          { title: "Usually it's automatic", detail: "Signing the Smith estimate creates its invoice." },
          { title: "Make one by hand", detail: "Tap New, pick the project, then generate from an approved estimate or build the line items yourself." },
          { title: "Set the dates", detail: "Issue date and due date. The due date drives Overdue and the reminder emails." },
        ],
      },
    ],
  },

  invoiceDetail: {
    title: "the invoice page",
    example: SMITH,
    sections: [
      {
        label: "Send it",
        steps: [
          { title: "Check the draft", detail: "Draft invoices can still be edited. Fix line items before sending." },
          { title: "Mark Sent", detail: "Mark Sent issues the invoice and locks its line items and total." },
          { title: "Share it with John", detail: "Copy the customer link or download the PDF." },
        ],
      },
      {
        label: "Payments",
        steps: [
          { title: "Record a payment", detail: "Tap Record Payment and enter the amount, date, method and check number." },
          { title: "Partial is fine", detail: "Paying $5,000 of $12,000 shows Paid $5,000 and Balance due $7,000." },
          { title: "Fix a mistake", detail: "Edit a payment, or delete it with a reason. Overpayments ask you to confirm first." },
        ],
      },
      {
        label: "Void or delete",
        steps: [
          { title: "Void", detail: "Use Void for a wrong sent invoice. It's kept for history but stops counting in any total. Voiding can't be undone." },
          { title: "Delete", detail: "Delete is only for mistakes with no payments. Paid invoices can't be deleted." },
        ],
      },
      {
        label: "Change orders",
        steps: [
          { title: "See what's left to bill", detail: "Approved change orders and contract left to invoice show what still needs billing." },
        ],
      },
    ],
  },

  payments: {
    title: "Payments received",
    example: "Example: John pays a $4,000 deposit by check, then the rest when the roof is done.",
    sections: [
      {
        label: "Payments",
        steps: [
          { title: "Record it on the invoice", detail: "Payments are recorded on an invoice. Each one shows up here automatically." },
          { title: "Pick a period", detail: "This month, last month, this year or all time." },
          { title: "Filter by method", detail: "Show only checks, for example, to match a bank deposit." },
          { title: "Open the invoice", detail: "Each row links to its invoice and client." },
        ],
        note: "This is money in. Money out is on Vendor bills and Payroll.",
      },
    ],
  },

  bills: {
    title: "Vendor bills",
    example: "Example: ABC Supply bills $3,800 for the Smith shingles, due in 30 days. The dumpster rental bills $450 every month.",
    sections: [
      {
        label: "Add a bill",
        steps: [
          { title: "Tap Add bill", detail: "Pick or type the vendor (ABC Supply), amount, bill date and due date." },
          { title: "Link the job", detail: "Pick the Smith project so the cost counts toward its profit." },
          { title: "See what's due", detail: "Unpaid bills are grouped as overdue, due this week and later." },
        ],
      },
      {
        label: "Repeating bills",
        steps: [
          { title: "Set up the repeat", detail: "On the bill, choose how often it repeats and when it ends: never, on a date, or after a number of bills." },
          { title: "Bills appear on their own", detail: "Each one is created when it comes due." },
          { title: "Change future amounts", detail: "If the rent goes up, change the amount for the bills still to come." },
        ],
      },
      {
        label: "Pay",
        steps: [
          { title: "Mark it paid", detail: "Enter the paid date, method and check number. Several bills from one vendor can be paid together." },
          { title: "Undo", detail: "Clear the payment if it was marked by mistake." },
        ],
        note: "People (crew, subs, agents) are paid on Payroll, not here.",
      },
    ],
  },

  expenses: {
    title: "Job Expenses",
    example: "Example: Khuyn buys $85 of nails at the hardware store for the Smith roof job.",
    sections: [
      {
        label: "Company paid",
        steps: [
          { title: "Pick the job", detail: "Choose the Smith roof from the list. Only invoiced jobs show. Use the completed filter for finished ones." },
          { title: "Tap Company Paid", detail: "For a company card or account." },
          { title: "Fill it in", detail: "Category, vendor, amount and a photo of the receipt." },
          { title: "It counts right away", detail: "The cost is added to the job and lowers its profit." },
        ],
      },
      {
        label: "Pay by me",
        steps: [
          { title: "Tap Pay by Me", detail: "When you paid with your own money, like Khuyn's nails." },
          { title: "Same details", detail: "Category, vendor, amount and receipt photo." },
          { title: "You're owed it back", detail: "It adds to what the company owes you, shown at the top, and is paid back on Payroll." },
        ],
      },
    ],
  },

  accounting: {
    title: "Accounting",
    example: SMITH,
    sections: [
      {
        label: "Money in and out",
        steps: [
          { title: "Pick a date range", detail: "Income, expenses and net profit are the same numbers as the dashboard." },
          { title: "Check transactions", detail: "Customer payments are money in. Expenses, bills and payroll are money out. Sort newest or oldest first." },
        ],
      },
      {
        label: "Receivables",
        steps: [
          { title: "Who owes you", detail: "Each open invoice with its balance. John shows here until he pays in full." },
        ],
      },
      {
        label: "Payables",
        steps: [
          { title: "Who you owe", detail: "Subs, agents and team members you owe, as on Payroll." },
          { title: "Bank reconciliation", detail: "Open it from here, type your bank balance, and see if it matches." },
        ],
      },
    ],
  },

  reconciliation: {
    title: "Bank Reconciliation",
    sections: [
      {
        label: "Bank balance",
        steps: [
          { title: "First time", detail: "Type your starting balance and its date. For a new year, that is the ending balance on your Dec 31 statement." },
          { title: "Next time", detail: "Type the new balance. The app adds money in, takes off money out, and says Match or Off by how much." },
          { title: "If it's off", detail: "Find what is missing, or start fresh from your number. Checks not cashed yet, cash and bank fees can cause it." },
        ],
        note: "Unpaid bills and expenses someone else paid for are not counted.",
      },
      {
        label: "Bank file",
        steps: [
          { title: "Export a CSV from your bank", detail: "Download your account activity as a CSV from your bank's website. The app never connects to your bank." },
          { title: "Upload it here", detail: "The file is read in your browser and never saved anywhere." },
          { title: "Confirm the columns", detail: "Check which columns are Date, Description and Amount (or Debit and Credit), and fix any wrong guess." },
          { title: "Matched", detail: "A bank line and a recorded payment or expense agree on amount and date." },
          { title: "Needs review", detail: "Same amount, dates further apart. Probably the same thing, but check it." },
          { title: "Unmatched", detail: "A bank line with nothing recorded, or something recorded that isn't on the statement yet." },
        ],
        note: "Nothing is saved. Each run is a fresh check and never changes your payments or expenses.",
      },
    ],
  },

  payroll: {
    title: "Payroll",
    example: "Example: Khuyn has 40 approved hours at $25 this period, and Rivera Gutters is owed $2,400 for the Smith gutters.",
    sections: [
      {
        label: "Who's owed",
        steps: [
          { title: "Pick the period", detail: "Use previous and next to move between pay periods." },
          { title: "Read the table", detail: "Employees, team members, subs and agents, each with what they're owed. Khuyn shows $1,000." },
          { title: "See why", detail: "Open a row to see the jobs behind the amount." },
        ],
        note: "Only approved hours count. Pending timesheet entries aren't owed yet.",
      },
      {
        label: "Paying",
        steps: [
          { title: "Tick who to pay", detail: "Tick Khuyn and Rivera Gutters, or select everyone owed." },
          { title: "Review", detail: "Set the date and method once. Each person gets the next check number." },
          { title: "Pay", detail: "One payment is recorded per person and their owed amount drops to zero." },
        ],
      },
      {
        label: "Fixing mistakes",
        steps: [
          { title: "Correction", detail: "Add a correction amount with a reason to adjust what someone's owed." },
          { title: "Reverse a payment", detail: "Reverse it with a reason. The amount becomes owed again." },
          { title: "Past payments", detail: "See every payment and pay statement on Payroll history." },
        ],
      },
    ],
  },

  payrollHistory: {
    title: "Payroll history",
    example: "Example: Khuyn asks for proof of what he was paid in March.",
    sections: [
      {
        label: "History",
        steps: [
          { title: "Pick a view", detail: "All payments, by person, or by pay period." },
          { title: "Narrow it down", detail: "Filter by person, year, month or method, or search the check number." },
          { title: "Open a payment", detail: "Show details lists the earnings, expense paybacks and net paid." },
          { title: "Back to payroll", detail: "Go back to pay what's owed now." },
        ],
      },
    ],
  },

  reports: {
    title: "Reports",
    sections: [
      {
        label: "Reports",
        steps: [
          { title: "Pick the tax year", detail: "Each report covers one tax year and counts money when it actually moved." },
          { title: "Income summary", detail: "Cash collected by month, plus invoiced and outstanding for reference." },
          { title: "Expenses and payees", detail: "Paid expenses by category, what was paid to each sub, agent and team member, and every transaction in detail." },
          { title: "Payee statements", detail: "Each payee has a statement page. Generate All Statements makes one for everyone." },
          { title: "Hand it to your accountant", detail: "Download each report as a CSV for the year-end CPA package." },
        ],
        note: "Reports only read. Fix a wrong number on its invoice, payment or expense.",
      },
    ],
  },

  calendar: {
    title: "Calendar",
    example: SMITH,
    sections: [
      {
        label: "Jobs",
        steps: [
          { title: "See what's scheduled", detail: "Jobs and crew appear on the days they're scheduled." },
          { title: "Reschedule", detail: "Rain on Tuesday? Drag the Smith job to Thursday." },
          { title: "Filter", detail: "Show one crew member or one status." },
        ],
      },
      {
        label: "Events",
        steps: [
          { title: "Add an event", detail: "Add a measure appointment with John: title, date, time and who's going." },
          { title: "Link it", detail: "Link the job or client so the event shows the context." },
          { title: "Change or delete", detail: "Drag it to move it. Deleting asks for a reason." },
        ],
      },
    ],
  },

  team: {
    title: "Team",
    example: "Example: you hire an office manager who needs to log in.",
    sections: [
      {
        label: "Members",
        steps: [
          { title: "Invite them", detail: "Enter their email, a password and a role. The role decides what they can see and do." },
          { title: "Check the list", detail: "Every member with their role. Disabled accounts can't log in." },
        ],
      },
      {
        label: "Owed to team",
        steps: [
          { title: "See who fronted money", detail: "When someone uses their own money (Pay by Me on Job Expenses), it shows here." },
          { title: "Pay them back", detail: "Pay it on Payroll and it drops off this list." },
        ],
      },
    ],
  },

  employees: {
    title: "Employees",
    example: "Example: you hire Khuyn at $25 an hour.",
    sections: [
      {
        label: "Employees",
        steps: [
          { title: "Add Khuyn", detail: "Name, job title, phone and hire date. The employee number is assigned for you." },
          { title: "Set his pay", detail: "Hourly ($25) or a day rate, and weekly or every two weeks." },
          { title: "Give him a login", detail: "Add an email and starting password, shown once, so he can clock in on his phone." },
          { title: "Change a rate later", detail: "Change rate with a start date. Earlier hours keep the old rate." },
          { title: "Assign him to jobs", detail: "On the Smith estimate, add him in the Employees panel. Then he sees the job on Timesheets." },
        ],
        note: "Only the last four digits of a Social Security number are kept.",
      },
    ],
  },

  crew: {
    title: "Crew",
    example: "Example: Khuyn and two others work the Smith roof this week.",
    sections: [
      {
        label: "Right now",
        steps: [
          { title: "Who's on the clock", detail: "Who's clocked in and on which job. Everyone else shows off the clock." },
        ],
      },
      {
        label: "This week",
        steps: [
          { title: "Switch the view", detail: "Group hours by job or by person. Move between weeks." },
          { title: "Approved vs pending", detail: "Approved labor counts as cost. Pending hours still need approval on Timesheets." },
          { title: "See the cost", detail: "Approved hours times each person's rate is the labor cost on the Smith job." },
        ],
      },
    ],
  },

  myPay: {
    title: "My pay",
    example: "Example: Khuyn works 40 approved hours at $25 this period.",
    sections: [
      {
        label: "My pay",
        steps: [
          { title: "This period", detail: "What you've earned this period: 40 approved hours × $25 = $1,000." },
          { title: "Owed now", detail: "What the company still owes you, including expenses you paid for." },
          { title: "Payment history", detail: "Every payment with its date and method. Tap one to see what it covered." },
        ],
        note: "Only approved hours count. If something looks wrong, ask the office.",
      },
    ],
  },

  myPayDetail: {
    title: "the pay statement",
    sections: [
      {
        label: "Pay statement",
        steps: [
          { title: "What was paid", detail: "The pay date, method and check number." },
          { title: "What it covered", detail: "The pay period, the hours or job pay, and any expense paybacks." },
          { title: "Keep a copy", detail: "Tap Print / Save as PDF." },
        ],
      },
    ],
  },

  settings: {
    title: "Settings",
    sections: [
      {
        label: "Company",
        steps: [
          { title: "Company info", detail: "Name, logo, phone, address, license and terms appear on every estimate, invoice, PDF and customer page." },
          { title: "Business profiles", detail: "Present as a different brand on an estimate or invoice. The books stay the same." },
          { title: "Company documents", detail: "Store your LLC paperwork, licenses and insurance." },
        ],
      },
      {
        label: "Emails",
        steps: [
          { title: "Email automations", detail: "Turn on the customer emails that send themselves: estimate follow-ups, invoice reminders, payment receipts, thank-yous." },
        ],
      },
      {
        label: "Notifications",
        steps: [
          { title: "Push notifications", detail: "Customer approvals, field reports, new jobs and the weekly summary, on this device." },
        ],
      },
    ],
  },

  companySettings: {
    title: "Company Settings",
    sections: [
      {
        label: "Company info",
        steps: [
          { title: "Fill it in once", detail: "Name, logo, phone, email, address, tax ID and license." },
          { title: "Set your terms", detail: "Terms and warranty text print on estimates and invoices." },
          { title: "Save", detail: "Every estimate, invoice, PDF and customer page uses it from now on." },
        ],
      },
    ],
  },

  businessProfiles: {
    title: "Business Profiles",
    example: "Example: you sell some jobs under a second brand name.",
    sections: [
      {
        label: "Profiles",
        steps: [
          { title: "Add a profile", detail: "Name, logo, phone, email, website, address and footer for the brand." },
          { title: "Use it", detail: "Pick the profile on an estimate or invoice. John sees that brand." },
          { title: "The books stay one", detail: "Money, tax ID, license and terms stay on the company." },
        ],
      },
    ],
  },

  companyDocuments: {
    title: "Company Documents",
    sections: [
      {
        label: "Documents",
        steps: [
          { title: "Upload a file", detail: "Pick a category (LLC, license, insurance, tax) and upload it. Filter by category or search to find it later." },
          { title: "Preview and download", detail: "Open a file to preview it, or download it." },
          { title: "Delete and restore", detail: "Deleting asks for a reason, and you can restore it later." },
        ],
      },
    ],
  },

  emailAutomations: {
    title: "Email Automations",
    example: SMITH,
    sections: [
      {
        label: "Automations",
        steps: [
          { title: "Pick the profile", detail: "Edit the company default, or one business profile." },
          { title: "Turn emails on or off", detail: "For example, when you record John's payment, the Payment Receipt email goes out right away." },
          { title: "Follow-ups and reminders", detail: "Estimate follow-ups, invoice due and overdue reminders, and check-ins after the job are timed for you." },
          { title: "Edit the wording", detail: "Change the subject and body, or leave blank for the default. {clientName} and {companyName} fill in." },
        ],
      },
    ],
  },

  notifications: {
    title: "Notifications",
    sections: [
      {
        label: "Notifications",
        steps: [
          { title: "Turn it on", detail: "Allow notifications on this phone or computer." },
          { title: "Get alerted", detail: "When John signs his estimate or a field report comes in, you get a push right away." },
          { title: "Each device on its own", detail: "Turn it on on every device you want alerts on." },
        ],
      },
    ],
  },

  timesheets: {
    title: "Timesheet",
    example: "Example: Khuyn, paid $25 an hour, works the Smith roof job.",
    sections: [
      {
        label: "Timesheet",
        steps: [
          { title: "Office assigns Khuyn to the job", detail: "Open the job's estimate and add Khuyn in the Employees panel. Being assigned doesn't create any pay or cost by itself." },
          { title: "Khuyn sees the job", detail: "The timesheet lists the jobs Khuyn is assigned to, with the address and a Directions link." },
          { title: "Khuyn picks the job and clocks in", detail: "Tap the job in My jobs so it's selected, then tap Clock in. The rate ($25/h) is copied onto the entry at that moment." },
          { title: "Khuyn takes a break", detail: "Tap Break, then Back from break. The clock pauses, and the break isn't logged as hours." },
          { title: "Khuyn switches jobs (optional)", detail: "While clocked in, tap another job in My jobs and confirm Switch job. The first job's time closes and the next one starts." },
          { title: "Khuyn clocks out", detail: "Tap Clock out and add a note if needed. Hours come from the two times, so 8:00 to 4:30 is 8.5 hours." },
          { title: "Khuyn adds a missed day", detail: "Add hours with the date, the hours (up to 24) and the job. The entry has hours only, with no clock times." },
          { title: "Office approves", detail: "Open the week view, select Khuyn's entries and tap Approve. Only approved hours count toward cost and pay." },
          { title: "Office fixes a mistake", detail: "Editing an approved entry sends it back to submitted, so it needs approval again. Approved entries can't be deleted." },
          { title: "Pay is calculated", detail: "Approved hours × $25 is the labor cost for the job. The pay page shows approved, pending and paid amounts. Days in a paid period are locked." },
          { title: "The job is finished", detail: "When the project is marked completed, the job moves to Completed. Fixed job pay, if set, replaces the hourly pay on that job and counts once the project is complete." },
        ],
        note: "Always pick the job before clocking in. Hours logged as company time are not on any job, so they don't count toward that job and stay hourly, even when the job has fixed pay.",
      },
    ],
  },
} satisfies Record<string, HowGuide>;
