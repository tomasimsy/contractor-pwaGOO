/**
 * The field sheet's shorthand: one line per thing, parsed into a tally.
 *
 *   m 145          materials, $145
 *   2 i @ 75       2 items at $75 each
 *   1 i = 150      items, $150 total
 *   2 15882        2 of catalog SKU 15882 at its sell price
 *   labor 6        6 labor hours (per tech); "labor 6 @ 65" also sets $65/hr
 *   travel 1.5     1.5 travel hours; "travel 1.5 @ 55" also sets the rate
 *                  These override Rates & hours. Several lines add up hours;
 *                  the last rate wins. Full words on purpose: the crew's
 *                  copy of the sheet drops lines starting labor/travel, so
 *                  rates never reach crew (field_job_sheets SQL).
 *   Defect: ...    defect / fix pair (text)
 *   Fix: ...
 *   Travel / Labor / Materials: / Total: lines are skipped, so a pasted
 *   summary doesn't count twice. Anything else is a note.
 *
 * Numbers accept "$" and thousands commas ("$1,200", "2.5").
 */

export type LineTag = "" | "MAT" | "ITEM" | "SKU" | "LAB" | "TRV" | "PAIR" | "NOTE" | "SKIP" | "?";

export interface Rates {
  techs: number;
  laborRate: number;
  laborHours: number;
  travelRate: number;
  travelHours: number;
}

export const DEFAULT_RATE = 55;

export function defaultRates(crewSize: number): Rates {
  return { techs: Math.max(1, crewSize || 1), laborRate: DEFAULT_RATE, laborHours: 0, travelRate: DEFAULT_RATE, travelHours: 0 };
}

export interface SheetEntry {
  kind: "MAT" | "ITEM" | "SKU";
  quantity: number;
  /** Per unit for ITEM / SKU; the whole amount for MAT and "1 i = 150". */
  price: number;
  /** Set for "1 i = 150": price is the total of all items, not each. */
  lump?: boolean;
  sku?: string;
}

export interface ParsedSheet {
  tags: LineTag[];
  notes: string[];
  materials: number;
  items: number;
  unknownSkus: string[];
  /** Each money line in order, so the office estimate can get one line per entry. */
  entries: SheetEntry[];
  /** From labor / travel lines; null = not given, keep Rates & hours. */
  laborHours: number | null;
  laborRate: number | null;
  travelHours: number | null;
  travelRate: number | null;
}

export interface Tally {
  materials: number;
  labor: number;
  travel: number;
  total: number;
}

/**
 * The owner's saved wording. Edit here to change what the defect screen offers.
 * `fix` is for work already done (Service: "Corrected"); `recommend` is the
 * same repair not done yet (Field bid / Inspection: "Recommended repair").
 * `words` are extra things an agent might type that aren't in the text.
 */
export const DEFECT_PAIRS: Array<{ label: string; defect: string; fix: string; recommend: string; words: string }> = [
  { label: "Pipe boot defect", defect: "Defect: Cracked or missing pipe boot flashing.", fix: "Fix: Installed new pipe boot flashing and sealed collar.", recommend: "Install new pipe boot flashing and seal collar.", words: "vent jack" },
  { label: "Lifted shingles", defect: "Defect: Shingles are lifted and no longer sealed flat to the roof. Lifted shingles can let wind-driven rain get underneath and can tear or blow off in high wind. Left unrepaired, this can lead to leaks and damage to the decking below.", fix: "Fix: Re-secured lifted shingles and sealed them down with roofing cement.", recommend: "Re-secure lifted shingles and seal them down with roofing cement. Replace any that are creased or torn.", words: "loose raised unsealed blown lifting shingle" },
  { label: "Exposed fasteners", defect: "Defect: Backing-out / exposed ridge cap fasteners.", fix: "Fix: Reseated fasteners and sealed heads with elastomeric sealant.", recommend: "Reseat fasteners and seal heads with elastomeric sealant.", words: "nail nails screw screws pop" },
  { label: "Soft decking", defect: "Defect: Localized soft/damaged roof decking.", fix: "Fix: Cut out compromised section, installed new sheathing, and tied in underlayment.", recommend: "Cut out compromised section, install new sheathing, and tie in underlayment.", words: "rot rotted rotten plywood osb wood spongy" },
  { label: "Membrane puncture", defect: "Defect: Physical puncture/tear in roofing membrane.", fix: "Fix: Applied appropriate membrane patch set in approved adhesive and sealed edges.", recommend: "Apply appropriate membrane patch set in approved adhesive and seal edges.", words: "hole tpo epdm" },
  { label: "Seam separation", defect: "Defect: Failed or unsealed lap seams allowing moisture entry.", fix: "Fix: Cleaned seam area, applied fresh membrane primer, and heat-welded new seam seal.", recommend: "Clean seam area, apply fresh membrane primer, and heat-weld new seam seal.", words: "open tpo" },
  { label: "Clogged roof drain", defect: "Defect: Debris blocking roof drain strainer and restricting drainage.", fix: "Fix: Cleared debris from drain basket, flushed downspout, and verified free flow.", recommend: "Clear debris from drain basket, flush downspout, and verify free flow.", words: "blocked leaves" },
  { label: "Standing water", defect: "Defect: Ponding water due to localized low spots or poor drainage.", fix: "Fix: Installed tapered insulation crickets to redirect water flow toward active drains.", recommend: "Install tapered insulation crickets to redirect water flow toward active drains.", words: "puddle pond" },
];

