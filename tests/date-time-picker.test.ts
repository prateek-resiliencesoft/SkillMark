import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  addMonths,
  combineDateTime,
  formatDdMmYyyy,
  formatInstantDdMm,
  formatSlotSummary,
  formatTime12h,
  monthGrid,
  parseWallClock,
  timeOptions,
  todayInZone,
  toWallClock,
  zoneLabel,
} from "@/lib/date-time-picker";
import { istInputToIso } from "@/lib/round-two/reschedule";

describe("Round 2 date & time picker", () => {
  it("shows dates as dd/mm/yyyy", () => {
    assert.equal(formatDdMmYyyy("2026-12-02"), "02/12/2026");
    assert.equal(formatDdMmYyyy("bad"), "");
  });

  it("keeps the same YYYY-MM-DDTHH:mm value the old input sent", () => {
    const v = combineDateTime("2026-12-02", "15:30");
    assert.equal(v, "2026-12-02T15:30");
    assert.deepEqual(parseWallClock(v), { year: 2026, month: 12, day: 2, hour: 15, minute: 30 });
    assert.equal(toWallClock(parseWallClock(v)!), v);
    assert.equal(istInputToIso(v), "2026-12-02T10:00:00.000Z", "IST conversion unchanged");
    assert.equal(parseWallClock("2026-02-30T10:00"), null);
    assert.equal(parseWallClock("12/02/2026 10:00"), null);
  });

  it("offers 15-minute times in 12-hour format", () => {
    const opts = timeOptions(15);
    assert.equal(opts.length, 96);
    assert.deepEqual(opts[0], { value: "00:00", label: "12:00 AM" });
    assert.ok(opts.some((o) => o.value === "15:30" && o.label === "3:30 PM"));
    assert.equal(formatTime12h("12:15"), "12:15 PM");
  });

  it("summarises the chosen slot", () => {
    assert.equal(formatSlotSummary("2026-12-02T15:30", "IST"), "Wed, 02/12/2026 · 3:30 PM IST");
    assert.equal(formatSlotSummary("", "IST"), "");
  });

  it("builds a Sunday-first month grid and steps months across years", () => {
    const g = monthGrid(2026, 12);
    assert.equal(g.length, 6);
    assert.ok(g.every((w) => w.length === 7));
    assert.deepEqual(g[0][0], { date: "2026-11-29", day: 29, inMonth: false });
    assert.ok(g.flat().some((d) => d.date === "2026-12-31" && d.inMonth));
    assert.deepEqual(addMonths(2026, 12, 1), { year: 2027, month: 1 });
    assert.deepEqual(addMonths(2026, 1, -1), { year: 2025, month: 12 });
  });

  it("knows today in IST and labels the zone", () => {
    assert.equal(todayInZone("Asia/Kolkata", Date.parse("2026-11-30T19:00:00Z")), "2026-12-01");
    assert.equal(zoneLabel("Asia/Kolkata"), "IST");
    assert.equal(formatInstantDdMm("2026-12-02T10:00:00Z", "Asia/Kolkata"), "02/12/2026, 3:30 PM");
  });

  it("is used by both Round 2 scheduling screens", () => {
    for (const f of ["src/components/round-two/create-round-two-sheet.tsx", "src/components/round-two/reschedule-dialog.tsx"]) {
      const src = readFileSync(f, "utf8");
      assert.match(src, /<DateTimePicker/, f);
      assert.doesNotMatch(src, /type="datetime-local"/, f);
    }
  });
});
