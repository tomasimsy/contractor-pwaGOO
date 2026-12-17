import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard,
  Users,
  UserPlus,
  Contact,
  FolderKanban,
  FileText,
  GitPullRequest,
  Receipt,
  Wallet,
  ReceiptText,
  Calculator,
  Banknote,
  BarChart3,
  LineChart,
  Landmark,
  FolderOpen,
  CalendarDays,
  UsersRound,
  Clock,
  History,
  Settings,
  Home,
  HardHat,
  Briefcase,
  LayoutTemplate,
  Smartphone,
  Sun,
} from "lucide-react";
import type { Resource, PermissionAction } from "@/lib/services";
import { hasPermission, type Role } from "@/lib/services/permissions";

export interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  /** If set, the item is hidden unless the current role can perform
   * `action` on `resource` (lib/services/permissions.ts's PERMISSION_MATRIX
   * — the same check ValidationService uses, via usePermission()).
   * Omitted entirely for items with no corresponding Resource in the
   * existing permission model (CRM/Leads/Clients/Documents/Calendar) —
   * rather than invent new Resource values for a shell-only pass, those
   * stay visible to every authenticated role. Accounting/Payroll/
   * Reports/Analytics all gate on "financial_reports" since that's the
   * closest existing resource to "sensitive company-wide financial
   * data" — an imperfect mapping worth revisiting once those modules
   * get their own real resource types, not a permanent decision. */
  permission?: { resource: Resource; action: PermissionAction };
  /** If set, the item is shown only to these roles, whatever their permissions. */
  roles?: Role[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { id: "dashboard", label: "Dashboard", href: "/dashboard", icon: LayoutDashboard, permission: { resource: "dashboard", action: "view" } },
      // The field person's own jobs for the day (my_field_jobs returns only theirs).
      { id: "today", label: "Today", href: "/today", icon: Sun, roles: ["field_lead", "employee"] },
    ],
  },
  {
    label: "Sales",
    items: [
      { id: "crm", label: "CRM", href: "/crm", icon: Contact, permission: { resource: "workspace", action: "view" } },
      { id: "leads", label: "Leads", href: "/leads", icon: UserPlus, permission: { resource: "workspace", action: "view" } },
      { id: "clients", label: "Clients", href: "/clients", icon: Users, permission: { resource: "workspace", action: "view" } },
    ],
  },
  {
    label: "Projects",
    items: [
      { id: "projects", label: "Projects", href: "/projects", icon: FolderKanban, permission: { resource: "project", action: "view" } },
      { id: "estimate-roof", label: "Estimate Roof", href: "/estimates-roof", icon: Home, permission: { resource: "estimate", action: "view" } },
      { id: "roof-templates", label: "Roof Templates", href: "/roof-templates", icon: LayoutTemplate, permission: { resource: "estimate", action: "view" } },
      { id: "change-orders", label: "Change Orders", href: "/change-orders", icon: GitPullRequest, permission: { resource: "estimate", action: "view" } },
      { id: "subcontractors", label: "Subcontractors", href: "/subcontractors", icon: HardHat, permission: { resource: "subcontractor_assignment", action: "view" } },
      { id: "agents", label: "Agents", href: "/agents", icon: Briefcase, permission: { resource: "agent_assignment", action: "view" } },
    ],
  },
  {
    label: "Billing",
    items: [
      { id: "invoices", label: "Invoices", href: "/invoices", icon: Receipt, permission: { resource: "invoice", action: "view" } },
      { id: "payments", label: "Payments received", href: "/payments", icon: Wallet, permission: { resource: "payment", action: "view" } },
      { id: "bills", label: "Vendor bills", href: "/bills", icon: ReceiptText, permission: { resource: "expense", action: "view" } },
      { id: "expenses-v2", label: "Job Expenses", href: "/expense-v2", icon: ReceiptText, permission: { resource: "expense", action: "view" } },
      
    ],
  },
  {
    label: "Finance",
    items: [
      { id: "accounting", label: "Accounting", href: "/accounting", icon: Calculator, permission: { resource: "financial_reports", action: "view" } },
      { id: "payroll", label: "Payroll", href: "/payroll", icon: Banknote, permission: { resource: "financial_reports", action: "view" } },
      { id: "reports", label: "Reports", href: "/reports", icon: BarChart3, permission: { resource: "financial_reports", action: "view" } },
      { id: "analytics", label: "Analytics", href: "/analytics", icon: LineChart, permission: { resource: "financial_reports", action: "view" } },
      { id: "tax-center", label: "Tax Center", href: "/tax-center", icon: Landmark, permission: { resource: "tax_settings", action: "view" } },
    ],
  },
  {
    label: "Workspace",
    items: [
      { id: "documents", label: "Documents", href: "/documents", icon: FolderOpen, permission: { resource: "workspace", action: "view" } },
      { id: "calendar", label: "Calendar", href: "/calendar", icon: CalendarDays, permission: { resource: "workspace", action: "view" } },
      { id: "team", label: "Team", href: "/team", icon: UsersRound, permission: { resource: "user_roles", action: "view" } },
      { id: "employees", label: "Employees", href: "/employees", icon: UsersRound, permission: { resource: "employee", action: "view" } },
      { id: "timesheets", label: "Timesheets", href: "/timesheets", icon: Clock, permission: { resource: "time_entry", action: "view" } },
      { id: "my-pay", label: "My pay", href: "/my-pay", icon: Banknote, permission: { resource: "time_entry", action: "view" }, roles: ["employee"] },
      { id: "crew", label: "Crew", href: "/crew", icon: UsersRound, permission: { resource: "time_entry", action: "approve" } },
      { id: "audit-logs", label: "Audit Logs", href: "/audit-logs", icon: History, permission: { resource: "audit_log", action: "view" } },
    ],
  },
  {
    label: "General",
    items: [
      { id: "settings", label: "Settings", href: "/settings", icon: Settings, permission: { resource: "company_settings", action: "view" } },
      // The separate "OSR Estimates" app (app/field): opening it on a phone
      // offers its own install; once installed, the link opens the app.
      { id: "estimates-app", label: "Get the Estimates app", href: "/field", icon: Smartphone, permission: { resource: "estimate", action: "view" } },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** Field roles start their day on Today (their own jobs for the day),
 * never on the office pages. */
const FIELD_HOME_ROLES: Role[] = ["field_lead", "employee"];

/** The page a role lands on after signing in. A field agent (field_lead)
 * or an employee goes straight to Today. Every other role lands on the
 * first sidebar page it can see, the same check the sidebar filters
 * with, so "can they see it in the sidebar" and "can they land here"
 * never disagree. Unknown role: /dashboard. */
export function landingPageForRole(role: Role | null | undefined): string {
  if (!role) return "/dashboard";
  if (FIELD_HOME_ROLES.includes(role)) return "/today";
  for (const item of ALL_NAV_ITEMS) {
    if (item.roles && !item.roles.includes(role)) continue;
    if (!item.permission || hasPermission(role, item.permission.resource, item.permission.action)) {
      return item.href;
    }
  }
  return "/dashboard";
}

/** True for roles whose home is Today: a visit to /dashboard (the
 * installed app's start page, the landing page's "Dashboard" link, an
 * already-signed-in visit to /login) forwards them there. */
export function isFieldHomeRole(role: Role | null | undefined): boolean {
  return !!role && FIELD_HOME_ROLES.includes(role);
}