export interface SavedWording {
  title: string;
  found: string;
  corrected: string;
  recommended: string;
}

/** The saved wording as the defect screen's boxes hold it (no "Defect:" / "Fix:" prefix). Ships in the app, so it needs no signal. */
export const SAVED_WORDING: SavedWording[] = DEFECT_PAIRS.map((p) => ({
  title: p.label,
  found: p.defect.replace(/^Defect:\s*/, ""),
  corrected: p.fix.replace(/^Fix:\s*/, ""),
  recommended: p.recommend,
}));

const SEARCH = DEFECT_PAIRS.map((p) => `${p.label} ${p.defect.slice(8)} ${p.words}`.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));

/** Best matches first. A typed word counts when a word in the wording starts with it ("boot", "fasten"). */
export function matchSavedWording(typed: string, limit = 3): SavedWording[] {
  const words = typed.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !COMMON.has(w));
  if (!words.length) return [];
  return SAVED_WORDING.map((w, i) => ({ w, score: words.filter((t) => SEARCH[i].some((s) => s.startsWith(t))).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.w);
}

/** Words that sit in most roof notes, so they say nothing about which defect it is. */
const COMMON = new Set(["the", "and", "roof", "roofing", "defect", "with", "from", "due", "for"]);

const NUM = String.raw`\$?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)`;
const RE_MAT = new RegExp(String.raw`^m\s+${NUM}$`, "i");
const RE_EACH = new RegExp(String.raw`^${NUM}\s*i\s*@\s*${NUM}$`, "i");
const RE_TOTAL = new RegExp(String.raw`^${NUM}\s*i\s*=\s*${NUM}$`, "i");
const RE_SKU = new RegExp(String.raw`^${NUM}\s+([a-z0-9_-]+)$`, "i");
const RE_HOURS = new RegExp(String.raw`^(labor|travel)\s+${NUM}\s*(?:h|hr|hrs|hours?)?(?:\s*@\s*${NUM}(?:\s*/\s*h(?:r|our)?)?)?$`, "i");
const RE_SKIP = /^(travel\b|labor\b|materials:|total:|total estimate:|scope & repairs$)/i;

export function num(s: string): number {
  return parseFloat(s.replace(/[$,\s]/g, "")) || 0;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function parseSheet(text: string, lookup: (sku: string) => { price: number } | null): ParsedSheet {
  const out: ParsedSheet = { tags: [], notes: [], materials: 0, items: 0, unknownSkus: [], entries: [], laborHours: null, laborRate: null, travelHours: null, travelRate: null };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      out.tags.push("");
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = line.match(RE_HOURS))) {
      const labor = m[1].toLowerCase() === "labor";
      const hours = num(m[2]);
      if (labor) out.laborHours = round2((out.laborHours ?? 0) + hours);
      else out.travelHours = round2((out.travelHours ?? 0) + hours);
      if (m[3] !== undefined) {
        if (labor) out.laborRate = num(m[3]);
        else out.travelRate = num(m[3]);
      }
      out.tags.push(labor ? "LAB" : "TRV");
      continue;
    }
    if (RE_SKIP.test(line)) {
      out.tags.push("SKIP");
      continue;
    }
    if ((m = line.match(RE_MAT))) {
      out.materials += num(m[1]);
      out.entries.push({ kind: "MAT", quantity: 1, price: num(m[1]) });
      out.tags.push("MAT");
      continue;
    }
    if ((m = line.match(RE_EACH))) {
      out.items += num(m[1]) * num(m[2]);
      out.entries.push({ kind: "ITEM", quantity: num(m[1]), price: num(m[2]) });
      out.tags.push("ITEM");
      continue;
    }
    if ((m = line.match(RE_TOTAL))) {
      out.items += num(m[2]);
      out.entries.push({ kind: "ITEM", quantity: num(m[1]), price: num(m[2]), lump: true });
      out.tags.push("ITEM");
      continue;
    }
    if ((m = line.match(RE_SKU))) {
      const item = lookup(m[2]);
      if (item) {
        out.items += num(m[1]) * item.price;
        out.entries.push({ kind: "SKU", quantity: num(m[1]), price: item.price, sku: m[2] });
        out.tags.push("SKU");
        continue;
      }
      // Looks like "qty code" but the code isn't in the catalog: flag it
      // instead of silently treating it as a note.
      if (/\d/.test(m[2])) {
        out.unknownSkus.push(m[2]);
        out.tags.push("?");
        continue;
      }
    }
    out.notes.push(line);
    out.tags.push(/^(defect:|fix:)/i.test(line) ? "PAIR" : "NOTE");
  }
  out.materials = round2(out.materials);
  out.items = round2(out.items);
  return out;
}

