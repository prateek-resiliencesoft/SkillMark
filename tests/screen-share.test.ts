import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canBeginInterviewFromPreflight,
  canEnterInterview,
  canUseDisplayMedia,
  checkScreenShareSupport,
  displayMediaOptions,
  ENTIRE_SCREEN_SURFACE,
  isAcceptableScreenShare,
  isEntireScreenShare,
  isLikelyMobileDevice,
  mustBeEntireScreen,
  resolveProctoringMode,
  SCREEN_SHARE_REQUIRED_START,
  screenShareErrorHelp,
  screenShareSupport,
} from "@/lib/screen-share";
import { classifyDisplayMediaError } from "@/lib/screen-share-request";
import {
  isSplitScreenResize,
  mobileViolationMessage,
  shouldTerminateForMobileViolations,
} from "@/lib/mobile-proctor";

describe("getDisplayMedia is feature-detected", () => {
  it("is available only when the function exists", () => {
    assert.equal(canUseDisplayMedia(undefined), false);
    assert.equal(canUseDisplayMedia({}), false);
    assert.equal(canUseDisplayMedia({ getDisplayMedia: true }), false);
    assert.equal(canUseDisplayMedia({ getDisplayMedia: async () => null }), true);
    assert.equal(screenShareSupport({ getDisplayMedia: async () => null }), "available");
    assert.equal(screenShareSupport({}), "unsupported");
  });
  it("classifies NotSupportedError / TypeError / mobile NotAllowedError appropriately", () => {
    assert.equal(classifyDisplayMediaError({ name: "NotSupportedError" }), "unsupported");
    assert.equal(classifyDisplayMediaError({ name: "TypeError" }), "unsupported");
    assert.equal(classifyDisplayMediaError({ name: "NotAllowedError" }, { isMobile: false }), "denied");
    assert.equal(classifyDisplayMediaError({ name: "NotAllowedError" }, { isMobile: true }), "mobile_fallback");
    assert.equal(classifyDisplayMediaError({ name: "NotSupportedError" }, { isMobile: true }), "mobile_fallback");
    assert.equal(classifyDisplayMediaError({ name: "AbortError" }), "failed");
    assert.equal(checkScreenShareSupport({ getDisplayMedia: async () => null }), true);
    assert.equal(checkScreenShareSupport({}), false);
    assert.equal(resolveProctoringMode({ displayMediaSupported: true }), "FULL_SCREEN_SHARE");
    assert.equal(resolveProctoringMode({ displayMediaSupported: false }), "MOBILE_BROWSER_PROCTOR");
    assert.equal(resolveProctoringMode({ displayMediaSupported: true, runtimeFallback: true }), "MOBILE_BROWSER_PROCTOR");
  });
});

