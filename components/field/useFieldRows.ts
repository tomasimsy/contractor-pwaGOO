"use client";

/**
 * Estimate rows for the OSR Estimates app, each with its property
 * address. Reads estimateService.listSummaries (the same server-side
 * query the Estimate Roof list uses) plus projects and properties for
 * the address, which the summary rows don't carry.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { formatPropertyAddress } from "@/lib/services/propertyService";
import type { EstimateSummaryQuery } from "@/lib/services/estimateService";
import type { FieldRow } from "./EstimateRows";

export function useFieldRows(query: EstimateSummaryQuery | null) {
  const { estimateService, projectService, propertyService } = useServices();
  const { profile } = useAuth();
  const companyId = profile?.companyId ?? null;
  const [rows, setRows] = useState<FieldRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const addressByProject = useRef<Map<string, string> | null>(null);
  const addressByProperty = useRef<Map<string, string> | null>(null);
  const requestId = useRef(0);
  const key = JSON.stringify(query);

  const load = useCallback(async () => {
    if (!companyId || !query) return;
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      if (!addressByProject.current) {
        const [projects, properties] = await Promise.all([
          projectService.list({ companyId }).catch(() => []),
          propertyService.list({ companyId }).catch(() => []),
        ]);
        const byId = new Map(properties.map((p) => [p.id, formatPropertyAddress(p)]));
        addressByProperty.current = byId;
        addressByProject.current = new Map(
          projects.filter((p) => p.propertyId && byId.get(p.propertyId)).map((p) => [p.id, byId.get(p.propertyId as string) as string])
        );
      }
      const result = await estimateService.listSummaries({ companyId }, query);
      // The estimate's own property wins; older estimates use the project's.
      const ownProperty = await estimateService.propertyIdsFor(result.rows.map((r) => r.id)).catch(() => new Map<string, string>());
      if (id !== requestId.current) return;
      const map = addressByProject.current;
      const byProperty = addressByProperty.current ?? new Map<string, string>();
      const addressFor = (r: { id: string; projectId: string }) => {
        const own = ownProperty.get(r.id);
        return (own ? byProperty.get(own) : undefined) ?? map.get(r.projectId);
      };
      // Street only: the list has no room for city/state/zip.
      setRows(result.rows.map((r) => ({ ...r, address: addressFor(r)?.split(",")[0] ?? null })));
      setTotal(result.total);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(err instanceof Error ? err.message : "Could not load estimates.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, key, estimateService, projectService, propertyService]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  return { rows, total, loading, error, reload: load };
}
