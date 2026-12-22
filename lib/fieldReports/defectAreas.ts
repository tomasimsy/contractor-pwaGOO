/** Defects as $0 roof areas: used by Submit (fill.ts) and the report page copy button. */
export interface Defect { title: string; found: string | null; corrected: string | null }

/** $0 roof areas for defects the estimate does not have yet (matched by title). */
export function defectAreaRows(
  defects: Defect[],
  areas: Array<{ defect: string | null; sequence_number: number }>,
  estimateId: string,
  companyId: string,
) {
  const have = new Set(areas.map((a) => String(a.defect ?? "").trim().toLowerCase()));
  let seq = Math.max(0, ...areas.map((a) => Number(a.sequence_number) || 0));
  return defects
    .filter((d) => !have.has(d.title.trim().toLowerCase()))
    .map((d) => ({
      id: crypto.randomUUID(),
      estimate_id: estimateId,
      company_id: companyId,
      area_name: d.title,
      sequence_number: ++seq,
      area_total: 0,
      quantity: 1,
      defect: d.title,
      location: d.found,
      corrective_action: d.corrected,
      material_cost: 0,
      labor_cost: 0,
      tax: 0,
      estimated_repair_cost: 0,
    }));
}
