import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getSessionBadgeVariant } from "@/components/sessions/session-table-cells";

describe("shared session status badge colours", () => {
  it("matches the All Sessions mapping", () => {
    assert.equal(getSessionBadgeVariant("Completed"), "default");
    assert.equal(getSessionBadgeVariant("In Progress"), "outline");
    assert.equal(getSessionBadgeVariant("Opened link"), "outline");
    assert.equal(getSessionBadgeVariant("Setting up"), "outline");
    assert.equal(getSessionBadgeVariant("Abandoned"), "destructive");
    assert.equal(getSessionBadgeVariant("Disqualified"), "destructive");
    assert.equal(getSessionBadgeVariant("Not Started"), "secondary");
    assert.equal(getSessionBadgeVariant("已完成"), "default");
  });
});
