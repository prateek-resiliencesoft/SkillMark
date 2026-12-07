import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  DISPLAY_TIME_ZONE,
  formatDateTime,
  formatFollowupExpiryLabel,
  formatScheduleNotice,
  whatsappBodyVariables,
} from "@/lib/messaging/templates";
import {
  EXPIRED_INVITE_MESSAGE,
  LATE_WRITE_GRACE_MS,
  UNTIMED_INTERVIEW_CAP_MINUTES,
  candidateWriteWindow,
  inviteExpiredForSession,
  inviteLinkExpired,
  postExpiryHardCapMs,
} from "@/lib/session-link";
import { followupExpiryDecision } from "@/lib/left-followup-policy";
import { codeRunSessionAllowed } from "@/server/code-runner/limits";
import { isTransientError, transientRetryDelayMs } from "@/lib/transient-error";

const MIN = 60_000;
// Suraj's real invite: 4 Dec 2026 18:18:22 IST = 12:48:22 UTC.
const EXPIRY = "2026-12-04T12:48:22.752Z";
const EXP_MS = Date.parse(EXPIRY);
const iso = (ms: number) => new Date(ms).toISOString();

describe("IST expiry formatting", () => {
  it("formats the stored instant in IST with a readable label (not the server's UTC)", () => {
    assert.equal(DISPLAY_TIME_ZONE, "Asia/Kolkata");
    assert.equal(formatDateTime(EXPIRY), "Fri, 4 Dec 2026, 6:18 PM IST");
  });

  it("is independent of the process timezone", () => {
    const script = `const m = await import("@/lib/messaging/templates"); const f = m.formatDateTime ?? m.default.formatDateTime; console.log(f(${JSON.stringify(EXPIRY)}));`;
    for (const tz of ["UTC", "America/Los_Angeles", "Asia/Kolkata"]) {
      const out = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
        env: { ...process.env, TZ: tz },
        encoding: "utf8",
      }).trim();
      assert.equal(out, "Fri, 4 Dec 2026, 6:18 PM IST", `TZ=${tz}`);
    }
  });

  it("handles the IST midnight boundary and other zones", () => {
    assert.equal(formatDateTime("2026-12-04T18:30:00Z"), "Sat, 5 Dec 2026, 12:00 AM IST");
    assert.equal(formatDateTime(EXPIRY, "UTC"), "Fri, 4 Dec 2026, 12:48 PM UTC");
    assert.equal(formatDateTime(EXPIRY, "Not/AZone"), "Fri, 4 Dec 2026, 6:18 PM IST");
    assert.equal(formatDateTime("not a date"), "not a date");
  });

  it("invite notice and WhatsApp {{4}} carry the IST deadline", () => {
    assert.equal(formatScheduleNotice(null, EXPIRY), "Link active until: Fri, 4 Dec 2026, 6:18 PM IST");
    const vars = whatsappBodyVariables({
      name: "A",
      interviewTitle: "T",
      organization: "O",
      link: "L",
      duration: "",
      batchName: "",
      expiresAt: EXPIRY,
    });
    assert.equal(vars[3], "Link active until: Fri, 4 Dec 2026, 6:18 PM IST");
  });

  it("follow-up label matches the invite format", () => {
    assert.equal(formatFollowupExpiryLabel(EXPIRY), "Fri, 4 Dec 2026, 6:18 PM IST");
    assert.throws(() => formatFollowupExpiryLabel("bad"));
  });
});

