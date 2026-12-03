import assert from "node:assert/strict";
import test from "node:test";
import { spokenInterviewTitle } from "../src/lib/documents/candidate-name";

test("strips trailing separator + known candidate name", () => {
  assert.equal(
    spokenInterviewTitle("Sales Executive · Anamika Ghosh", "Anamika Ghosh"),
    "Sales Executive",
  );
});

test("strips candidate name from both '<role> at <name>' and trailing suffix", () => {
  assert.equal(
    spokenInterviewTitle(
      "Sales Executive role at Anamika Ghosh · Anamika Ghosh",
      "Anamika Ghosh",
    ),
    "Sales Executive role",
  );
});

test("collapses duplicated segments when candidate name is unknown", () => {
  assert.equal(
    spokenInterviewTitle("Sales Executive · Sales Executive"),
    "Sales Executive",
  );
  assert.equal(
    spokenInterviewTitle("Sales Executive role at Anamika Ghosh · Anamika Ghosh"),
    "Sales Executive role at Anamika Ghosh",
  );
  assert.equal(
    spokenInterviewTitle("Sales Executive role at Anamika Ghosh, Anamika Ghosh"),
    "Sales Executive role at Anamika Ghosh",
  );
  assert.equal(
    spokenInterviewTitle("Sales Executive, Sales Executive"),
    "Sales Executive",
  );
});

test("preserves titles without separators or candidate name", () => {
  assert.equal(
    spokenInterviewTitle("Senior Frontend Engineer"),
    "Senior Frontend Engineer",
  );
  assert.equal(
    spokenInterviewTitle("Senior Frontend Engineer", "Priya Nair"),
    "Senior Frontend Engineer",
  );
});

test("handles empty and whitespace-only titles safely", () => {
  assert.equal(spokenInterviewTitle(""), "");
  assert.equal(spokenInterviewTitle("   "), "");
  assert.equal(spokenInterviewTitle(null), "");
  assert.equal(spokenInterviewTitle(undefined), "");
});

test("never returns empty when title equals candidate name (falls back to original trimmed)", () => {
  assert.equal(spokenInterviewTitle("  Anamika Ghosh  ", "Anamika Ghosh"), "Anamika Ghosh");
});

test("handles case and extra whitespace variations", () => {
  assert.equal(
    spokenInterviewTitle("  Sales   Executive   ·   anamika   ghosh  ", "ANAMIKA GHOSH"),
    "Sales Executive",
  );
  assert.equal(
    spokenInterviewTitle("Sales Executive at ANAMIKA GHOSH • Anamika Ghosh", "anamika ghosh"),
    "Sales Executive",
  );
});

test("strips junk page-marker suffixes and dot separators", () => {
  assert.equal(
    spokenInterviewTitle("HR Recruiter · <!-- page 1 -->"),
    "HR Recruiter",
  );
  assert.equal(
    spokenInterviewTitle("HR Recruiter · Page 1"),
    "HR Recruiter",
  );
  assert.equal(
    spokenInterviewTitle("Sales • B2B · Anamika Ghosh", "Anamika Ghosh"),
    "Sales B2B",
  );
});

test("preserves titles where the role legitimately contains ' at '", () => {
  assert.equal(
    spokenInterviewTitle("Sales Executive at Acme Corp · Anamika Ghosh", "Anamika Ghosh"),
    "Sales Executive at Acme Corp",
  );
  assert.equal(
    spokenInterviewTitle("Staff Engineer at ResilienceSoft"),
    "Staff Engineer at ResilienceSoft",
  );
});
