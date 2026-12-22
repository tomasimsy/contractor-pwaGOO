"use client";

import { useEffect, useState, useCallback } from "react";
import { useLatestRequest } from "@/lib/hooks/useLatestRequest";
import Link from "next/link";
import { Users, Plus, Pencil, Search, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListPager, usePageSize, useDebouncedValue } from "@/components/ui/ListPager";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { ClientForm } from "@/components/clients/ClientForm";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import type { Client } from "@/lib/services/clientService";

/**
 * Real CRUD against the Supabase-backed ClientService — no direct
 * database calls from this page; every read/write goes through
 * useServices().clientService, per the architecture requirement.
 */
function ClientsContent() {
  const { clientService } = useServices();
  const { profile } = useAuth();
  const [clients, setClients] = useState<Client[]>([]);
  const [total, setTotal] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [page, setPage] = useState(1);
  const pageSize = usePageSize();
  const [loading, setLoading] = useState(true);
  const begin = useLatestRequest();
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState<Client | "new" | null>(null);

  // A search or page-size change goes back to page 1.
  const filtersKey = `${search}|${pageSize}`;
  const [prevFiltersKey, setPrevFiltersKey] = useState(filtersKey);
  if (prevFiltersKey !== filtersKey) {
    setPrevFiltersKey(filtersKey);
    if (page !== 1) setPage(1);
  }

  const load = useCallback(async () => {
    if (!profile?.companyId) return;
    const isCurrent = begin();
    setLoading(true);
    setError(null);
    try {
      const result = await clientService.listPage(
        { companyId: profile.companyId },
        { search, sort: "createdAt", page, pageSize },
      );
      // A page past the end (the list shrank under us) comes back empty:
      // show the first page rather than an empty table.
      if (!isCurrent()) return;
      if (result.rows.length === 0 && page > 1) {
        setPage(1);
        return;
      }
      setClients(result.rows);
      setTotal(result.total);
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : "Failed to load clients.");
    } finally {
      if (isCurrent()) setLoading(false);
    }
    // See projects/page.tsx's identical load() for why this depends on
    // the whole `profile` object, not profile?.companyId.
  }, [clientService, profile, search, page, pageSize, begin]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const { ask, dialog } = useConfirmDialog();

  async function handleDelete(client: Client) {
    const reason = await ask({ title: `Delete "${client.name}"?`, confirmLabel: "Delete", destructive: true, reasonLabel: "Why are you deleting this client?" });
    if (!reason) return;
    try {
      await clientService.softDelete(client.id, reason);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete client.");
    }
  }

  return (
    <PageContainer>
      <PageHeader howItWorks={HOW_IT_WORKS.clients}
        title="Clients"
        description="Every project needs a client to attach to."
        actions={
          <button type="button" onClick={() => setShowForm("new")} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            <Plus className="size-4" /> New Client
          </button>
        }
      />

      {error && <div className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}

      {showForm && (
        <div className="mb-6">
          <ClientForm
            client={showForm === "new" ? null : showForm}
            companyId={profile?.companyId ?? ""}
            onClose={() => setShowForm(null)}
            onSaved={async () => {
              setShowForm(null);
              await load();
            }}
          />
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>
      ) : total === 0 && search === "" ? (
        <EmptyState icon={Users} title="No clients yet" description="Add your first client to start creating projects." />
      ) : (
        <>
        <div className="mb-3 relative max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search clients…"
            className="h-9 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          />
        </div>
        {total === 0 ? (
          <EmptyState icon={Users} title="No clients match your search" description="Try a different name, email, or phone number." />
        ) : (
        <>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Name</th>
                <th className="hidden px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground sm:table-cell">Email</th>
                <th className="hidden px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground md:table-cell">Phone</th>
                <th className="px-3 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {clients.map((client) => (
                <tr key={client.id} className="hover:bg-muted/40">
                  <td className="px-3 py-2.5">
                    <Link href={`/clients/${client.id}`} className="tap-area font-medium text-foreground hover:text-primary">
                      {client.name}
                    </Link>
                    {client.address && <div className="text-xs text-muted-foreground">{client.address}</div>}
                  </td>
                  <td className="hidden px-3 py-2.5 text-muted-foreground sm:table-cell">{client.email ?? "—"}</td>
                  <td className="hidden px-3 py-2.5 text-muted-foreground md:table-cell">{client.phone ?? "—"}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex justify-end gap-1">
                      <button type="button" onClick={() => setShowForm(client)} aria-label={`Edit ${client.name}`} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                        <Pencil className="size-3.5" />
                      </button>
                      <button type="button" onClick={() => handleDelete(client)} aria-label={`Delete ${client.name}`} className="rounded-lg p-1.5 text-muted-foreground hover:bg-danger/10 hover:text-danger">
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ListPager page={page} pageSize={pageSize} total={total} onPage={setPage} />
        </>
        )}
        </>
      )}
    {dialog}
    </PageContainer>
  );
}

export default function ClientsPage() {
  return (
    <RequirePermission resource="workspace" action="view">
      <ClientsContent />
    </RequirePermission>
  );
}