describe("post-expiry hard cap", () => {
  const began = (msBeforeExpiry: number) => ({ interviewBeganAt: iso(EXP_MS - msBeforeExpiry) });

  it("nothing is expired before the deadline", () => {
    assert.equal(inviteExpiredForSession({ interviewBeganAt: null }, EXPIRY, EXP_MS - 1), false);
    assert.equal(inviteExpiredForSession({}, null, EXP_MS + 10 * MIN), false);
  });

  it("a pre-flight session (never began) is expired once the deadline passes", () => {
    assert.equal(inviteExpiredForSession({ interviewBeganAt: null }, EXPIRY, EXP_MS + 1), true);
  });

  it("an interview that began after the deadline is expired", () => {
    assert.equal(inviteExpiredForSession({ interviewBeganAt: iso(EXP_MS + MIN) }, EXPIRY, EXP_MS + 2 * MIN), true);
  });

  it("began before the deadline: may finish within began + time limit + grace", () => {
    const s = began(10 * MIN); // began 10 min before expiry, 30 min interview
    const cap = postExpiryHardCapMs(s, 30);
    assert.equal(cap, EXP_MS - 10 * MIN + 30 * MIN + LATE_WRITE_GRACE_MS);
    assert.equal(inviteExpiredForSession(s, EXPIRY, EXP_MS + 15 * MIN, 30), false);
    assert.equal(inviteExpiredForSession(s, EXPIRY, cap, 30), false);
    assert.equal(inviteExpiredForSession(s, EXPIRY, cap + 1, 30), true);
  });

  it("untimed interviews use the fallback cap", () => {
    const s = began(MIN);
    assert.equal(postExpiryHardCapMs(s, null), EXP_MS - MIN + UNTIMED_INTERVIEW_CAP_MINUTES * MIN + LATE_WRITE_GRACE_MS);
    assert.equal(inviteExpiredForSession(s, EXPIRY, EXP_MS + 60 * MIN, null), false);
    assert.equal(inviteExpiredForSession(s, EXPIRY, EXP_MS + 130 * MIN, null), true);
  });

  it("candidateWriteWindow closes a live session after the cap", () => {
    const s = { status: "IN_PROGRESS", ...began(5 * MIN) };
    assert.equal(candidateWriteWindow(s, { inviteExpiresAt: EXPIRY, nowMs: EXP_MS + 10 * MIN, timeLimitMinutes: 30 }), "live");
    assert.equal(candidateWriteWindow(s, { inviteExpiresAt: EXPIRY, nowMs: EXP_MS + 40 * MIN, timeLimitMinutes: 30 }), "closed");
  });

  it("code.run is refused after expiry unless the interview began in time and is within the cap", () => {
    const live = { id: "s", status: "IN_PROGRESS", ...began(5 * MIN) };
    const invite = { expiresAt: EXPIRY, timeLimitMinutes: 30 };
    assert.equal(codeRunSessionAllowed(live, invite, EXP_MS + 10 * MIN), true);
    assert.equal(codeRunSessionAllowed(live, invite, EXP_MS + 40 * MIN), false);
    assert.equal(codeRunSessionAllowed({ id: "s", status: "IN_PROGRESS", interviewBeganAt: iso(EXP_MS + MIN) }, invite, EXP_MS + 2 * MIN), false);
    assert.equal(codeRunSessionAllowed(live, null, EXP_MS + 400 * MIN), true); // public link: no deadline
  });
});

describe("inviteLinkExpired (getByToken verdict)", () => {
  const after = EXP_MS + MIN;
  it("no session or pre-flight past the deadline → expired", () => {
    assert.equal(inviteLinkExpired({ session: null, expiresAt: EXPIRY, nowMs: after }), true);
    assert.equal(inviteLinkExpired({ session: { status: "IN_PROGRESS", interviewBeganAt: null }, expiresAt: EXPIRY, nowMs: after }), true);
    assert.equal(inviteLinkExpired({ session: { status: "ABANDONED", interviewBeganAt: iso(EXP_MS - MIN) }, expiresAt: EXPIRY, nowMs: after }), true);
  });
  it("finished links show their own screens; live in-cap interviews stay usable", () => {
    assert.equal(inviteLinkExpired({ session: { status: "COMPLETED" }, expiresAt: EXPIRY, nowMs: after }), false);
    assert.equal(inviteLinkExpired({ session: { status: "DISQUALIFIED" }, expiresAt: EXPIRY, nowMs: after }), false);
    assert.equal(
      inviteLinkExpired({ session: { status: "IN_PROGRESS", interviewBeganAt: iso(EXP_MS - MIN) }, expiresAt: EXPIRY, timeLimitMinutes: 30, nowMs: after }),
      false,
    );
  });
  it("before the deadline nothing is expired", () => {
    assert.equal(inviteLinkExpired({ session: null, expiresAt: EXPIRY, nowMs: EXP_MS - 1 }), false);
  });
});

describe("expired copy", () => {
  it("uses the Resiliencesoft wording", () => {
    assert.equal(EXPIRED_INVITE_MESSAGE, "This link has expired. Please contact the Resiliencesoft team for further details.");
  });
  it("server routes use the shared message (no old recruiter wording left)", () => {
    for (const f of ["src/server/routers/session.ts", "src/server/routers/candidate.ts", "src/lib/preflight-server.ts"]) {
      const src = readFileSync(f, "utf8");
      assert.doesNotMatch(src, /ask the recruiter for a new link|invitation has expired/, f);
      assert.match(src, /EXPIRED_INVITE_MESSAGE/, f);
    }
  });
});

