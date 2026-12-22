"use client";

/**
 * Team — the company's own users, and what each is owed back.
 *
 * ============================================================
 * WHY THIS IS NOT THE AGENTS PAGE
 * ============================================================
 * These are two different sets of people, and conflating them would
 * break real data:
 *
 *   /agents  — the SALES AGENT roster (`agents` table). Agents earn
 *              commissions. 43 estimate_agents assignments, 61
 *              agent_payments and 29 agent_commission expenses
 *              reference agent ids, and
 *              FinancialEngine.getPayeeBalances(scope, "agent") reads
 *              them to produce the Agents Outstanding figure.
 *
 *   /team    — the company's USERS (`profiles` — people who can log in).
 *              A user who fronts money for a job is owed it back; that
 *              debt is an `estimate_expenses` row whose `paid_by_id` is
 *              their id.
 *
 * An agent id and a user id are not interchangeable, so this page reads
 * users and never touches the agent roster.
 *
 * ============================================================
 * WHY THE RPC, NOT A `profiles` READ
 * ============================================================
 * RLS on `profiles` scopes a caller to their OWN row — verified live: a
 * direct select returns exactly one row, the caller's. Reading the table
 * here would show every user a team page containing only themselves.
 * `list_company_members` is SECURITY DEFINER, returns every member of
 * the caller's company, and includes the email, which `profiles` cannot
 * expose (email lives in `auth.users`).
 *
 * ============================================================
 * NO NEW CALCULATIONS
 * ============================================================
 * "Owed" is ExpenseService.listPendingReimbursements(companyId) —
 * already scoped to reimbursable + pending + not-deleted — grouped by
 * `paid_by_id` and summed with calculateExpenseTotals, the same function
 * ExpenseService.getTotalsForProject uses. One query for everyone,
 * rather than one per member.
 *
 * DISPLAY ONLY. Settling a reimbursement is ExpenseService.markReimbursed,
 * which lives in the modules that own payouts; a second payout path here
 * is exactly the duplication the service layer exists to prevent.
 */
import { roleLabel } from "@/lib/roleLabel";
import { useCallback, useEffect, useMemo, useState } from "react";
import { UsersRound, HandCoins, UserPlus, X } from "lucide-react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { StatCard, StatCardSkeleton } from "@/components/dashboard/StatCard";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import { useToast } from "@/components/ui/useToast";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { supabase } from "@/lib/supabase/client";
import { calculateExpenseTotals } from "@/lib/services/financialCalculations";
import { ROLES, hasPermission } from "@/lib/services/permissions";
import type { Expense } from "@/lib/services/expenseService";
import { useDialog } from "@/components/ui/useDialog";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const ROLE_LABEL = roleLabel;

type Member = { id: string; email: string | null; role: string | null; fullName: string | null; disabledAt: string | null };
type MemberRow = Member & { owed: number; count: number };

