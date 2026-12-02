import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseMarkdownBlocks, splitSuggestions } from "../src/lib/assistant/markdown-blocks";

const SAMPLE = `Here is a summary:

| Session ID | Status | Score |
| :--- | :--- | ---: |
| 6d297e7a-... | DISQUALIFIED | 42 |
| 02e291d3-... | COMPLETED | 8/10 |

### Suggested Next Steps
* Inspect individual AI scores and transcripts
* Head over to the **Sessions Dashboard**`;

describe("assistant markdown blocks", () => {
  it("parses tables with header and padded rows", () => {
    const blocks = parseMarkdownBlocks(SAMPLE);
    const table = blocks.find((b) => b.type === "table");
    assert.ok(table && table.type === "table");
    assert.deepEqual(table.header, ["Session ID", "Status", "Score"]);
    assert.equal(table.rows.length, 2);
    assert.deepEqual(table.rows[1], ["02e291d3-...", "COMPLETED", "8/10"]);
  });

  it("parses headings, lists and code fences", () => {
    const blocks = parseMarkdownBlocks("## Title\n- a\n- b\n\n```json\n{\"x\":1}\n```");
    assert.deepEqual(blocks.map((b) => b.type), ["heading", "list", "code"]);
  });

  it("moves a trailing Suggested Next Steps section into suggestions", () => {
    const { body, suggestions } = splitSuggestions(SAMPLE);
    assert.ok(!/Next Steps/i.test(body));
    assert.deepEqual(suggestions, [
      "Inspect individual AI scores and transcripts",
      "Head over to the Sessions Dashboard",
    ]);
  });

  it("reads <suggestions> JSON and hides unterminated tags while streaming", () => {
    const done = splitSuggestions('Answer.\n<suggestions>["Show transcript","Open sessions"]</suggestions>');
    assert.equal(done.body, "Answer.");
    assert.deepEqual(done.suggestions, ["Show transcript", "Open sessions"]);
    const partial = splitSuggestions('Answer.\n<suggestions>["Show tra');
    assert.equal(partial.body, "Answer.");
    assert.deepEqual(partial.suggestions, []);
  });

  it("leaves normal answers untouched", () => {
    const r = splitSuggestions("Just text with - dash.");
    assert.equal(r.body, "Just text with - dash.");
    assert.deepEqual(r.suggestions, []);
  });
});

describe("assistant markdown <br> cells", () => {
  it("turns <br> inside table cells into line breaks without breaking rows", () => {
    const md = "| Candidate | Status |\n|---|---|\n| Akash Rao<br>6d297e7a-02c1-4a68-8af7-71ee90b965af | COMPLETED |";
    const t = parseMarkdownBlocks(md)[0];
    assert.ok(t.type === "table");
    assert.equal(t.rows.length, 1);
    assert.equal(t.rows[0][0], "Akash Rao\n6d297e7a-02c1-4a68-8af7-71ee90b965af");
  });
});