describe("follow-up never silently revives an expired link", () => {
  const now = EXP_MS + MIN;
  it("refuses past deadlines with a recruiter-facing reason", () => {
    const d = followupExpiryDecision(EXPIRY, now, 7 * 24 * 60 * MIN, formatDateTime);
    assert.equal(d.action, "refuse");
    if (d.action === "refuse") assert.match(d.message, /expired on Fri, 4 Dec 2026, 6:18 PM IST.*Send new link/);
  });
  it("uses a future deadline as is and sets one only when missing", () => {
    assert.deepEqual(followupExpiryDecision(EXPIRY, EXP_MS - MIN, 1000), { action: "use", expiresAt: EXPIRY });
    assert.deepEqual(followupExpiryDecision(null, 0, 1000), { action: "set", expiresAt: new Date(1000).toISOString() });
  });
  it("the sender uses the decision instead of extending", () => {
    const src = readFileSync("src/server/left-interview-followup.ts", "utf8");
    assert.match(src, /followupExpiryDecision\(/);
    assert.doesNotMatch(src, /expiryMs <= Date\.now\(\)/);
  });
});

describe("transient errors (We're updating — retrying…)", () => {
  it("retries 5xx / 429 / network, not 4xx answers", () => {
    assert.equal(isTransientError({ data: { httpStatus: 502 } }), true);
    assert.equal(isTransientError({ data: { httpStatus: 429 } }), true);
    assert.equal(isTransientError(new TypeError("Failed to fetch")), true);
    assert.equal(isTransientError({ data: { httpStatus: 404 } }), false);
    assert.equal(isTransientError({ data: { httpStatus: 400 } }), false);
    assert.equal(isTransientError(null), false);
  });
  it("backs off 1s, 2s, 4s … capped at 10s", () => {
    assert.deepEqual([0, 1, 2, 3, 4, 9].map(transientRetryDelayMs), [1000, 2000, 4000, 8000, 10000, 10000]);
  });
  it("both candidate pages branch on the server's expired flag and show the retry screen", () => {
    for (const f of ["src/app/i/invite/[token]/page.tsx", "src/app/i/invite/[token]/session/page.tsx"]) {
      const src = readFileSync(f, "utf8");
      assert.match(src, /\.expired\b/, f);
      assert.match(src, /<InviteExpiredScreen/, f);
      assert.match(src, /<UpdatingRetryScreen/, f);
      assert.match(src, /isTransientError/, f);
      assert.doesNotMatch(src, /retry: false/, f);
    }
    assert.match(readFileSync("src/components/session/candidate-end-screens.tsx", "utf8"), /We're updating — retrying…/);
  });
  it("getByToken returns expired and preflight answers 410 on expiry", () => {
    assert.match(readFileSync("src/server/routers/candidate.ts", "utf8"), /expired,\n/);
    const pre = readFileSync("src/lib/preflight-server.ts", "utf8");
    assert.equal((pre.match(/status: 410, error: EXPIRED_INVITE_MESSAGE, expired: true/g) ?? []).length, 2);
  });
});

describe("deploy guard", () => {
  const run = (env: Record<string, string>) =>
    spawnSync("bash", ["scripts/wait-for-idle-interviews.sh"], {
      env: { PATH: process.env.PATH ?? "", POLL_SECONDS: "0", ...env } as unknown as NodeJS.ProcessEnv,
      encoding: "utf8",
    });

  it("proceeds when no interview is live", () => {
    const r = run({ LIVE_SESSION_COUNT_CMD: "echo 0" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /No live interviews/);
  });
  it("waits while interviews are live, then proceeds", () => {
    const counter = `/tmp/skm-guard-${process.pid}`;
    const r = run({
      LIVE_SESSION_COUNT_CMD: `n=$(cat ${counter} 2>/dev/null || echo 0); echo $((n+1)) > ${counter}; if [ "$n" -lt 2 ]; then echo 3; else echo 0; fi`,
      MAX_WAIT_SECONDS: "60",
    });
    spawnSync("rm", ["-f", counter]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /3 live interview\(s\)/);
  });
  it("fails clearly when interviews are still live after the max wait", () => {
    const r = run({ LIVE_SESSION_COUNT_CMD: "echo 2", MAX_WAIT_SECONDS: "0" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Deploy aborted: 2 interview\(s\) still live/);
  });
  it("continues with a warning when the count cannot be read, and honours the manual override", () => {
    assert.equal(run({ LIVE_SESSION_COUNT_CMD: "exit 1", MAX_WAIT_SECONDS: "60" }).status, 0);
    const skip = run({ LIVE_SESSION_COUNT_CMD: "echo 5", SKIP_LIVE_SESSION_GUARD: "true" });
    assert.equal(skip.status, 0);
    assert.match(skip.stdout, /SKIPPED/);
  });
  it("is a read-only query with the 30 s heartbeat rule", () => {
    const sh = readFileSync("scripts/wait-for-idle-interviews.sh", "utf8");
    assert.match(sh, /default_transaction_read_only=on/);
    assert.match(sh, /\\?"lastHeartbeatAt\\?" > now\(\) - interval '30 seconds'/);
    assert.match(sh, /\\?"interviewBeganAt\\?" IS NOT NULL/);
    assert.doesNotMatch(sh, /\b(UPDATE|DELETE|INSERT)\b/);
  });
  it("runs in the PROD deploy before the containers are recreated", () => {
    const yml = readFileSync(".github/workflows/deploy.yml", "utf8");
    const guard = yml.indexOf("./scripts/wait-for-idle-interviews.sh");
    const recreate = yml.indexOf('for svc in app voice caddy rest; do');
    assert.ok(guard > 0 && guard < recreate, "guard must run before stop/rm/up");
    assert.match(yml, /command_timeout: 40m/);
    assert.match(yml, /skip_live_session_guard/);
    assert.match(yml, /envs: IMAGE_TAG,SKIP_LIVE_SESSION_GUARD,/);
  });
});
