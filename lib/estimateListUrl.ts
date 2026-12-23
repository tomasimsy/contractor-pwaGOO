/**
 * The Estimates list keeps its tab, filters, sort, search, page and open
 * estimate in the URL, so Back, a refresh and a shared link all return to the
 * same view. Defaults are left out to keep the address short.
 */
export const ESTIMATE_TABS = ["open", "draft", "sent", "signed", "done", "inactive", "field"] as const;
export type EstimateTab = (typeof ESTIMATE_TABS)[number];
/** Filters the list no longer has, in saved links. */
const OLD_TABS: Record<string, EstimateTab> = { all: "open", closed_out: "inactive", invoiced: "done", rejected: "done", archived: "done" };
export const ESTIMATE_SORTS = ["createdAt", "updatedAt", "total", "estimateNumber"] as const;
export type EstimateSort = (typeof ESTIMATE_SORTS)[number];
export const ESTIMATE_TYPES = ["all", "standard", "roofing"] as const;
export type EstimateTypeFilter = (typeof ESTIMATE_TYPES)[number];

export interface EstimateListView {
  tab: EstimateTab;
  type: EstimateTypeFilter;
  sort: EstimateSort;
  q: string;
  page: number;
  /** The estimate shown in the drawer. */
  open: string | null;
}

function oneOf<T extends string>(allowed: readonly T[], value: string | null): T {
  return allowed.includes(value as T) ? (value as T) : allowed[0];
}

export function readListView(params: URLSearchParams): EstimateListView {
  const page = Number(params.get("page"));
  return {
    tab: OLD_TABS[params.get("tab") ?? ""] ?? oneOf(ESTIMATE_TABS, params.get("tab")),
    type: oneOf(ESTIMATE_TYPES, params.get("type")),
    sort: oneOf(ESTIMATE_SORTS, params.get("sort")),
    q: (params.get("q") ?? "").trim(),
    page: Number.isInteger(page) && page > 1 ? page : 1,
    open: params.get("open") || null,
  };
}

/** The query string for a view, without the "?". Empty for the plain list. */
export function writeListView(view: EstimateListView): string {
  const params = new URLSearchParams();
  if (view.tab !== "open") params.set("tab", view.tab);
  if (view.type !== "all") params.set("type", view.type);
  if (view.sort !== "createdAt") params.set("sort", view.sort);
  if (view.q) params.set("q", view.q);
  if (view.page > 1) params.set("page", String(view.page));
  if (view.open) params.set("open", view.open);
  return params.toString();
}

export function listHref(query: string): string {
  return query ? `/estimates?${query}` : "/estimates";
}

/** Roofing estimates open in the roofing editor, standard ones in the standard editor. */
export function estimateHref(estimate: { id: string; estimateType?: string | null }): string {
  return `${estimate.estimateType === "roofing" ? "/estimates-roof" : "/estimates"}/${estimate.id}`;
}

/** The list as it was when someone left it for an estimate's full page. */
export interface LeftList {
  estimateId: string;
  query: string;
  scrollY: number;
}

const LEFT_KEY = "estimates-list-left";

export function rememberLeftList(left: LeftList): void {
  try {
    sessionStorage.setItem(LEFT_KEY, JSON.stringify(left));
  } catch { /* storage blocked: the list opens at the top */ }
}

function readLeftList(): LeftList | null {
  try {
    return JSON.parse(sessionStorage.getItem(LEFT_KEY) ?? "null") as LeftList | null;
  } catch {
    return null;
  }
}

/** The list this estimate was opened from, or null when it was opened elsewhere. */
export function leftListFor(estimateId: string): LeftList | null {
  const left = readLeftList();
  return left?.estimateId === estimateId ? left : null;
}

/** Where the list was scrolled to, once: null unless this is the view that was left. */
export function takeScrollFor(query: string): number | null {
  const left = readLeftList();
  if (!left || left.query !== query) return null;
  try {
    sessionStorage.removeItem(LEFT_KEY);
  } catch { /* storage blocked */ }
  return left.scrollY;
}
