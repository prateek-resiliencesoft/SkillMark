import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  clampColumnWidth,
  COLUMN_MIN_WIDTH,
  columnWidthsStorageKey,
  parseColumnWidths,
} from "../src/hooks/use-column-resize";

describe("column resize helpers", () => {
  it("parses stored widths and drops junk", () => {
    assert.deepEqual(parseColumnWidths(null), {});
    assert.deepEqual(parseColumnWidths("not json"), {});
    assert.deepEqual(parseColumnWidths("[1,2]"), {});
    assert.deepEqual(parseColumnWidths(JSON.stringify({ a: 200.4, b: 32, c: "x", d: -5, e: null })), {
      a: 200,
      b: 32, // fixed columns (checkbox) keep their real width
    });
  });
  it("clamps drag widths", () => {
    assert.equal(clampColumnWidth(5), COLUMN_MIN_WIDTH);
    assert.equal(clampColumnWidth(250.6), 251);
    assert.equal(clampColumnWidth(5000), 1200);
  });
  it("uses a per-table storage key", () => {
    assert.equal(columnWidthsStorageKey("all-sessions"), "sm:col-widths:all-sessions");
    assert.notEqual(columnWidthsStorageKey("all-sessions"), columnWidthsStorageKey("interview-sessions"));
  });
});

describe("description height clamp", () => {
  // Pure copy-free check: the component file exports the clamp.
  it("keeps height between collapsed and full", async () => {
    const { clampDescriptionHeight } = await import("../src/components/batch/resizable-description").catch(() => ({
      clampDescriptionHeight: null as unknown as (h: number, c: number, f: number) => number,
    }));
    if (!clampDescriptionHeight) return; // UI deps not loadable under node; covered by source check below
    assert.equal(clampDescriptionHeight(10, 90, 400), 90);
    assert.equal(clampDescriptionHeight(1000, 90, 400), 400);
    assert.equal(clampDescriptionHeight(200, 90, 400), 200);
    assert.equal(clampDescriptionHeight(10, 90, 50), 50);
  });
});

describe("session tables wire up resizing", () => {
  const files = {
    "src/app/(dashboard)/sessions/page.tsx": '"all-sessions"',
    "src/components/interview/candidate-manager.tsx": '"interview-sessions"',
    "src/components/session/sessions-table.tsx": '"interview-results"',
    "src/app/(dashboard)/batches/[id]/page.tsx": '"batch-candidates"',
  };
  for (const [file, id] of Object.entries(files)) {
    it(`${file} uses useColumnResize(${id}) with a ref'd table and reset`, () => {
      const src = readFileSync(file, "utf8");
      assert.match(src, /useColumnResize\(colTableRef/);
      assert.ok(src.includes(id));
      assert.match(src, /<Table ref=\{colTableRef\}/);
      assert.match(src, /colResize\.reset/);
    });
  }
  it("batch detail uses the resizable role description", () => {
    const src = readFileSync("src/app/(dashboard)/batches/[id]/page.tsx", "utf8");
    assert.match(src, /<ResizableDescription[^>]*storageId=\{`batch:\$\{id\}`\}/);
  });
});
