import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  readSessionFromSearch,
  recallSession,
  rememberSession,
  sessionTabKey,
  sessionsTabHref,
  withSessionParam,
} from "@/lib/session-tab-memory";

function memoryStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
}

const S = "1cb3f968-d4db-493f-9dc1-bdb958639299";
const base = "/interviews/abc/edit";

describe("Sessions tab remembers the open report", () => {
  it("reads the session and round from the URL", () => {
    assert.deepEqual(readSessionFromSearch(`?session=${S}&round=2`), { sessionId: S, round: "2" });
    assert.deepEqual(readSessionFromSearch(`?session=${S}&round=9`), { sessionId: S, round: null });
    assert.equal(readSessionFromSearch(""), null);
    assert.equal(readSessionFromSearch("?session=../../x"), null);
  });

  it("links back to the remembered report, else the list", () => {
    assert.equal(sessionsTabHref(base, null), `${base}/sessions`);
    assert.equal(sessionsTabHref(base, { sessionId: S, round: null }), `${base}/sessions?session=${S}`);
    assert.equal(sessionsTabHref(base, { sessionId: S, round: "2" }), `${base}/sessions?session=${S}&round=2`);
  });

  it("is kept per interview and cleared by Back to Results", () => {
    const st = memoryStore();
    rememberSession(st, "int-a", { sessionId: S, round: "2" });
    assert.deepEqual(recallSession(st, "int-a"), { sessionId: S, round: "2" });
    assert.equal(recallSession(st, "int-b"), null, "another interview never reuses it");
    rememberSession(st, "int-a", null);
    assert.equal(recallSession(st, "int-a"), null);
  });

  it("ignores bad stored values and missing storage", () => {
    const st = memoryStore();
    st.setItem(sessionTabKey("x"), "{not json");
    assert.equal(recallSession(st, "x"), null);
    st.setItem(sessionTabKey("x"), JSON.stringify({ sessionId: "<script>" }));
    assert.equal(recallSession(st, "x"), null);
    assert.equal(recallSession(null, "x"), null);
    rememberSession(null, "x", { sessionId: S, round: null });
  });

  it("sets or clears ?session= and drops a stale ?round=", () => {
    assert.equal(withSessionParam("", S), `?session=${S}`);
    assert.equal(withSessionParam(`?session=${S}&round=2`, null), "");
    assert.equal(withSessionParam("?q=1&round=2", "s2"), "?q=1&session=s2");
  });

  it("is wired into the edit tabs and the Sessions page", () => {
    const layout = readFileSync("src/app/(dashboard)/interviews/[id]/edit/layout.tsx", "utf8");
    assert.match(layout, /sessionsTabHref\(basePath, recallSession/);
    assert.match(layout, /rememberOpenSession\(\)/);
    const page = readFileSync("src/app/(dashboard)/interviews/[id]/edit/sessions/page.tsx", "utf8");
    assert.match(page, /onBack=\{\(\) => selectSession\(null\)\}/);
  });
});
