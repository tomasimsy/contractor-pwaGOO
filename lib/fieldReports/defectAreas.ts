/** Defects as $0 roof areas: used by Submit (fill.ts) and the report page copy button. */
export interface Defect { id?: string; title: string; found: string | null; corrected: string | null }

export interface AreaText {
  id: string;
  area_name: string;
  defect: string | null;
  location: string | null;
  corrective_action: string | null;
  sequence_number: number;
  /** Who saved the area last. Null = only Submit has written it (it runs without a user). */
  updated_by: string | null;
}

/** What Submit last wrote into an area, kept in audit_logs. */
export interface Written { defect_id: string; area_name: string; defect: string | null; corrective_action: string | null }

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim() === (b ?? "").trim();
const key = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const titleOf = (defectText: string | null) => key((defectText ?? "").split("\n")[0]);

/** The area's Defect text: the name, then what was found. Location stays for the office to fill. */
export const defectText = (d: Defect) => [d.title.trim(), d.found?.trim()].filter(Boolean).join("\n");

/** $0 roof areas for defects the estimate does not have yet (matched by title). */
export function defectAreaRows(
  defects: Defect[],
  areas: Array<{ defect: string | null; sequence_number: number }>,
  estimateId: string,
  companyId: string,
) {
  const have = new Set(areas.map((a) => titleOf(a.defect)));
  let seq = Math.max(0, ...areas.map((a) => Number(a.sequence_number) || 0));
  return defects
    .filter((d) => !have.has(key(d.title)))
    .map((d) => ({
      id: crypto.randomUUID(),
      estimate_id: estimateId,
      company_id: companyId,
      area_name: d.title,
      sequence_number: ++seq,
      area_total: 0,
      quantity: 1,
      defect: defectText(d),
      corrective_action: d.corrected,
      material_cost: 0,
      labor_cost: 0,
      tax: 0,
      estimated_repair_cost: 0,
    }));
}

export interface AreaTextUpdate {
  areaId: string;
  changes: Partial<Pick<AreaText, "area_name" | "defect" | "location" | "corrective_action">>;
  written: Written;
}

/**
 * Submitting again: new wording for areas an earlier Submit made. Text the
 * office changed by hand is kept, box by box; prices are never touched.
 * `written` is what Submit last put in each area. An area without it (made
 * before this was recorded) is only rewritten if no person has saved it since.
 */
export function planAreaUpdates(defects: Defect[], areas: AreaText[], written: Map<string, Written>) {
  const taken = new Set<string>();
  const updates: AreaTextUpdate[] = [];
  const fresh: Defect[] = [];
  const pairs = defects.map((d) => {
    const area = areas.find((a) => d.id && written.get(a.id)?.defect_id === d.id);
    if (area) taken.add(area.id);
    return { d, area };
  });
  for (const { d, area: byId } of pairs) {
    const area = byId ?? areas.find((a) => !taken.has(a.id) && !written.has(a.id) && titleOf(a.defect) === key(d.title));
    if (!area) { fresh.push(d); continue; }
    taken.add(area.id);
    const last = written.get(area.id);
    if (!last && area.updated_by) continue;
    const next = { area_name: d.title, defect: defectText(d), corrective_action: d.corrected };
    const now: Written = { defect_id: d.id ?? "", ...next };
    const changes: AreaTextUpdate["changes"] = {};
    for (const col of ["area_name", "defect", "corrective_action"] as const) {
      if (last && !same(area[col], last[col])) { now[col] = last[col] ?? ""; continue; } // the office's own words stay
      if (!same(area[col], next[col])) Object.assign(changes, { [col]: next[col] });
    }
    // Before this change Found was stored as the location.
    if (!last && area.location) changes.location = null;
    if (Object.keys(changes).length) updates.push({ areaId: area.id, changes, written: now });
  }
  return { updates, fresh };
}
