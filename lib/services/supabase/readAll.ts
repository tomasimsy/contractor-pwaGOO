/**
 * Supabase returns at most 1,000 rows per request and says nothing when it
 * leaves some out. A whole-company list, or anything added up into a total,
 * has to go through here so no row is missed.
 *
 * The query must end in an order that never ties (add `.order("id")` last),
 * or a row could sit on two pages or on none.
 */
const PAGE = 1000;

/** Most ids to put in one `.in(...)`, which keeps the URL short enough. */
const ID_BATCH = 150;

interface PagedQuery {
  range(from: number, to: number): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export async function readAll<Row>(query: PagedQuery, failed: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query.range(from, from + PAGE - 1);
    if (error) throw new Error(`${failed}: ${error.message}`);
    const page = (data ?? []) as Row[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  if (rows.length <= PAGE) return rows;
  // A row added while the pages were read pushes the rest down by one, so the
  // last row of a page can come again at the top of the next.
  const seen = new Set<unknown>();
  return rows.filter((row) => {
    const id = (row as { id?: unknown }).id;
    return id === undefined || (!seen.has(id) && seen.add(id));
  });
}

/** Every row for a long list of ids, a batch of ids per request. */
export async function readAllByIds<Row>(ids: string[], query: (ids: string[]) => PagedQuery, failed: string): Promise<Row[]> {
  const batches = Array.from({ length: Math.ceil(ids.length / ID_BATCH) }, (_, i) => ids.slice(i * ID_BATCH, (i + 1) * ID_BATCH));
  return (await Promise.all(batches.map((batch) => readAll<Row>(query(batch), failed)))).flat();
}
