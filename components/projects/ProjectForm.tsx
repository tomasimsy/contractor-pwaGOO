"use client";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import { ClientForm } from "@/components/clients/ClientForm";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { supabase } from "@/lib/supabase/client";
import type { Project } from "@/lib/services/projectService";
import type { Client } from "@/lib/services/clientService";
import { formatPropertyAddress, type Property } from "@/lib/services/propertyService";
import { PropertyForm } from "@/components/properties/PropertyForm";

type Member = { id: string; email: string | null; role: string | null; fullName: string | null };

/** Shared by the Create and Edit project pages — all data access goes
 * through useServices().projectService/clientService, no direct
 * database calls here.
 *
 * `onCreated`/`onCancel` let a caller (e.g. an inline "Add New Project"
 * dialog embedded in another form) reuse this exact same form/
 * validation/service call without the page-navigation side effects
 * (`router.push`/`router.back`) that the standalone /projects/new and
 * /projects/[id]/edit pages rely on. When omitted, behavior is
 * byte-for-byte unchanged from before these props existed. */
export function ProjectForm({
  project,
  defaultClientId,
  onCreated,
  onCancel,
}: {
  project?: Project;
  defaultClientId?: string;
  onCreated?: (project: Project) => void;
  onCancel?: () => void;
}) {
  const uid = useId();
  const router = useRouter();
  const { projectService, clientService, propertyService } = useServices();
  const { profile } = useAuth();

  const [clients, setClients] = useState<Client[]>([]);
  const [name, setName] = useState(project?.name ?? "");
  const [clientId, setClientId] = useState(project?.clientId ?? defaultClientId ?? "");
  // Properties belong to one client. Empty = no property; the free-text
  // address below still works for jobs that have no property on file.
  const [properties, setProperties] = useState<Property[]>([]);
  const [propertyId, setPropertyId] = useState(project?.propertyId ?? "");
  const [showNewPropertyModal, setShowNewPropertyModal] = useState(false);
  const [description, setDescription] = useState(project?.description ?? "");
  const [address, setAddress] = useState(project?.address ?? "");
  const [startDate, setStartDate] = useState(project?.startDate ?? "");
  const [endDate, setEndDate] = useState(project?.endDate ?? "");
  // Who runs this job — the field the calendar/field_lead scoping
  // both depend on (Project.assignedUserId), previously never exposed
  // in this form at all despite existing in the service/DB layer.
  const [assignedUserId, setAssignedUserId] = useState(project?.assignedUserId ?? "");
  const [members, setMembers] = useState<Member[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showNewClientModal, setShowNewClientModal] = useState(false);

  useEffect(() => {
    if (!profile?.companyId) return;
    clientService.list({ companyId: profile.companyId }).then(setClients);
  }, [clientService, profile?.companyId]);

  useEffect(() => {
    if (!profile?.companyId || !clientId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setProperties([]);
      return;
    }
    // Properties are additive: if they can't be loaded, the form still
    // works with the free-text address, exactly as it did before.
    propertyService
      .list({ companyId: profile.companyId, clientId })
      .then(setProperties)
      .catch(() => setProperties([]));
  }, [propertyService, profile?.companyId, clientId]);

  function handlePropertyPicked(id: string) {
    setPropertyId(id);
    const picked = properties.find((p) => p.id === id);
    // Fill the printed address from the property so the job's address
    // text matches the house it is attached to. The field stays editable.
    if (picked) setAddress(formatPropertyAddress(picked));
  }

  function handleClientChanged(nextClientId: string) {
    setClientId(nextClientId);
    // A property belongs to one client, so changing the client clears it.
    setPropertyId("");
  }

  useEffect(() => {
    if (!profile?.companyId) return;
    // Same RPC the Team page reads from — SECURITY DEFINER, returns
    // every member of the caller's company (a direct `profiles` read
    // would only ever return the caller's own row, per that page's
    // own doc comment).
    supabase.rpc("list_company_members").then(({ data }) => {
      const rows = ((data ?? []) as Array<{ id: string; email: string | null; role: string | null; full_name?: string | null }>).map(
        (m): Member => ({ id: m.id, email: m.email, role: m.role, fullName: m.full_name?.trim() || null })
      );
      setMembers(rows);
    });
  }, [profile?.companyId]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!profile?.companyId) return;
    setSaving(true);
    setError(null);
    try {
      if (project) {
        await projectService.update(project.id, {
          name,
          clientId: clientId || null,
          // Undefined (not null) when the job never had a property and still
          // doesn't, so the column is left alone entirely.
          propertyId: propertyId || (project.propertyId ? null : undefined),
          description: description || null,
          address: address || null,
          startDate: startDate || null,
          endDate: endDate || null,
          assignedUserId: assignedUserId || null,
        });
        if (onCreated) {
          // The edit-path branch above still ran the update; onCreated
          // callers only ever pass an unset `project`, so this is
          // unreachable for them — kept for type-safety only.
        } else {
          router.push(`/projects/${project.id}`);
          router.refresh();
        }
      } else {
        const created = await projectService.create({
          companyId: profile.companyId,
          clientId: clientId || null,
          propertyId: propertyId || null,
          name,
          description: description || undefined,
          address: address || undefined,
          assignedUserId: assignedUserId || null,
        });
        if (onCreated) {
          onCreated(created);
        } else {
          router.push(`/projects/${created.id}`);
          router.refresh();
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save project.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    <form onSubmit={handleSubmit} className="max-w-2xl space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
      {error && <div className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}

      <div className="space-y-1">
        <label htmlFor={`${uid}-project-name`} className="text-xs font-medium text-foreground">Project name *</label>
        <input
          id={`${uid}-project-name`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          className="w-full capitalize rounded-lg border border-input bg-background px-3 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
      </div>

      <div className="space-y-1">
        <label htmlFor={`${uid}-client`} className="text-xs font-medium text-foreground">Client</label>
        <div className="flex items-center gap-2">
          <select
            id={`${uid}-client`}
            value={clientId ?? ""}
            onChange={(e) => handleClientChanged(e.target.value)}
            className="w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            <option value="">No client</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          {/* Same inline-create pattern EstimateForm already uses for
              its own Client field — creating one here must not lose the
              half-filled project form to a navigation. */}
          <button
            type="button"
            onClick={() => setShowNewClientModal(true)}
            className="shrink-0 whitespace-nowrap rounded-lg border border-input px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            + New Client
          </button>
        </div>
        {clients.length === 0 && <p className="text-xs text-muted-foreground">No clients yet — add one with &ldquo;+ New Client&rdquo;.</p>}
      </div>

      <div className="space-y-1">
        <label htmlFor={`${uid}-property`} className="text-xs font-medium text-foreground">Property</label>
        <div className="flex items-center gap-2">
          <select
            id={`${uid}-property`}
            value={propertyId}
            onChange={(e) => handlePropertyPicked(e.target.value)}
            disabled={!clientId}
            className="w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:opacity-60"
          >
            <option value="">{clientId ? "No property (type an address below)" : "Choose a client first"}</option>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>{p.nickname || formatPropertyAddress(p)}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={!clientId}
            onClick={() => setShowNewPropertyModal(true)}
            className="shrink-0 whitespace-nowrap rounded-lg border border-input px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-60"
          >
            + New Property
          </button>
        </div>
      </div>

      <div className="space-y-1">
        <label htmlFor={`${uid}-address-location`} className="text-xs font-medium text-foreground">Address / Location</label>
        <input
          id={`${uid}-address-location`}
          value={address ?? ""}
          onChange={(e) => setAddress(e.target.value)}
          className="w-full capitalize rounded-lg border border-input bg-background px-3 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
      </div>

      <div className="space-y-1">
        <label htmlFor={`${uid}-notes-description`} className="text-xs font-medium text-foreground">Notes / Description</label>
        <textarea
          id={`${uid}-notes-description`}
          value={description ?? ""}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          className="w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
      </div>

      <div className="space-y-1">
        <label htmlFor={`${uid}-assigned-to`} className="text-xs font-medium text-foreground">Assigned to</label>
        <select
          id={`${uid}-assigned-to`}
          value={assignedUserId ?? ""}
          onChange={(e) => setAssignedUserId(e.target.value)}
          className="w-full capitalize rounded-lg border border-input bg-background px-3 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          <option value="">Unassigned</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>{m.fullName || m.email || "Unnamed user"}</option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">Who runs this job. A Field agent can only see the job(s) assigned to them here.</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={`${uid}-start-date`} className="text-xs font-medium text-foreground">Start date</label>
          <input id={`${uid}-start-date`} type="date" value={startDate ?? ""} onChange={(e) => setStartDate(e.target.value)} className="w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30" />
        </div>
        <div className="space-y-1">
          <label htmlFor={`${uid}-end-date`} className="text-xs font-medium text-foreground">End date</label>
          <input id={`${uid}-end-date`} type="date" value={endDate ?? ""} onChange={(e) => setEndDate(e.target.value)} className="w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30" />
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <button type="button" onClick={onCancel ?? (() => router.back())} className="rounded-lg border border-input px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted">
          Cancel
        </button>
        <button type="submit" disabled={saving} className="rounded-lg bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
          {saving ? "Saving…" : project ? "Save changes" : "Create project"}
        </button>
      </div>
    </form>

    <Modal open={showNewClientModal} onClose={() => setShowNewClientModal(false)} title="New Client">
      <ClientForm
        client={null}
        companyId={profile?.companyId ?? ""}
        onClose={() => setShowNewClientModal(false)}
        onSaved={(created) => {
          // Refresh the dropdown and auto-select the new client — the
          // created record comes straight back from ClientForm's
          // onSaved, so no refetch-and-guess is needed.
          setClients((prev) => [...prev, created]);
          setClientId(created.id);
          setShowNewClientModal(false);
        }}
      />
    </Modal>
    <Modal open={showNewPropertyModal} onClose={() => setShowNewPropertyModal(false)} title="New Property">
      {showNewPropertyModal && clientId && (
        <PropertyForm
          clientId={clientId}
          onCancel={() => setShowNewPropertyModal(false)}
          onSaved={(created) => {
            // Same pattern as the new-client modal above: add it to the
            // list, select it, and fill the address from it.
            setProperties((prev) => [...prev, created]);
            setPropertyId(created.id);
            setAddress(formatPropertyAddress(created));
            setShowNewPropertyModal(false);
          }}
        />
      )}
    </Modal>
    </>
  );
}
