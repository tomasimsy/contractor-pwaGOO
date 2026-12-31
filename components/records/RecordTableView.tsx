"use client";

/** One table of the All records page: search, filter, dates, sort, columns,
 * totals and pages. The database does the filtering, sorting and paging. */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Columns3, Search } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { ListPager, useDebouncedValue, usePageSize } from "@/components/ui/ListPager";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { useLatestRequest } from "@/lib/hooks/useLatestRequest";
import { businessDateOffset, businessDateString } from "@/lib/businessDate";
import { displayDate } from "@/lib/formatDate";
import { formatMoney } from "@/lib/format";
import { sumRows, type RecordColumn, type RecordPage, type RecordQuery, type RecordTable, type RecordValue } from "@/lib/services/recordTables";

const PERIODS = [
  ["all", "All dates"], ["month", "This month"], ["last-month", "Last month"],
  ["30", "Last 30 days"], ["year", "This year"], ["last-year", "Last year"],
] as const;
type Period = (typeof PERIODS)[number][0];

/** First and last day, both included; null = no limit. */
function periodDays(period: Period): { from: string | null; to: string | null } {
  const today = businessDateString();
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7));
  const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
  if (period === "month") return { from: day(year, month, 1), to: day(year, month + 1, 0) };
  if (period === "last-month") return { from: day(year, month - 1, 1), to: day(year, month, 0) };
  if (period === "30") return { from: businessDateOffset(-29), to: today };
  if (period === "year") return { from: `${year}-01-01`, to: `${year}-12-31` };
  if (period === "last-year") return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
  return { from: null, to: null };
}

const GOOD = new Set(["paid", "approved", "invoiced", "completed", "active", "in_progress", "reimbursed"]);
const BAD = new Set(["overdue", "unpaid", "rejected"]);
const WAITING = new Set(["sent", "viewed", "partially_paid", "pending", "submitted", "on_hold"]);
const statusTone = (v: string) => (GOOD.has(v) ? "text-success" : BAD.has(v) ? "text-danger" : WAITING.has(v) ? "text-warning" : "text-foreground");
const words = (v: string) => (v.charAt(0).toUpperCase() + v.slice(1)).replace(/_/g, " ");

const wholeDollars = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const isNumber = (c: RecordColumn) => c.kind === "money" || c.kind === "whole" || c.kind === "percent" || c.kind === "number";

function show(table: RecordTable, column: RecordColumn, value: RecordValue): string {
  if (value === null || value === "") return "—";
  if (column.kind === "money") return formatMoney(Number(value));
  if (column.kind === "whole") return wholeDollars(Number(value));
  if (column.kind === "percent") return `${Number(value).toFixed(0)}%`;
  if (column.kind === "number") return Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (column.kind === "date") return displayDate(String(value));
  // A status reads the same in the cell and in the filter.
  if (column.kind === "status") return table.choice?.options.find((o) => o.id === value)?.label ?? words(String(value));
  return String(value);
}

/** Pages already read, shown at once while they are read again. */
const seen = new Map<string, RecordPage>();
const SEEN_MAX = 40;
function remember(key: string, page: RecordPage) {
  seen.delete(key);
  seen.set(key, page);
  if (seen.size > SEEN_MAX) seen.delete(seen.keys().next().value!);
}

const columnsKey = (table: RecordTable) => `osr-records-columns:${table.id}`;
const usualColumns = (table: RecordTable) => table.columns.filter((c, i) => i === 0 || c.on).map((c) => c.key);
function savedColumns(table: RecordTable): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(columnsKey(table)) ?? "null");
    if (Array.isArray(saved)) return table.columns.filter((c, i) => i === 0 || saved.includes(c.key)).map((c) => c.key);
  } catch {
    // Unreadable or blocked storage: the usual columns.
  }
  return usualColumns(table);
}

const FIELD =
  "h-10 rounded-lg border border-input bg-background px-2 text-[13px] text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 sm:h-9";
/** The first column stays put while the rest scroll sideways, so its background can't be see-through. */
const PINNED = "sticky left-0 z-10 w-28 min-w-28 max-w-28 border-r border-border sm:w-auto sm:min-w-40 sm:max-w-64";
const HEAD_BG = "bg-[color-mix(in_srgb,var(--primary)_10%,var(--card))]";
const FOOT_BG = "bg-[color-mix(in_srgb,var(--muted)_60%,var(--card))]";

