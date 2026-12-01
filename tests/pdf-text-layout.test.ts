import assert from "node:assert/strict";
import test from "node:test";
import { joinPdfTextLine, type PdfLayoutItem } from "../src/lib/documents/pdf-text-layout";

/** Build per-glyph items like broken PDF text layers. */
function glyphsFromText(text: string, fontSize = 12): PdfLayoutItem[] {
  let x = 0;
  return [...text].map((ch) => {
    const w = ch === " " ? fontSize * 0.35 : fontSize * 0.55;
    const item = { x, str: ch, w, fontSize };
    x += w;
    return item;
  });
}

test("joinPdfTextLine keeps per-glyph items without letter-spacing for many names", () => {
  for (const name of [
    "Shubham Verma",
    "Priya Nair",
    "Rajesh Kumar",
    "A. Kumar",
    "Mary-Jane Watson",
    "O'Brien",
    "李雷", // CJK single-cluster still round-trips as glyphs
  ]) {
    assert.equal(joinPdfTextLine(glyphsFromText(name)), name, name);
  }
});

test("joinPdfTextLine inserts space for real word gaps", () => {
  const fontSize = 11;
  for (const [a, b] of [
    ["Priya", "Nair"],
    ["Rajesh", "Kumar"],
    ["John", "Smith"],
  ] as const) {
    const parts = [
      { x: 0, str: a, w: a.length * 6, fontSize },
      { x: a.length * 6 + 7, str: b, w: b.length * 6, fontSize },
    ];
    assert.equal(joinPdfTextLine(parts), `${a} ${b}`);
  }
});

test("joinPdfTextLine uses column separator for wide gaps", () => {
  const fontSize = 10;
  const parts = [
    { x: 0, str: "Left", w: 20, fontSize },
    { x: 200, str: "Right", w: 25, fontSize },
  ];
  assert.equal(joinPdfTextLine(parts), "Left  |  Right");
});