describe("mobile UA is recognised (for the entire-screen rule only)", () => {
  it("treats phones, Android, iPad and iPadOS-as-Macintosh as mobile", () => {
    assert.equal(isLikelyMobileDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X)"), true);
    assert.equal(isLikelyMobileDevice("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0 Mobile Safari/537.36"), true);
    assert.equal(isLikelyMobileDevice("Mozilla/5.0 (Linux; Android 14; SM-X810) AppleWebKit/537.36"), true);
    assert.equal(isLikelyMobileDevice("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)"), true);
    assert.equal(isLikelyMobileDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", { maxTouchPoints: 5 }), true);
  });
  it("does not treat a desktop computer as mobile", () => {
    assert.equal(isLikelyMobileDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36", { maxTouchPoints: 0 }), false);
    assert.equal(isLikelyMobileDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36"), false);
  });
});

describe("entire-screen rule is kept on desktop and not loosened", () => {
  it("accepts monitor, and a share with no reported surface", () => {
    assert.equal(isEntireScreenShare("monitor"), true);
    assert.equal(isEntireScreenShare(undefined), true);
    assert.equal(isEntireScreenShare(null), true);
    assert.equal(isEntireScreenShare("window"), false);
    assert.equal(isEntireScreenShare("browser"), false);
  });
  it("requires entire screen on desktop, accepts any share on mobile", () => {
    assert.equal(mustBeEntireScreen({ isMobile: false }), true);
    assert.equal(mustBeEntireScreen({ isMobile: true }), false);
    assert.equal(isAcceptableScreenShare("browser", { isMobile: false }), false);
    assert.equal(isAcceptableScreenShare("monitor", { isMobile: false }), true);
    assert.equal(isAcceptableScreenShare("browser", { isMobile: true }), true);
  });
  it("asks the picker for the entire screen", () => {
    const opts = displayMediaOptions();
    assert.equal((opts.video as { displaySurface: string }).displaySurface, ENTIRE_SCREEN_SURFACE);
    assert.equal(opts.preferCurrentTab, false);
  });
});

describe("interview entry cannot be bypassed", () => {
  it("blocks a missing share, including a refresh or a direct URL", () => {
    assert.equal(canEnterInterview({ hasActiveScreenShare: false }), false);
    assert.equal(canEnterInterview({ hasActiveScreenShare: false, isPreview: false }), false);
  });
  it("allows entry once a live share is in hand, in interviewer preview, or in MOBILE_BROWSER_PROCTOR mode", () => {
    assert.equal(canEnterInterview({ hasActiveScreenShare: true }), true);
    assert.equal(canEnterInterview({ hasActiveScreenShare: false, isPreview: true }), true);
    assert.equal(canEnterInterview({ hasActiveScreenShare: false, proctoringMode: "MOBILE_BROWSER_PROCTOR" }), true);
    assert.equal(canEnterInterview({ hasActiveScreenShare: false, proctoringMode: "FULL_SCREEN_SHARE" }), false);
  });
});

describe("server start requires photo + mic + screen share (or MOBILE_BROWSER_PROCTOR skip)", () => {
  const ready = {
    eventsAvailable: true,
    latestPhoto: { status: "done" },
    latestMic: { status: "passed" },
    latestScreenShare: { status: "started" },
  } as const;

  it("rejects skipped (without mobile proctor detail), denied, stopped, or missing screen share", () => {
    for (const status of ["skipped", "denied", "stopped", "failed", "error"]) {
      const r = canBeginInterviewFromPreflight({ ...ready, latestScreenShare: { status } });
      assert.equal(r.ok, false, status);
      if (!r.ok) assert.equal(r.error, SCREEN_SHARE_REQUIRED_START);
    }
    const missing = canBeginInterviewFromPreflight({ ...ready, latestScreenShare: null });
    assert.equal(missing.ok, false);
  });
  it("allows start when mobile browser recorded MOBILE_BROWSER_PROCTOR skip", () => {
    const r = canBeginInterviewFromPreflight({
      ...ready,
      latestScreenShare: {
        status: "skipped",
        detail: { reason: "unsupported", proctoringMode: "MOBILE_BROWSER_PROCTOR" },
      },
    });
    assert.equal(r.ok, true);
  });
  it("rejects missing or skipped photo / mic", () => {
    assert.equal(
      canBeginInterviewFromPreflight({ ...ready, latestPhoto: { status: "skipped" } }).ok,
      false,
    );
    assert.equal(
      canBeginInterviewFromPreflight({ ...ready, latestMic: { status: "skipped" } }).ok,
      false,
    );
    assert.equal(
      canBeginInterviewFromPreflight({ ...ready, latestPhoto: null }).ok,
      false,
    );
  });
  it("allows start after photo done, mic passed, and screen_share started", () => {
    const r = canBeginInterviewFromPreflight(ready);
    assert.equal(r.ok, true);
  });
  it("does not block when preflight events cannot be read", () => {
    const r = canBeginInterviewFromPreflight({ eventsAvailable: false, latestScreenShare: null });
    assert.equal(r.ok, true);
  });
});

describe("error copy is short and tells the candidate what to do", () => {
  it("mentions Retry, Entire screen, and macOS Screen Recording for a denial", () => {
    assert.match(screenShareErrorHelp("denied"), /Retry/);
    assert.match(screenShareErrorHelp("denied"), /Entire screen/);
    assert.match(screenShareErrorHelp("denied"), /Screen Recording/);
    assert.match(screenShareErrorHelp("not_entire"), /Entire screen/);
    assert.match(screenShareErrorHelp("unsupported"), /laptop or desktop/);
  });
});

describe("client and server wiring (source checks)", async () => {
  const { readFileSync } = await import("node:fs");
  const onboarding = readFileSync("src/components/session/interviewee-onboarding.tsx", "utf8");
  const start = readFileSync("src/app/api/session/start/route.ts", "utf8");
  const invite = readFileSync("src/app/i/invite/[token]/session/page.tsx", "utf8");
  const slug = readFileSync("src/app/i/[slug]/session/page.tsx", "utf8");
  const screenFn = onboarding.slice(
    onboarding.indexOf("function ScreenCheck"),
    onboarding.indexOf("export function IntervieweeOnboarding"),
  );

  it("removes skip paths for camera, mic, and screen share", () => {
    assert.equal(onboarding.includes("setScreenSkipped"), false);
    assert.equal(screenFn.includes("automatically skipped"), false);
    assert.equal(onboarding.includes("Skip anyway"), false);
    assert.equal(onboarding.includes("Continue anyway"), false);
    assert.equal(onboarding.includes("allowSkip"), false);
    assert.match(onboarding, /if \(!getStoredScreenStream\(\)\)/);
    assert.match(onboarding, /assessCameraFrame/);
  });

  it("checks photo + mic + screen_share on first session start, and wraps both interview pages", () => {
    assert.match(start, /latestPreflightEvent\(sessionId, "screen_share"\)/);
    assert.match(start, /latestPreflightEvent\(sessionId, "photo_captured"\)/);
    assert.match(start, /latestPreflightEvent\(sessionId, "mic_check"\)/);
    assert.match(start, /canBeginInterviewFromPreflight/);
    assert.match(invite, /<ScreenShareGate/);
    assert.match(slug, /<ScreenShareGate/);
    assert.match(slug, /optional=\{isPreview\}/);
  });

  it("re-records screen_share/started after a prior stopped event and syncs active streams before start", () => {
    const preflightServer = readFileSync("src/lib/preflight-server.ts", "utf8");
    const tracker = readFileSync("src/hooks/use-preflight-tracker.tsx", "utf8");
    const gate = readFileSync("src/components/session/screen-share-gate.tsx", "utf8");

    const latestFn = preflightServer.slice(
      preflightServer.indexOf("async function findLatestForType"),
      preflightServer.indexOf("async function touchSession"),
    );
    assert.ok(latestFn.includes(".eq(\"type\", type)"));
    assert.equal(latestFn.includes(".eq(\"status\""), false);
    assert.match(latestFn, /if \(ids\.sessionId\) q = q\.eq\("sessionId", ids\.sessionId\)/);

    assert.match(tracker, /if \(res\.ok\) return true/);
    assert.match(gate, /if \(getStoredScreenStream\(\) !== stream\) return/);
    assert.match(onboarding, /bindScreenStreamStop\(/);
    assert.match(onboarding, /await report\("screen_share", "started"/);
    assert.match(onboarding, /if \(!oneTimeLink\)/);
  });

  it("onboarding handleComplete allows MOBILE_BROWSER_PROCTOR without a screen stream", () => {
    assert.match(onboarding, /const mobileProctor\s*=\s*[\s\S]*MOBILE_BROWSER_PROCTOR/);
    assert.match(onboarding, /if \(!mobileProctor && !getStoredScreenStream\(\)\)/);
  });
});

describe("mobile browser proctor rules", () => {
  it("detects split-screen / floating window when width or height drops below 75%", () => {
    assert.equal(isSplitScreenResize({ width: 400, height: 800 }, { width: 400, height: 550 }), true);
    assert.equal(isSplitScreenResize({ width: 400, height: 800 }, { width: 280, height: 800 }), true);
    assert.equal(isSplitScreenResize({ width: 400, height: 800 }, { width: 380, height: 700 }), false);
    // Portrait -> landscape rotation should not trigger split-screen
    assert.equal(isSplitScreenResize({ width: 400, height: 800 }, { width: 800, height: 400 }), false);
  });

  it("terminates when focus/tab violations reach MAX_VIOLATIONS (default 3)", () => {
    assert.equal(shouldTerminateForMobileViolations(1), false);
    assert.equal(shouldTerminateForMobileViolations(2), false);
    assert.equal(shouldTerminateForMobileViolations(3), true);
    assert.match(mobileViolationMessage("TAB_OR_APP_SWITCHED", 2, 3), /Warning 2\/3/);
  });
});
