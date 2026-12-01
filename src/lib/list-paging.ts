/**
 * Server-side list paging shared by the dashboard tables.
 * Search / filter / sort happen on the server; the browser only gets one page.
 */
import { z } from "zod";

export const LIST_PAGE_SIZES = [10, 20, 50, 100] as const;
export const MAX_LIST_PAGE_SIZE = 100;
/** Rows we will scan per table before we flag the result as truncated (never silent). */
export const LIST_SCAN_CAP = 5000;
/** PostgREST answers at most db-max-rows (1000 in dev) per request, so scan in chunks. */
export const LIST_SCAN_CHUNK = 1000;
/** Export ("all filtered rows") cap. */
export const LIST_EXPORT_CAP = 5000;

export const listPageInput = {
  page: z.number().int().min(0).default(0),
  pageSize: z.number().int().min(1).max(MAX_LIST_PAGE_SIZE).default(10),
  search: z.string().max(200).optional(),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
  /** Return every filtered row (capped) instead of one page — for export. */
  all: z.boolean().optional(),
};

export type ListPage<T> = {
  rows: T[];
  /** Total rows matching the filters (exact over the scanned set). */
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** True when the scan hit LIST_SCAN_CAP — the UI must say so instead of hiding rows. */
  truncated: boolean;
};

export function paginateRows<T>(
  rows: T[],
  page: number,
  pageSize: number,
  opts: { all?: boolean; truncated?: boolean } = {},
): ListPage<T> {
  const total = rows.length;
  if (opts.all) {
    return {
      rows: rows.slice(0, LIST_EXPORT_CAP),
      total,
      page: 0,
      pageSize: Math.min(total, LIST_EXPORT_CAP),
      pageCount: 1,
      truncated: !!opts.truncated || total > LIST_EXPORT_CAP,
    };
  }
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  return {
    rows: rows.slice(safePage * pageSize, (safePage + 1) * pageSize),
    total,
    page: safePage,
    pageSize,
    pageCount,
    truncated: !!opts.truncated,
  };
}

export function compareSortValues(
  va: string | number,
  vb: string | number,
  dir: "asc" | "desc",
): number {
  const cmp =
    typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
  return dir === "asc" ? cmp : -cmp;
}

export function normalizeSearch(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase();
}

/** Escape a user term for a PostgREST `ilike` pattern inside an `or=(...)` filter. */
export function ilikeTerm(raw: string): string {
  const cleaned = raw
    .trim()
    .slice(0, 200)
    // PostgREST or=() separators / grouping and LIKE wildcards.
    .replace(/[,()*%_\\:"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? `*${cleaned}*` : "";
}

/**
 * Read every row of a PostgREST query in LIST_SCAN_CHUNK slices, up to `cap`.
 * `make` must build a fresh, ordered query each call (builders are single-use).
 */
export async function scanAll<T>(
  make: () => { range: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }> },
  cap: number = LIST_SCAN_CAP,
): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let from = 0; from < cap; from += LIST_SCAN_CHUNK) {
    const to = Math.min(from + LIST_SCAN_CHUNK, cap) - 1;
    const { data, error } = await make().range(from, to);
    if (error) throw new Error(error.message);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < to - from + 1) return { rows, truncated: false };
  }
  // Hit the cap: probe one more row to know whether anything was left out.
  const { data } = await make().range(cap, cap);
  return { rows, truncated: (data ?? []).length > 0 };
}

/** Split a long id list so `.in()` filters stay well under URL limits. */
export function chunkIds<T>(ids: T[], size = 150): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}