/** Splits a saved "First Last" for editing: first word, then the rest. */
function splitName(full: string | null): { first: string; last: string } {
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

const INPUT = "w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-sm";

function generatePassword(): string {
  // Not a security boundary of its own — just saves the admin from
  // typing one. 16 chars from a wide alphabet is far past this app's
  // own 8-char minimum.
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%";
  return Array.from({ length: 16 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

function TeamContent() {
  const { expenseService } = useServices();
  const { profile } = useAuth();
  const companyId = profile?.companyId ?? null;

  const [rows, setRows] = useState<MemberRow[]>([]);
  /** Pending reimbursements whose payer is not a listed member — see
   * where this is rendered for why it is surfaced rather than dropped. */
  const [unattributed, setUnattributed] = useState<{ owed: number; count: number }>({ owed: 0, count: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    setError(null);
    try {
      const [membersResult, pending] = await Promise.all([
        supabase.rpc("list_company_members"),
        expenseService.listPendingReimbursements(companyId),
      ]);
      if (membersResult.error) throw new Error(membersResult.error.message);

      const members = ((membersResult.data ?? []) as Array<{
        id: string;
        email: string | null;
        role: string | null;
        full_name?: string | null;
        disabled_at?: string | null;
      }>).map(
        (m): Member => ({
          id: m.id,
          email: m.email,
          role: m.role,
          fullName: m.full_name?.trim() || null,
          disabledAt: m.disabled_at ?? null,
        })
      );

      // Group ONE query's rows by payer rather than querying per member.
      const byPayer = new Map<string, Expense[]>();
      for (const e of pending) {
        if (!e.paidById) continue;
        const list = byPayer.get(e.paidById) ?? [];
        list.push(e);
        byPayer.set(e.paidById, list);
      }

      setRows(
        members
          .map((m) => {
            const mine = byPayer.get(m.id) ?? [];
            return {
              ...m,
              owed: calculateExpenseTotals(mine).outstandingReimbursements,
              count: mine.length,
            };
          })
          .sort((a, b) => b.owed - a.owed)
      );

      // Anything owed to somebody who is not a company user — an agent
      // or subcontractor who fronted money, or a row saved with no payer
      // id at all. Surfaced rather than silently dropped so this page's
      // numbers reconcile against the company-wide figure.
      const memberIds = new Set(members.map((m) => m.id));
      const others = pending.filter((e) => !e.paidById || !memberIds.has(e.paidById));
      setUnattributed({
        owed: calculateExpenseTotals(others).outstandingReimbursements,
        count: others.length,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the team.");
    } finally {
      setLoading(false);
    }
  }, [companyId, expenseService]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const totalOwed = useMemo(() => rows.reduce((sum, r) => sum + r.owed, 0), [rows]);

  // Both invite and manage (role change / disable) are admin-only —
  // gated on the SAME permission the page itself already requires to
  // view (user_roles), just the write-level actions instead of view.
  const canManage = !!profile?.role && hasPermission(profile.role, "user_roles", "update");
  const canInvite = !!profile?.role && hasPermission(profile.role, "user_roles", "create");

  const [showInvite, setShowInvite] = useState(false);
  const [inviteFirst, setInviteFirst] = useState("");
  const [inviteLast, setInviteLast] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitePassword, setInvitePassword] = useState(generatePassword());
  const [inviteRole, setInviteRole] = useState<string>("field_lead");
  const [inviting, setInviting] = useState(false);
  const closeInvite = () => !inviting && setShowInvite(false);
  const inviteRef = useDialog(showInvite, closeInvite);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const handleInvite = useCallback(async () => {
    setInviting(true);
    setInviteError(null);
    try {
      const res = await fetch("/api/team/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName: inviteFirst.trim(), lastName: inviteLast.trim(), email: inviteEmail.trim(), password: invitePassword, role: inviteRole }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to add this team member.");
      setShowInvite(false);
      setInviteFirst("");
      setInviteLast("");
      setInviteEmail("");
      setInvitePassword(generatePassword());
      setInviteRole("field_lead");
      await load();
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : "Failed to add this team member.");
    } finally {
      setInviting(false);
    }
  }, [inviteFirst, inviteLast, inviteEmail, invitePassword, inviteRole, load]);

  // Name editing for people already on the team (most logins made before
  // names were asked for have none).
  const [renaming, setRenaming] = useState<{ id: string; first: string; last: string } | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renameSaving, setRenameSaving] = useState(false);
  const closeRename = () => !renameSaving && setRenaming(null);
  const renameRef = useDialog(!!renaming, closeRename);

  const handleRename = useCallback(async () => {
    if (!renaming) return;
    setRenameSaving(true);
    setRenameError(null);
    try {
      const res = await fetch(`/api/team/${renaming.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName: renaming.first.trim(), lastName: renaming.last.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to save the name.");
      const fullName = `${renaming.first.trim().replace(/\s+/g, " ")} ${renaming.last.trim().replace(/\s+/g, " ")}`;
      setRows((prev) => prev.map((r) => (r.id === renaming.id ? { ...r, fullName } : r)));
      setRenaming(null);
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : "Failed to save the name.");
    } finally {
      setRenameSaving(false);
    }
  }, [renaming]);

  const { notify, toast } = useToast();

  const handleRoleChange = useCallback(
    async (userId: string, role: string) => {
      setUpdatingId(userId);
      try {
        const res = await fetch(`/api/team/${userId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error || "Failed to update role.");
        setRows((prev) => prev.map((r) => (r.id === userId ? { ...r, role } : r)));
      } catch (err) {
        notify(err instanceof Error ? err.message : "Failed to update role.");
      } finally {
        setUpdatingId(null);
      }
    },
    []
  );

  const { ask, dialog } = useConfirmDialog();

  const handleToggleDisabled = useCallback(
    async (userId: string, disable: boolean) => {
      if (disable) {
        const confirmed = await ask({
          title: "Disable this user?",
          message: "They'll lose access immediately. This doesn't delete their account or history.",
          confirmLabel: "Disable",
          destructive: true,
        });
        if (confirmed === null) return;
      }
      setUpdatingId(userId);
      try {
        const res = await fetch(`/api/team/${userId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ disabled: disable }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error || "Failed to update this user.");
        setRows((prev) => prev.map((r) => (r.id === userId ? { ...r, disabledAt: disable ? new Date().toISOString() : null } : r)));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update this user.");
      } finally {
        setUpdatingId(null);
      }
    },
    [ask]
  );

  return (
    <PageContainer>
      <PageHeader howItWorks={HOW_IT_WORKS.team}
        title="Team"
        description="Who belongs to this company, and what they're owed back."
        actions={
          canInvite ? (
            <button
              type="button"
              onClick={() => setShowInvite(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <UserPlus className="size-4" /> Invite
            </button>
          ) : undefined
        }
      />

      {error && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger sm:text-sm">
          <span>{error}</span>
          <button type="button" onClick={() => load()} className="font-medium underline">
            Retry
          </button>
        </div>
      )}

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {loading ? (
          <>
            <StatCardSkeleton />
            <StatCardSkeleton />
          </>
        ) : (
          <>
            <StatCard label="Team Members" value={String(rows.length)} icon={UsersRound} />
            <StatCard
              label="Owed To Team"
              value={money(totalOwed)}
              icon={HandCoins}
              tone={totalOwed > 0 ? "warning" : "neutral"}
              hint="Unreimbursed expenses they fronted"
            />
          </>
        )}
      </div>

      <section className="rounded-xl border border-border bg-card p-3 shadow-xs sm:p-4">
        <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-muted-foreground">Members</h2>

        {loading ? (
          <p className="py-6 text-center text-xs text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={UsersRound}
            title="No members found"
            description="Nobody else belongs to this company yet."
          />
        ) : (
          <div className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/60">
            {rows.map((m) => (
              <div key={m.id} className={`flex justify-between gap-3 px-2.5 py-2.5 max-sm:flex-col max-sm:gap-2 sm:items-center ${m.disabledAt ? "opacity-60" : ""}`}>
                <div className="min-w-0">
                  <div className="flex items-center gap-x-2 max-sm:flex-wrap">
                    <span className="min-w-0 text-sm font-semibold text-foreground max-sm:break-all sm:truncate">
                      {m.fullName || m.email || "Unnamed user"}
                    </span>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => {
                          setRenameError(null);
                          setRenaming({ id: m.id, ...splitName(m.fullName) });
                        }}
                        className={`tap-area min-h-0 shrink-0 text-[11px] font-medium hover:text-foreground ${m.fullName ? "text-muted-foreground" : "text-primary"}`}
                      >
                        {m.fullName ? "Edit name" : "Add name"}
                      </button>
                    )}
                    {m.id === profile?.userId && (
                      <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-primary">
                        You
                      </span>
                    )}
                    {m.disabledAt && <Badge tone="danger">Disabled</Badge>}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 max-sm:flex-wrap capitalize text-xs text-muted-foreground">
                    {canManage && m.id !== profile?.userId ? (
                      <select
                        value={m.role ?? ""}
                        aria-label={`Role for ${m.fullName || m.email || "team member"}`}
                        disabled={updatingId === m.id}
                        onChange={(e) => handleRoleChange(m.id, e.target.value)}
                        className="rounded-md border border-input bg-card px-1.5 py-0.5 text-[11px] capitalize disabled:opacity-50"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>{ROLE_LABEL(r)}</option>
                        ))}
                      </select>
                    ) : (
                      m.role && <Badge tone="neutral">{ROLE_LABEL(m.role)}</Badge>
                    )}
                    {m.fullName && m.email && (
                      <span className="min-w-0 text-xs normal-case text-muted-foreground max-sm:break-all sm:truncate">{m.email}</span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-3 max-sm:justify-between">
                  <div className="capitalize max-sm:flex max-sm:items-baseline max-sm:gap-2 sm:text-right">
                    <div className={`text-sm font-semibold ${m.owed > 0 ? "text-warning" : "text-muted-foreground"}`}>
                      {money(m.owed)}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {m.owed > 0 ? `${m.count} expense${m.count === 1 ? "" : "s"} owed` : "nothing owed"}
                    </div>
                  </div>
                  {canManage && m.id !== profile?.userId && (
                    <button
                      type="button"
                      disabled={updatingId === m.id}
                      onClick={() => handleToggleDisabled(m.id, !m.disabledAt)}
                      className="shrink-0 text-[11px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-50 max-sm:-my-2 max-sm:px-2"
                    >
                      {m.disabledAt ? "Enable" : "Disable"}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {!loading && unattributed.count > 0 && (
          <p className="mt-3 rounded-lg bg-muted/50 px-2.5 py-2 text-xs text-muted-foreground">
            A further <span className="font-semibold text-foreground">{money(unattributed.owed)}</span> across{" "}
            {unattributed.count} expense{unattributed.count === 1 ? " is" : "s are"}{" "}
            owed to someone
            who isn&apos;t a company user — an agent or subcontractor who fronted money, or a row saved without a
            payer. Those settle on the Agents and Subcontractors pages.
          </p>
        )}
      </section>

      {showInvite && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={closeInvite}>
          <div ref={inviteRef} role="dialog" aria-modal="true" aria-labelledby="invite-title" tabIndex={-1} className="w-full max-w-sm rounded-xl border border-border bg-card p-4 shadow-lg outline-none" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h2 id="invite-title" className="text-sm font-bold text-foreground">Invite a team member</h2>
              <button type="button" onClick={closeInvite} aria-label="Close" className="text-muted-foreground hover:text-foreground">
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="invite-first" className="mb-1 block text-xs font-medium text-foreground">First name</label>
                  <input id="invite-first" value={inviteFirst} onChange={(e) => setInviteFirst(e.target.value)} autoComplete="off" className={INPUT} />
                </div>
                <div>
                  <label htmlFor="invite-last" className="mb-1 block text-xs font-medium text-foreground">Last name</label>
                  <input id="invite-last" value={inviteLast} onChange={(e) => setInviteLast(e.target.value)} autoComplete="off" className={INPUT} />
                </div>
              </div>

              <div>
                <label htmlFor="invite-email" className="mb-1 block text-xs font-medium text-foreground">Email</label>
                <input
                  id="invite-email"
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-sm"
                  placeholder="name@example.com"
                />
              </div>

              <div>
                <label htmlFor="invite-role" className="mb-1 block text-xs font-medium text-foreground">Role</label>
                <select
                  id="invite-role"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                  className="w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-sm capitalize"
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>{ROLE_LABEL(r)}</option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="invite-password" className="mb-1 block text-xs font-medium text-foreground">Password</label>
                <div className="flex gap-2">
                  <input
                    id="invite-password"
                    type="text"
                    value={invitePassword}
                    onChange={(e) => setInvitePassword(e.target.value)}
                    className="w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-sm font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setInvitePassword(generatePassword())}
                    className="shrink-0 rounded-lg border border-input px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
                  >
                    New
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  No email is sent — copy this and share it with them yourself.
                </p>
              </div>

              {inviteError && <p className="text-xs text-danger">{inviteError}</p>}

              <button
                type="button"
                onClick={handleInvite}
                disabled={inviting || !inviteEmail.trim() || !inviteFirst.trim() || !inviteLast.trim()}
                className="w-full rounded-lg bg-primary py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {inviting ? "Creating…" : "Create account"}
              </button>
            </div>
          </div>
        </div>
      )}
      {renaming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={closeRename}>
          <div ref={renameRef} role="dialog" aria-modal="true" aria-labelledby="rename-title" tabIndex={-1} className="w-full max-w-sm outline-none">
          <form
            className="w-full max-w-sm rounded-xl border border-border bg-card p-4 shadow-lg"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void handleRename();
            }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 id="rename-title" className="text-sm font-bold text-foreground">Name</h2>
              <button type="button" onClick={closeRename} className="text-muted-foreground hover:text-foreground" aria-label="Close">
                <X className="size-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="rename-first" className="mb-1 block text-xs font-medium text-foreground">First name</label>
                <input id="rename-first" value={renaming.first} onChange={(e) => setRenaming({ ...renaming, first: e.target.value })} autoComplete="off" className={INPUT} />
              </div>
              <div>
                <label htmlFor="rename-last" className="mb-1 block text-xs font-medium text-foreground">Last name</label>
                <input id="rename-last" value={renaming.last} onChange={(e) => setRenaming({ ...renaming, last: e.target.value })} autoComplete="off" className={INPUT} />
              </div>
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">Shows on their screen, on jobs they are put on, and in notes.</p>
            {renameError && <p className="mt-2 text-xs text-danger">{renameError}</p>}
            <button
              type="submit"
              disabled={renameSaving || !renaming.first.trim() || !renaming.last.trim()}
              className="mt-3 w-full rounded-lg bg-primary py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {renameSaving ? "Saving…" : "Save name"}
            </button>
          </form>
          </div>
        </div>
      )}
      {dialog}
      {toast}
    </PageContainer>
  );
}

export default function TeamPage() {
  return (
    <RequirePermission resource="user_roles" action="view">
      <TeamContent />
    </RequirePermission>
  );
}
