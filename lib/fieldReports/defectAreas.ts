/** Defects as $0 roof areas, or $0 lines on standard estimates: used by Submit (fill.ts) and the report page copy button. */

/** Name of the area / line group Submit fills. For the office only (see customerGroupName). */
export const REPORT_AREA = "From field report";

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
  area_total?: number | null;
  /** Set when the office removed the area. */
  deleted_at?: string | null;
}

/** What Submit last wrote into an area, kept in audit_logs. */
export interface Written { defect_id: string; area_name: string; defect: string | null; corrective_action: string | null }

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim() === (b ?? "").trim();
const key = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
export const titleOf = (defectText: string | null) => key((defectText ?? "").split("\n")[0]);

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
 * An area the office removed is not added again.
 */
export function planAreaUpdates(defects: Defect[], areas: AreaText[], written: Map<string, Written>) {
  const taken = new Set<string>();
  const updates: AreaTextUpdate[] = [];
  /** Every defect that already has an area, for its photos. */
  const matched: Array<{ areaId: string; defectId: string }> = [];
  const fresh: Defect[] = [];
  const pairs = defects.map((d) => {
    const own = areas.filter((a) => d.id && written.get(a.id)?.defect_id === d.id);
    const area = own.find((a) => !a.deleted_at) ?? own[0];
    if (area) taken.add(area.id);
    return { d, area };
  });
  for (const { d, area: byId } of pairs) {
    if (byId?.deleted_at) continue;
    const area = byId ?? areas.find((a) => !a.deleted_at && !taken.has(a.id) && !written.has(a.id) && titleOf(a.defect) === key(d.title));
    if (!area) { fresh.push(d); continue; }
    taken.add(area.id);
    const last = written.get(area.id);
    if (d.id) matched.push({ areaId: area.id, defectId: d.id });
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
  return { updates, fresh, matched };
}

/** An area or line on the estimate that may belong to a defect the agent removed. */
export interface OnEstimate { id: string; priced: boolean; title: string; text: string | null; /** The defect Submit wrote it for, when recorded. */ defectId: string | null }

/**
 * What to take off the estimate for defects the agent removed: everything the
 * office has not priced. Without a record of Submit writing it, the text must
 * be the defect's own, so an area the office wrote itself stays.
 * `left` are the removed defects still showing, for the office to decide.
 */
export function planRemovedDefects(removed: Defect[], live: Defect[], items: OnEstimate[], textsOf: (d: Defect) => Array<string | null>) {
  const off = new Set<string>();
  const left: Defect[] = [];
  for (const d of removed) {
    const recorded = items.filter((i) => i.defectId && i.defectId === d.id);
    const byTitle = recorded.length || live.some((l) => key(l.title) === key(d.title)) ? [] : items.filter((i) => !i.defectId && key(i.title) === key(d.title));
    const [go, stay] = [recorded.filter((i) => !i.priced), recorded.filter((i) => i.priced)];
    for (const i of byTitle) (!i.priced && textsOf(d).some((t) => same(t, i.text)) ? go : stay).push(i);
    go.forEach((i) => off.add(i.id));
    if (stay.length) left.push(d);
  }
  return { off: [...off], left };
}

interface DefectPhoto { defect_id: string | null; storage_path: string; photo_type: string; display_order: number | null }

/** Which defect photos to file under their areas, and which filed ones had their Before/After tag changed since. */
export function planAreaPhotos(
  photos: DefectPhoto[],
  areaOf: Map<string, string>,
  filed: Array<{ id: string; estimate_area_id: string; storage_path: string; photo_type: string }>,
) {
  const add: Array<{ estimate_area_id: string; storage_path: string; photo_type: string; display_order: number }> = [];
  const retag: Array<{ id: string; photo_type: string }> = [];
  for (const p of photos) {
    const areaId = areaOf.get(p.defect_id ?? "");
    if (!areaId) continue;
    const have = filed.find((f) => f.estimate_area_id === areaId && f.storage_path === p.storage_path);
    if (!have) add.push({ estimate_area_id: areaId, storage_path: p.storage_path, photo_type: p.photo_type, display_order: p.display_order ?? 0 });
    else if (have.photo_type !== p.photo_type) retag.push({ id: have.id, photo_type: p.photo_type });
  }
  return { add, retag };
}

/** Text the report puts on a standard (not roof) estimate as a $0 line: the scope, or one defect. */
export interface ReportNote { id: string; name: string; description: string | null }

/** The scope first, then each defect with what was found and the repair, named as on the customer report. */
export function reportNotes(defects: Defect[], scope: string, actionLabel: string): ReportNote[] {
  return [
    ...(scope.trim() ? [{ id: "scope", name: "Scope of work", description: scope.trim() }] : []),
    ...defects.map((d) => ({
      id: d.id ?? "",
      name: d.title.trim(),
      description: [d.found?.trim() && `Found: ${d.found.trim()}`, d.corrected?.trim() && `${actionLabel}: ${d.corrected.trim()}`].filter(Boolean).join("\n") || null,
    })),
  ];
}

type NoteLine = { name: string; description: string | null; category: string; unitPrice: number; groupName?: string | null };

/**
 * Which lines a standard estimate keeps, and which notes are new. Same promise
 * as planAreaUpdates: text the office changed stays, prices are never touched.
 * `written` is what the last Submit wrote; a note in it with no line left was
 * removed by the office and is not added again.
 */
export function planReportNotes<T extends NoteLine>(notes: ReportNote[], lines: T[], written: ReportNote[]) {
  const lineOf = new Map<T, ReportNote>();
  const fresh: ReportNote[] = [];
  const record: ReportNote[] = [];
  const free = (test: (l: T) => boolean) => lines.find((l) => !lineOf.has(l) && test(l));
  for (const note of notes) {
    const last = written.find((w) => w.id === note.id);
    if (!last) {
      const line = free((l) => key(l.name) === key(note.name));
      if (line) lineOf.set(line, { id: note.id, name: line.name, description: line.description });
      else fresh.push(note);
      if (!line || same(line.description, note.description)) record.push(note);
      continue;
    }
    const line = free((l) => same(l.name, last.name) && same(l.description, last.description))
      ?? free((l) => same(l.name, last.name))
      ?? free((l) => !!last.description && same(l.description, last.description));
    if (!line) { record.push(last); continue; }
    const pick = (col: "name" | "description") => (same(line[col], last[col]) ? note[col] : line[col]);
    lineOf.set(line, { id: note.id, name: pick("name") ?? "", description: pick("description") });
    // Where the office's own words stay, keep the old record so they still read as changed.
    record.push({ id: note.id, name: same(line.name, last.name) ? note.name : last.name, description: same(line.description, last.description) ? note.description : last.description });
  }
  const kept = lines.flatMap((l) => {
    const text = lineOf.get(l);
    if (text) return [{ ...l, name: text.name, description: text.description }];
    if (l.groupName !== REPORT_AREA) return [l];
    // Labor and material lines are written fresh by the caller. A text line stays if the office priced or changed it.
    const untouched = !l.unitPrice && written.some((w) => same(w.name, l.name) && same(w.description, l.description));
    // The office may have given a priced text line another category.
    const isText = l.category === "other" || written.some((w) => same(w.name, l.name));
    return isText && !untouched ? [l] : [];
  });
  return { kept, fresh, record };
}
