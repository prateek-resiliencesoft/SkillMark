/** Tiny block-level markdown parser for assistant answers (tables, lists, headings, code) + suggestion extraction. */

export type MdBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "table"; header: string[]; rows: string[][] }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; lang: string; text: string }
  | { type: "help_video"; slug: string; startSec?: number }
  | { type: "hr" }
  | { type: "paragraph"; text: string };

const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/;

function parseHelpVideoDirective(raw: string): { slug: string; startSec?: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed) as { slug?: unknown; startSec?: unknown };
      if (typeof obj.slug === "string" && /^[a-z0-9][a-z0-9-]{0,79}$/.test(obj.slug.trim())) {
        const sec = typeof obj.startSec === "number" && Number.isFinite(obj.startSec) && obj.startSec >= 0
          ? obj.startSec
          : undefined;
        return { slug: obj.slug.trim(), startSec: sec };
      }
    } catch {
      return null;
    }
  }
  const firstLine = trimmed.split("\n")[0]?.trim() ?? "";
  const atMatch = /^([a-z0-9][a-z0-9-]{0,79})(?:@(\d+(?:\.\d+)?))?$/i.exec(firstLine);
  if (!atMatch) return null;
  return {
    slug: atMatch[1].toLowerCase(),
    startSec: atMatch[2] ? Number(atMatch[2]) : undefined,
  };
}

function splitRow(line: string): string[] {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
}

/** Models put `<br>` inside table cells; keep it as a soft break (U+2028) until blocks are built, then emit "\n". */
const SOFT_BREAK = "\u2028";
const BR_TAG = /<br\s*\/?>/gi;
const fromSoft = (t: string) => t.split(SOFT_BREAK).join("\n");

export function parseMarkdownBlocks(text: string): MdBlock[] {
  return parseRaw(text.replace(BR_TAG, SOFT_BREAK)).map((b): MdBlock => {
    switch (b.type) {
      case "heading":
      case "paragraph":
        return { ...b, text: fromSoft(b.text) };
      case "list":
        return { ...b, items: b.items.map(fromSoft) };
      case "table":
        return { ...b, header: b.header.map(fromSoft), rows: b.rows.map((r) => r.map(fromSoft)) };
      default:
        return b;
    }
  });
}

function parseRaw(text: string): MdBlock[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ type: "paragraph", text: para.join("\n").trim() });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fence = /^\s*```([\w-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) body.push(lines[i++]);
      const lang = fence[1].toLowerCase();
      const rawBody = body.join("\n").trim();
      if (lang === "help-video" && rawBody) {
        const parsed = parseHelpVideoDirective(rawBody);
        if (parsed) {
          blocks.push({ type: "help_video", slug: parsed.slug, startSec: parsed.startSec });
          continue;
        }
      }
      blocks.push({ type: "code", lang: fence[1], text: body.join("\n") });
      continue;
    }

    if (!line.trim()) {
      flush();
      continue;
    }

    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2] });
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push({ type: "hr" });
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      flush();
      const header = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        const cells = splitRow(lines[i]);
        while (cells.length < header.length) cells.push("");
        rows.push(cells.slice(0, header.length));
        i++;
      }
      i--;
      blocks.push({ type: "table", header, rows });
      continue;
    }

    const bullet = BULLET.exec(line);
    if (bullet) {
      flush();
      const ordered = /^\s*\d+[.)]/.test(line);
      const items: string[] = [];
      while (i < lines.length) {
        const m = BULLET.exec(lines[i]);
        if (!m || /^\s*\d+[.)]/.test(lines[i]) !== ordered) break;
        items.push(m[1].trim());
        i++;
      }
      i--;
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    para.push(line);
  }
  flush();
  return blocks;
}

// ── Suggestions ────────────────────────────────────────────────────────────

const MAX_SUGGESTIONS = 4;

function cleanSuggestion(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .replace(/[.:;]+$/, "")
    .trim()
    .slice(0, 140);
}

function dedupe(items: string[]): string[] {
  return Array.from(new Set(items.filter(Boolean))).slice(0, MAX_SUGGESTIONS);
}

/**
 * Splits an assistant answer into its body and follow-up suggestions.
 * Supports `<suggestions>["a","b"]</suggestions>` (preferred) and a trailing
 * "Suggested Next Steps" heading with bullets. Unterminated tags (streaming) are hidden.
 */
export function splitSuggestions(content: string): { body: string; suggestions: string[] } {
  const tag = /<suggestions>([\s\S]*?)<\/suggestions>/i.exec(content);
  if (tag) {
    const body = (content.slice(0, tag.index) + content.slice(tag.index + tag[0].length)).trim();
    let items: string[] = [];
    try {
      const parsed = JSON.parse(tag[1].trim()) as unknown;
      if (Array.isArray(parsed)) items = parsed.filter((x): x is string => typeof x === "string");
    } catch {
      items = tag[1].split("\n").map((l) => BULLET.exec(l)?.[1] ?? l);
    }
    return { body, suggestions: dedupe(items.map(cleanSuggestion)) };
  }

  const open = content.search(/<suggestions>/i);
  if (open >= 0) return { body: content.slice(0, open).trim(), suggestions: [] };

  const lines = content.split("\n");
  const headingIdx = lines.findIndex((l) =>
    /^\s*(#{1,6}\s*)?(\*\*|__)?\s*(suggested\s+)?(next\s+steps?|follow[- ]?ups?|what\s+next)\s*:?\s*(\*\*|__)?\s*:?\s*$/i.test(l),
  );
  if (headingIdx >= 0) {
    const tail = lines.slice(headingIdx + 1);
    const items: string[] = [];
    let ok = true;
    for (const l of tail) {
      if (!l.trim()) continue;
      const m = BULLET.exec(l);
      if (m) items.push(m[1]);
      else {
        ok = false;
        break;
      }
    }
    if (ok && items.length) {
      return {
        body: lines.slice(0, headingIdx).join("\n").trim(),
        suggestions: dedupe(items.map(cleanSuggestion)),
      };
    }
  }

  return { body: content, suggestions: [] };
}
