/**
 * Tiny in-memory stand-in for the PostgREST query builder (select / update with eq, neq, is, not,
 * lte, order, limit, maybeSingle). Enough for the follow-up queue lifecycle tests.
 * `missingColumns` makes any statement touching one of them fail with 42703 like a DB without the migration.
 */
export type Row = Record<string, unknown>;

export function fakePostgrest(tables: Record<string, Row[]>, opts: { missingColumns?: Record<string, string[]> } = {}) {
  const writes: Array<{ table: string; patch: Row; id: unknown }> = [];
  const from = (table: string) => {
    const rows = tables[table] ?? (tables[table] = []);
    let mode: "select" | "update" = "select";
    let patch: Row = {};
    let cols: string[] = [];
    let returning = false;
    const preds: Array<(r: Row) => boolean> = [];
    let orderBy: { col: string; asc: boolean } | null = null;
    let max = Infinity;
    let single = false;

    const missing = () => {
      const bad = opts.missingColumns?.[table] ?? [];
      const touched = [...cols, ...Object.keys(patch)];
      const hit = bad.find((b) => touched.includes(b));
      return hit ? { code: "42703", message: `column ${table}.${hit} does not exist` } : null;
    };
    const cmp = (a: unknown, b: unknown) => (a === b ? 0 : String(a) < String(b) ? -1 : 1);

    const run = () => {
      const err = missing();
      if (err) return { data: null, error: err };
      let hit = rows.filter((r) => preds.every((p) => p(r)));
      if (orderBy) {
        const { col, asc } = orderBy;
        hit = [...hit].sort((x, y) => (asc ? 1 : -1) * cmp(x[col], y[col]));
      }
      hit = hit.slice(0, max);
      if (mode === "update") {
        for (const r of hit) {
          Object.assign(r, patch);
          writes.push({ table, patch: { ...patch }, id: r.id });
        }
        return { data: returning ? hit.map((r) => ({ ...r })) : null, error: null };
      }
      const pick = (r: Row) => (cols.length ? Object.fromEntries(cols.map((c) => [c, r[c] ?? null])) : { ...r });
      const data = hit.map(pick);
      return { data: single ? (data[0] ?? null) : data, error: null };
    };

    const chain: Record<string, unknown> = {
      select: (c?: string) => {
        if (mode === "update") returning = true;
        else cols = c ? c.split(",").map((x) => x.trim().replace(/^"|"$/g, "")) : [];
        return chain;
      },
      update: (p: Row) => ((mode = "update"), (patch = p), chain),
      eq: (k: string, v: unknown) => (preds.push((r) => r[k] === v), chain),
      neq: (k: string, v: unknown) => (preds.push((r) => r[k] !== null && r[k] !== v), chain),
      is: (k: string, v: null) => (preds.push((r) => (r[k] ?? null) === v), chain),
      not: (k: string, op: string, v: unknown) => {
        if (op === "is") preds.push((r) => (r[k] ?? null) !== v);
        return chain;
      },
      lte: (k: string, v: string) => (preds.push((r) => r[k] != null && Date.parse(String(r[k])) <= Date.parse(v)), chain),
      order: (col: string, o?: { ascending?: boolean }) => ((orderBy = { col, asc: o?.ascending !== false }), chain),
      limit: (n: number) => ((max = n), chain),
      maybeSingle: () => ((single = true), chain),
      single: () => ((single = true), chain),
      then: (res: (v: unknown) => unknown) => res(run()),
    };
    return chain;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { db: { from } as { from: (t: string) => any }, tables, writes };
}
