"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * Excel-style column resizing for a plain <table>.
 *
 * - Drag the right edge of any header cell to resize that column.
 * - Header and body stay in sync because it is one table (table-layout: fixed
 *   is switched on only once the user has resized something).
 * - Widths persist per table in localStorage (`sm:col-widths:<tableId>`).
 * - Columns are keyed by `data-col` on the <th> (falls back to header text).
 *   Put `data-col-fixed` on a <th> to give it no handle (e.g. a gear column).
 */

export const COLUMN_MIN_WIDTH = 60;
export const COLUMN_DEFAULT_WIDTH = 160;
const STORAGE_PREFIX = "sm:col-widths:";
const STYLE_ID = "sm-col-resize-style";

export type ColumnWidths = Record<string, number>;

export function columnWidthsStorageKey(tableId: string): string {
  return `${STORAGE_PREFIX}${tableId}`;
}

/**
 * Parse stored widths; drops junk. Not clamped here: fixed columns (checkbox,
 * gear) may be narrower than the min; applyWidths clamps resizable ones.
 */
export function parseColumnWidths(raw: string | null): ColumnWidths {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: ColumnWidths = {};
    for (const [k, w] of Object.entries(v as Record<string, unknown>)) {
      if (typeof w === "number" && Number.isFinite(w) && w > 0) out[k] = Math.round(w);
    }
    return out;
  } catch {
    return {};
  }
}

export function clampColumnWidth(w: number, minWidth = COLUMN_MIN_WIDTH, maxWidth = 1200): number {
  return Math.min(maxWidth, Math.max(minWidth, Math.round(w)));
}

function headCells(table: HTMLTableElement | null): HTMLTableCellElement[] {
  const row = table?.tHead?.rows[0];
  return row ? Array.from(row.cells) : [];
}

export function headKey(th: HTMLTableCellElement, index: number): string {
  return th.dataset.col || (th.textContent ?? "").trim() || `#${index}`;
}

function ensureStyle() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = STYLE_ID;
  el.textContent =
    "table[data-col-sized] > tbody > tr > td, table[data-col-sized] > thead > tr > th { overflow: hidden; text-overflow: ellipsis; }" +
    "[data-col-resize] { position: absolute; top: 0; right: 0; z-index: 30; height: 100%; width: 7px; cursor: col-resize; touch-action: none; user-select: none; }" +
    "[data-col-resize]::after { content: ''; position: absolute; top: 25%; bottom: 25%; right: 2px; width: 1px; background: hsl(var(--border)); }" +
    "[data-col-resize]:hover::after, [data-col-resize][data-active]::after { top: 0; bottom: 0; width: 3px; right: 1px; background: hsl(var(--primary) / 0.6); }" +
    "body[data-col-resizing] { cursor: col-resize !important; user-select: none !important; }";
  document.head.appendChild(el);
}

function applyWidths(table: HTMLTableElement, widths: ColumnWidths, minWidth: number) {
  const ths = headCells(table);
  ths.forEach((th) => {
    if (!th.hasAttribute("data-col-fixed") && !th.querySelector(":scope > [data-col-resize]")) {
      if (getComputedStyle(th).position === "static") th.style.position = "relative";
      const h = document.createElement("div");
      h.setAttribute("data-col-resize", "");
      h.setAttribute("aria-hidden", "true");
      h.title = "Drag to resize column";
      th.appendChild(h);
    }
  });

  if (!Object.keys(widths).length) {
    if (table.hasAttribute("data-col-sized")) {
      table.removeAttribute("data-col-sized");
      table.style.tableLayout = "";
      table.style.width = "";
      for (const th of ths) {
        th.style.width = "";
        th.style.minWidth = "";
        th.style.maxWidth = "";
      }
    }
    return;
  }

  let total = 0;
  ths.forEach((th, i) => {
    const w = widths[headKey(th, i)] ?? COLUMN_DEFAULT_WIDTH;
    const px = `${Math.max(th.hasAttribute("data-col-fixed") ? 0 : minWidth, w)}px`;
    th.style.width = px;
    th.style.minWidth = px;
    th.style.maxWidth = px;
    total += parseFloat(px);
  });
  table.setAttribute("data-col-sized", "");
  table.style.tableLayout = "fixed";
  table.style.width = `${total}px`;
}

export function useColumnResize(
  tableRef: RefObject<HTMLTableElement | null>,
  tableId: string,
  { minWidth = COLUMN_MIN_WIDTH }: { minWidth?: number } = {},
) {
  const storageKey = columnWidthsStorageKey(tableId);
  const [widths, setWidths] = useState<ColumnWidths>({});
  const widthsRef = useRef(widths);
  widthsRef.current = widths;

  useEffect(() => {
    ensureStyle();
    try {
      setWidths(parseColumnWidths(window.localStorage.getItem(storageKey)));
    } catch {
      setWidths({});
    }
  }, [storageKey]);

  // Re-apply on every render: rows/columns may have re-rendered.
  useLayoutEffect(() => {
    if (tableRef.current) applyWidths(tableRef.current, widths, minWidth);
  });

  useEffect(() => {
    // Listen on document: the table may mount after this hook (loading/empty states).
    const onDown = (e: PointerEvent) => {
      const table = tableRef.current;
      const handle = (e.target as HTMLElement | null)?.closest?.("[data-col-resize]") as HTMLElement | null;
      if (!table || !handle || !table.contains(handle)) return;
      const th = handle.parentElement as HTMLTableCellElement | null;
      if (!th) return;
      e.preventDefault();
      e.stopPropagation();
      const ths = headCells(table);
      const idx = ths.indexOf(th);
      const key = headKey(th, idx);
      // First resize: snapshot current (auto-layout) widths so nothing jumps.
      const base: ColumnWidths = { ...widthsRef.current };
      ths.forEach((cell, i) => {
        const k = headKey(cell, i);
        if (base[k] == null) base[k] = Math.round(cell.getBoundingClientRect().width);
      });
      const startX = e.clientX;
      const startW = base[key] ?? th.getBoundingClientRect().width;
      let next = base;
      handle.setAttribute("data-active", "");
      document.body.setAttribute("data-col-resizing", "");
      const onMove = (ev: PointerEvent) => {
        next = { ...base, [key]: clampColumnWidth(startW + ev.clientX - startX, minWidth) };
        applyWidths(table, next, minWidth);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        handle.removeAttribute("data-active");
        document.body.removeAttribute("data-col-resizing");
        setWidths(next);
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          /* storage full / private mode */
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    };
    // Don't let a click on a handle sort the column.
    const onClick = (e: MouseEvent) => {
      const handle = (e.target as HTMLElement | null)?.closest?.("[data-col-resize]");
      if (handle && tableRef.current?.contains(handle)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("click", onClick, true);
    };
  }, [tableRef, storageKey, minWidth]);

  const reset = useCallback(() => {
    setWidths({});
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      /* ignore */
    }
  }, [storageKey]);

  return { widths, reset, isCustom: Object.keys(widths).length > 0 };
}