/** Rates & hours with any labor / travel lines from the sheet applied on top. */
export function sheetRates(p: ParsedSheet, r: Rates): Rates {
  return {
    techs: r.techs,
    laborHours: p.laborHours ?? r.laborHours,
    laborRate: p.laborRate ?? r.laborRate,
    travelHours: p.travelHours ?? r.travelHours,
    travelRate: p.travelRate ?? r.travelRate,
  };
}

export function tally(p: ParsedSheet, r: Rates): Tally {
  const techs = Math.max(1, r.techs || 1);
  const materials = round2(p.materials + p.items);
  const labor = round2(techs * (r.laborHours || 0) * (r.laborRate || 0));
  const travel = round2(techs * (r.travelHours || 0) * (r.travelRate || 0));
  return { materials, labor, travel, total: round2(materials + labor + travel) };
}

export function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function rate(n: number): string {
  return Number.isInteger(n) ? `$${n}` : money(n);
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** "2 Techs x 6 Hrs x $65": how labor and travel read everywhere the office sees them. */
export function hoursLine(techs: number, hours: number, r: number): string {
  const t = Math.max(1, techs || 1);
  return `${t} ${plural(t, "Tech", "Techs")} x ${hours} ${plural(hours, "Hr", "Hrs")} x ${rate(r)}`;
}

/** The text Copy Summary puts on the clipboard. */
export function summaryText(p: ParsedSheet, r: Rates, t: Tally): string {
  const techs = Math.max(1, r.techs || 1);
  return [
    p.notes.length ? `Scope & Repairs\n${p.notes.join("\n")}` : "",
    `Materials: ${money(t.materials)}`,
    `Labor: ${hoursLine(techs, r.laborHours, r.laborRate)} = ${money(t.labor)}`,
    `Travel: ${hoursLine(techs, r.travelHours, r.travelRate)} = ${money(t.travel)}`,
    `Total: ${money(t.total)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Crew version: scope text only, no dollars. */
export function scopeText(p: ParsedSheet): string {
  return p.notes.length ? `Scope & Repairs\n${p.notes.join("\n")}` : "";
}

/** Insert a defect/fix pair at the cursor, on its own lines. Returns the new text and cursor. */
export function insertPair(text: string, cursor: number, pair: { defect: string; fix: string }): { text: string; cursor: number } {
  const at = Math.max(0, Math.min(cursor, text.length));
  // Move to the end of the current line so a pair never splits a line.
  const eol = text.indexOf("\n", at);
  const pos = eol === -1 ? text.length : eol;
  const before = text.slice(0, pos);
  const after = text.slice(pos);
  const lead = before.length && !before.endsWith("\n") ? "\n" : "";
  const block = `${lead}${pair.defect}\n${pair.fix}`;
  const tail = after.startsWith("\n") ? after : `\n${after}`;
  return { text: before + block + tail, cursor: before.length + block.length };
}

export function parseRates(raw: unknown, crewSize: number): Rates {
  const d = defaultRates(crewSize);
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, unknown>;
  const pick = (k: keyof Rates) => (typeof r[k] === "number" && Number.isFinite(r[k]) ? (r[k] as number) : d[k]);
  return { techs: pick("techs"), laborRate: pick("laborRate"), laborHours: pick("laborHours"), travelRate: pick("travelRate"), travelHours: pick("travelHours") };
}
