/** Reads one page of any table on the All records page (see recordTables.ts):
 * only the rows on screen, and only the columns shown. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FinancialEngine } from "../financialEngine";
import type { ProjectFinancials, UUID } from "../types";
import { sumRows, type RawRow, type RecordColumn, type RecordFilter, type RecordQuery, type RecordTable, type RecordTableService } from "../recordTables";
import { readAll } from "./readAll";
import { searchTerm } from "./searchText";

/** Matching names looked up per search; keeps the request URL short. */
const NAME_MATCHES = 150;
/** Turning the page of a list sorted by profit reuses the figures this long. */
const FIGURES_FRESH_MS = 30_000;

export function createSupabaseRecordTableService(supabase: SupabaseClient, financialEngine: Pick<FinancialEngine, "getFinancialsForProjects">): RecordTableService {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the select is built at run time, so its row type is unknown
  type Query = any;

  const apply = (q: Query, filters: RecordFilter[]): Query =>
    filters.reduce((acc: Query, f) => ("or" in f ? acc.or(f.or) : acc.filter(f[0], f[1], f[2])), q);

  /** The filters a search becomes: the table's own text, or a matching name on a linked record. */
  async function searchFilter(companyId: UUID, table: RecordTable, raw: string): Promise<RecordFilter[]> {
    const term = searchTerm(raw);
    if (!term) return [];
    const matches = await Promise.all(
      table.searchNames.map(async ([column, from, name, embed]) => {
        let q: Query = supabase.from(from).select(embed ? `id,${embed}` : "id");
        q = q.eq("company_id", companyId).ilike(name, `*${term}*`).order("id").limit(NAME_MATCHES);
        const { data, error } = await q;
        if (error) throw new Error(`Failed to search ${table.noun[1]}: ${error.message}`);
        const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
        return ids.length ? [`${column}.in.(${ids.join(",")})`] : [];
      })
    );
    return [{ or: [...table.search.map((c) => `${c}.ilike.*${term}*`), ...matches.flat()].join(",") }];
  }

  const choiceOf = (table: RecordTable, query: RecordQuery) => table.choice?.options.find((o) => o.id === query.choice);

  function filtersOf(table: RecordTable, query: RecordQuery): RecordFilter[] {
    const out = [...table.where, ...(choiceOf(table, query)?.where ?? [])];
    if (!table.date) return out;
    const { column, time } = table.date;
    // A stored time is compared with the start of the person's own day.
    const dayStart = (day: string, plus = 0) => {
      const d = new Date(`${day}T00:00:00`);
      d.setDate(d.getDate() + plus);
      return d.toISOString();
    };
    if (query.from) out.push([column, "gte", time ? dayStart(query.from) : query.from]);
    if (query.to) out.push(time ? [column, "lt", dayStart(query.to, 1)] : [column, "lte", query.to]);
    return out;
  }

  /** The table with these columns, filtered. */
  function read(companyId: UUID, table: RecordTable, query: RecordQuery, fragments: string[], search: RecordFilter[], count: boolean): Query {
    const filters = [...filtersOf(table, query), ...search];
    // A function can only be filtered by columns it is asked to return.
    const filteredBy = table.isFunction
      ? [...filters.flatMap((f) => ("or" in f ? [] : [f[0]])), ...(search.length ? table.search : [])]
      : [];
    const select = [...new Set([...fragments, ...(choiceOf(table, query)?.select ?? []), ...filteredBy])].join(",");
    const options = count ? { count: "exact" as const } : {};
    let q: Query = table.isFunction
      ? supabase.rpc(table.from, { p_company_id: companyId, p_today: query.today }, { ...options, get: true }).select(select)
      : supabase.from(table.from).select(select, options).eq("company_id", companyId);
    if (select.includes("live_invoices:")) {
      q = q.is("live_invoices.deleted_at", null).not("live_invoices.lifecycle_status", "in", "(void,cancelled)");
    }
    return apply(q, filters);
  }

  const columnsOf = (table: RecordTable, query: RecordQuery) => table.columns.filter((c) => query.columns.includes(c.key));
  const toRow = (table: RecordTable, columns: RecordColumn[], raw: RawRow, figures?: ProjectFinancials) => ({
    id: raw.id as UUID,
    href: table.href?.(raw) ?? null,
    values: Object.fromEntries(columns.map((c) => [c.key, c.figure ? (figures ? c.figure(figures) : null) : c.value(raw)])),
  });

  let figuresCache: { key: string; at: number; figures: Promise<Map<UUID, ProjectFinancials>> } | null = null;
  /** The figures of every matching job, needed to sort by one of them. */
  function allFigures(companyId: UUID, table: RecordTable, query: RecordQuery, search: RecordFilter[]) {
    const key = JSON.stringify([companyId, query.search, query.choice, query.from, query.to]);
    if (figuresCache?.key === key && Date.now() - figuresCache.at < FIGURES_FRESH_MS) return figuresCache.figures;
    const figures = readAll<{ id: UUID }>(read(companyId, table, query, ["id"], search, false).order("id"), `Failed to load ${table.noun[1]}`).then((rows) =>
      financialEngine.getFinancialsForProjects(rows.map((r) => r.id))
    );
    const entry = { key, at: Date.now(), figures };
    figuresCache = entry;
    figures.catch(() => {
      if (figuresCache === entry) figuresCache = null;
    });
    return figures;
  }

  const listPage: RecordTableService["listPage"] = async (companyId, table, query) => {
    const columns = columnsOf(table, query);
    const sortColumn = table.columns.find((c) => c.key === query.sort.key) ?? table.columns[0];
    const fragments = [...table.base, ...columns.flatMap((c) => c.select), ...sortColumn.select];
    const search = await searchFilter(companyId, table, query.search);
    const start = (query.page - 1) * query.pageSize;
    const failed = `Failed to load ${table.noun[1]}`;

    if (sortColumn.figure) {
      const get = sortColumn.figure;
      const figures = await allFigures(companyId, table, query, search);
      const direction = query.sort.asc ? 1 : -1;
      const ordered = [...figures.keys()].sort((a, b) => {
        const x = get(figures.get(a)!), y = get(figures.get(b)!);
        // Jobs without the figure go last either way.
        if (x === null || y === null) return x === y ? a.localeCompare(b) : x === null ? 1 : -1;
        return (x - y) * direction || a.localeCompare(b);
      });
      const ids = ordered.slice(start, start + query.pageSize);
      const { data, error } = ids.length
        ? await (supabase.from(table.from).select([...new Set(fragments)].join(",")).in("id", ids) as Query)
        : { data: [], error: null };
      if (error) throw new Error(`${failed}: ${error.message}`);
      const byId = new Map((data as RawRow[]).map((r) => [r.id as UUID, r]));
      const all = [...figures].map(([id, f]) => toRow(table, columns.filter((c) => c.figure), { id }, f));
      return {
        rows: ids.flatMap((id) => (byId.has(id) ? [toRow(table, columns, byId.get(id)!, figures.get(id))] : [])),
        total: figures.size,
        sums: sumRows(columns, all),
      };
    }

    const { data, error, count } = await read(companyId, table, query, fragments, search, true)
      .order(sortColumn.sort ?? "id", { ascending: query.sort.asc, nullsFirst: false })
      .order("id", { ascending: true })
      .range(start, start + query.pageSize - 1);
    // Past the last page: the list shrank. The caller goes back to page 1.
    if (error?.code === "PGRST103") return { rows: [], total: 0, sums: null };
    if (error) throw new Error(`${failed}: ${error.message}`);
    const raw = (data ?? []) as RawRow[];
    const figures = columns.some((c) => c.figure) && raw.length ? await financialEngine.getFinancialsForProjects(raw.map((r) => r.id)) : undefined;
    return { rows: raw.map((r) => toRow(table, columns, r, figures?.get(r.id))), total: count ?? raw.length, sums: null };
  };

  const sum: RecordTableService["sum"] = async (companyId, table, query) => {
    const columns = columnsOf(table, query).filter((c) => c.sum);
    if (columns.length === 0 || columns.some((c) => c.figure)) return null;
    const search = await searchFilter(companyId, table, query.search);
    // Payments need their invoice to leave out deleted ones; nothing else needs `base`.
    const base = table.where.some((f) => !("or" in f) && f[0].includes(".")) ? table.base : ["id"];
    const rows = await readAll<RawRow>(
      read(companyId, table, query, [...base, ...columns.flatMap((c) => c.select)], search, false).order("id"),
      `Failed to total ${table.noun[1]}`
    );
    return sumRows(columns, rows.map((r) => toRow(table, columns, r)));
  };

  return { listPage, sum };
}
