/**
 * Rebuild PDF text-layer items into lines without letter-spacing every glyph.
 * Some PDFs emit one TextItem per character; naively joining with spaces
 * produces "J o h n   D o e" and breaks name/email extraction for any resume.
 */

export interface PdfLayoutItem {
  x: number;
  str: string;
  /** Advance width of the item (pdf.js `width`). */
  w: number;
  fontSize: number;
}

/** Join one visual line. Insert spaces only for real word gaps, not kerning. */
export function joinPdfTextLine(parts: PdfLayoutItem[]): string {
  if (!parts.length) return "";
  const sorted = [...parts].sort((a, b) => a.x - b.x);
  let line = "";
  let lastEnd = -Infinity;
  for (const p of sorted) {
    const gap = p.x - lastEnd;
    if (line && gap > Math.max(1.2, p.fontSize * 0.12)) {
      // Wide horizontal gap ≈ separate column.
      if (gap > Math.max(40, p.fontSize * 2.5)) line += "  |  ";
      else line += " ";
    }
    line += p.str;
    lastEnd = p.x + (p.w > 0 ? p.w : Math.max(p.str.length, 1) * p.fontSize * 0.5);
  }
  return line;
}