export function RecordTableView({ table }: { table: RecordTable }) {
  const { recordTableService } = useServices();
  const { profile } = useAuth();
  const companyId = profile?.companyId;
  const who = `${profile?.userId}|${companyId}`;

  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [choice, setChoice] = useState("");
  const [period, setPeriod] = useState<Period>("all");
  const [sort, setSort] = useState(table.defaultSort);
  const [columnKeys, setColumnKeys] = useState(() => savedColumns(table));
  const [picking, setPicking] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = usePageSize();

  // Any change to what is listed goes back to page 1.
  const listKey = JSON.stringify([search, choice, period, sort, pageSize]);
  const [prevListKey, setPrevListKey] = useState(listKey);
  if (prevListKey !== listKey) {
    setPrevListKey(listKey);
    if (page !== 1) setPage(1);
  }

  const { from, to } = periodDays(period);
  const query: RecordQuery = { columns: columnKeys, search, choice: choice || null, from, to, sort, page, pageSize, today: businessDateString() };
  const queryKey = JSON.stringify(query);
  const cacheKey = `${who}|${table.id}|${queryKey}`;

  // The page on screen. It stays while the next one loads.
  const [shown, setShown] = useState<{ key: string; data: RecordPage; columns: string[] } | null>(() => {
    const data = seen.get(cacheKey);
    return data ? { key: cacheKey, data, columns: columnKeys } : null;
  });
  const [error, setError] = useState<string | null>(null);
  const begin = useLatestRequest();

  const load = useCallback(async () => {
    if (!companyId) return;
    const isCurrent = begin();
    const q = JSON.parse(queryKey) as RecordQuery;
    const put = (data: RecordPage) => {
      remember(cacheKey, data);
      setShown({ key: cacheKey, data, columns: q.columns });
    };
    const known = seen.get(cacheKey);
    if (known) setShown({ key: cacheKey, data: known, columns: q.columns });
    setError(null);
    try {
      const data = await recordTableService.listPage(companyId, table, q);
      if (!isCurrent()) return;
      if (data.rows.length === 0 && q.page > 1) {
        setPage(1);
        return;
      }
      const columns = table.columns.filter((c) => q.columns.includes(c.key));
      if (!data.sums && data.total <= data.rows.length) data.sums = sumRows(columns, data.rows);
      // Until the new total is in, the last known one stays.
      put(data.sums ? data : { ...data, sums: known?.sums ?? null });
      if (data.sums) return;
      const sums = await recordTableService.sum(companyId, table, q);
      if (isCurrent() && sums) put({ ...data, sums });
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : "Couldn't load this table.");
    }
  }, [companyId, recordTableService, table, queryKey, cacheKey, begin]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  function pickColumns(keys: string[]) {
    setColumnKeys(table.columns.filter((c, i) => i === 0 || keys.includes(c.key)).map((c) => c.key));
    if (!keys.includes(sort.key)) setSort(table.defaultSort);
    try {
      localStorage.setItem(columnsKey(table), JSON.stringify(keys));
    } catch {
      // Not remembered; still applied now.
    }
  }
  function sortBy(c: RecordColumn) {
    // Names start at A; amounts and dates start with the largest or newest.
    setSort((s) => (s.key === c.key ? { key: c.key, asc: !s.asc } : { key: c.key, asc: c.kind === "text" || c.kind === "status" }));
  }

  const loading = shown?.key !== cacheKey && !error;
  const columns = table.columns.filter((c) => (shown?.columns ?? columnKeys).includes(c.key));
  const rows = shown?.data.rows ?? [];
  const total = shown?.data.total ?? 0;
  const filtered = !!search || !!choice || period !== "all";
  const totals = shown?.data.sums ?? null;
  // A job's money is only added up for every job when the list is sorted by it.
  const pageTotals = !totals && columns.some((c) => c.figure) ? sumRows(columns, rows) : null;
  const footer = totals ?? pageTotals;

  return (
    <div>
      <div className="mb-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <div className="col-span-2 flex gap-2 sm:contents">
        <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={`Search ${table.noun[1]}`}
            aria-label={`Search ${table.noun[1]}`}
            className={`${FIELD} w-full pl-8`}
          />
        </div>
        <button type="button" onClick={() => setPicking(true)} className={`${FIELD} inline-flex shrink-0 items-center sm:order-1 justify-center gap-1.5 px-3 font-medium hover:bg-muted`}>
          <Columns3 className="size-4" /> Columns
        </button>
        </div>
        {table.choice && (
          <select value={choice} onChange={(e) => setChoice(e.target.value)} aria-label="Filter" className={FIELD}>
            <option value="">{table.choice.label}</option>
            {table.choice.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        )}
        {table.date && (
          <select value={period} onChange={(e) => setPeriod(e.target.value as Period)} aria-label={`${table.date.label} date`} className={FIELD}>
            {PERIODS.map(([id, label]) => <option key={id} value={id}>{id === "all" ? label : `${table.date!.label}: ${label.toLowerCase()}`}</option>)}
          </select>
        )}
        {filtered && (
          <button
            type="button"
            onClick={() => { setSearchInput(""); setChoice(""); setPeriod("all"); }}
            className="col-span-2 h-9 text-[13px] text-muted-foreground hover:text-foreground sm:order-2 sm:px-1"
          >
            Clear filters
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="mb-3 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger">
          {error} <button type="button" onClick={load} className="font-semibold underline">Try again</button>
        </div>
      )}

      {!shown ? (
        !error && <div className="py-12 text-center text-[13px] text-muted-foreground">Loading…</div>
      ) : rows.length === 0 && !loading ? (
        <div className="py-12 text-center text-[13px] text-muted-foreground">{filtered ? `No ${table.noun[1]} match.` : `No ${table.noun[1]} yet.`}</div>
      ) : (
        <>
          <div aria-busy={loading} className={`overflow-x-auto overscroll-x-contain rounded-lg border border-border bg-card transition-opacity ${loading ? "opacity-60" : ""}`}>
            <table className="w-full border-separate border-spacing-0 text-left text-[13px]">
              <thead className="text-[11px] uppercase tracking-wide text-primary">
                <tr>
                  {columns.map((c, i) => {
                    const on = sort.key === c.key;
                    const Arrow = sort.asc ? ArrowUp : ArrowDown;
                    return (
                      <th
                        key={c.key}
                        aria-sort={on ? (sort.asc ? "ascending" : "descending") : undefined}
                        className={`whitespace-nowrap border-b border-border font-semibold ${HEAD_BG} ${i === 0 ? PINNED : ""} ${isNumber(c) ? "text-right" : ""}`}
                      >
                        {c.sort || c.figure ? (
                          <button type="button" onClick={() => sortBy(c)} className={`inline-flex h-10 w-full items-center gap-1 px-2 uppercase hover:underline sm:h-9 sm:px-3 ${isNumber(c) ? "justify-end" : ""}`}>
                            {c.label}{on && <Arrow className="size-3 shrink-0" />}
                          </button>
                        ) : (
                          <span className="px-2 sm:px-3">{c.label}</span>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="group">
                    {columns.map((c, i) => {
                      const value = row.values[c.key];
                      const label = show(table, c, value);
                      if (i === 0) {
                        return (
                          <td key={c.key} className={`border-b border-border bg-card px-2 py-2.5 sm:px-3 font-medium group-hover:bg-muted ${PINNED}`}>
                            {row.href ? (
                              <Link href={row.href} title={label} className="line-clamp-2 break-words text-foreground hover:text-primary hover:underline">{label}</Link>
                            ) : (
                              <span title={label} className="line-clamp-2 break-words">{label}</span>
                            )}
                          </td>
                        );
                      }
                      const tone =
                        value === null ? "text-muted-foreground"
                        : isNumber(c) ? (Number(value) < 0 ? "text-danger" : Number(value) === 0 ? "text-muted-foreground" : "text-foreground")
                        : c.kind === "status" ? statusTone(String(value))
                        : "text-muted-foreground";
                      return (
                        <td
                          key={c.key}
                          title={c.kind === "text" && value !== null ? label : undefined}
                          className={`max-w-56 truncate whitespace-nowrap border-b border-border px-2 py-2.5 sm:px-3 group-hover:bg-muted ${tone} ${isNumber(c) ? "text-right tabular-nums" : ""} ${c.key === "profit" ? "font-semibold" : ""}`}
                        >
                          {label}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              {footer && Object.keys(footer).length > 0 && (
                <tfoot className="font-semibold text-foreground">
                  <tr>
                    {columns.map((c, i) => (
                      <td key={c.key} className={`whitespace-nowrap px-2 py-2.5 sm:px-3 ${FOOT_BG} ${i === 0 ? PINNED : ""} ${isNumber(c) ? "text-right tabular-nums" : ""} ${footer[c.key] < 0 ? "text-danger" : ""}`}>
                        {i === 0 ? (pageTotals ? "This page" : "Total") : c.key in footer ? show(table, c, footer[c.key]) : ""}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <ListPager page={page} pageSize={pageSize} total={total} onPage={setPage} />
          {pageTotals && total > rows.length && (
            <p className="mt-2 text-[12px] text-muted-foreground">To total all {total} {table.noun[1]}, tap a money heading such as Profit.</p>
          )}
        </>
      )}

      <Modal open={picking} onClose={() => setPicking(false)} title={`Columns: ${table.label}`}>
        <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">
          {table.columns.map((c, i) => (
            <label key={c.key} className="flex min-h-11 items-center gap-2.5 text-[14px] text-foreground">
              <input
                type="checkbox"
                className="size-4 accent-[var(--primary)]"
                checked={i === 0 || columnKeys.includes(c.key)}
                disabled={i === 0}
                onChange={(e) => pickColumns(e.target.checked ? [...columnKeys, c.key] : columnKeys.filter((k) => k !== c.key))}
              />
              {c.label}
            </label>
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between border-t border-border pt-4">
          <button type="button" onClick={() => pickColumns(usualColumns(table))} className="h-11 text-[13px] text-muted-foreground hover:text-foreground">Reset</button>
          <button type="button" onClick={() => setPicking(false)} className="h-11 rounded-lg bg-primary px-5 text-[14px] font-medium text-primary-foreground hover:bg-primary/90">Done</button>
        </div>
      </Modal>
    </div>
  );
}
