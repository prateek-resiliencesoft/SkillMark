import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  formatDeviceInfo,
  parseDeviceSummary,
  parseUserAgent,
  sanitizeDeviceInfo,
  type DeviceInfo,
} from "@/lib/device-info";

describe("parseUserAgent", () => {
  it("detects iPhone Safari with OS and browser versions", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
    const parsed = parseUserAgent(ua, { maxTouchPoints: 5 });
    assert.equal(parsed.deviceType, "mobile");
    assert.equal(parsed.os, "iOS");
    assert.equal(parsed.osVersion, "17.5.1");
    assert.equal(parsed.browser, "Safari");
    assert.equal(parsed.browserVersion, "17.5");
    assert.equal(parsed.isInAppBrowser, false);
  });

  it("detects Chrome on iOS (CriOS)", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.6422.80 Mobile/15E148 Safari/604.1";
    const parsed = parseUserAgent(ua);
    assert.equal(parsed.deviceType, "mobile");
    assert.equal(parsed.os, "iOS");
    assert.equal(parsed.browser, "Chrome");
    assert.equal(parsed.browserVersion, "125.0");
    assert.equal(parsed.isInAppBrowser, false);
  });

  it("detects iPadOS reporting Macintosh UA via maxTouchPoints", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
    const parsed = parseUserAgent(ua, { maxTouchPoints: 5 });
    assert.equal(parsed.deviceType, "tablet");
    assert.equal(parsed.os, "iPadOS");
    assert.equal(parsed.browser, "Safari");
  });

  it("detects Android phone Chrome and Android tablet separately", () => {
    const phoneUa =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.71 Mobile Safari/537.36";
    const phone = parseUserAgent(phoneUa);
    assert.equal(phone.deviceType, "mobile");
    assert.equal(phone.os, "Android");
    assert.equal(phone.osVersion, "14");
    assert.equal(phone.browser, "Chrome");
    assert.equal(phone.browserVersion, "126.0");

    const tabletUa =
      "Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
    const tablet = parseUserAgent(tabletUa);
    assert.equal(tablet.deviceType, "tablet");
    assert.equal(tablet.os, "Android");
  });

  it("detects desktop Windows Edge and Linux Firefox", () => {
    const edgeUa =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.2592.61";
    const edge = parseUserAgent(edgeUa);
    assert.equal(edge.deviceType, "desktop");
    assert.equal(edge.os, "Windows");
    assert.equal(edge.browser, "Edge");
    assert.equal(edge.browserVersion, "126.0");

    const ffUa =
      "Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0";
    const ff = parseUserAgent(ffUa);
    assert.equal(ff.deviceType, "desktop");
    assert.equal(ff.os, "Linux");
    assert.equal(ff.browser, "Firefox");
    assert.equal(ff.browserVersion, "127.0");
  });

  it("flags common mobile in-app browsers", () => {
    const instaUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21E219 Instagram 330.0.0.20.92";
    assert.equal(parseUserAgent(instaUa).isInAppBrowser, true);

    const wvUa =
      "Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36";
    assert.equal(parseUserAgent(wvUa).isInAppBrowser, true);

    const waUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/2.24.1";
    assert.equal(parseUserAgent(waUa).isInAppBrowser, true);
  });
});

describe("sanitizeDeviceInfo", () => {
  it("caps lengths, validates enums/numbers, and drops unknown keys", () => {
    const sanitized = sanitizeDeviceInfo({
      userAgent: "a".repeat(600),
      platform: "iPhone",
      deviceType: "mobile",
      os: "iOS",
      osVersion: "17.5",
      browser: "Safari",
      browserVersion: "17.5",
      isInAppBrowser: true,
      screen: { width: 390.4, height: 844.6 },
      viewport: { width: 390, height: 664, dpr: 3 },
      touchPoints: 5,
      capabilities: {
        getDisplayMedia: false,
        mediaRecorder: true,
        audioWorklet: true,
        extraFlag: true,
      },
      malicious: "drop-me",
    });

    assert.equal(sanitized.userAgent?.length, 400);
    assert.equal(sanitized.deviceType, "mobile");
    assert.deepEqual(sanitized.screen, { width: 390, height: 845 });
    assert.deepEqual(sanitized.viewport, { width: 390, height: 664, dpr: 3 });
    assert.equal(sanitized.touchPoints, 5);
    assert.deepEqual(sanitized.capabilities, {
      getDisplayMedia: false,
      mediaRecorder: true,
      audioWorklet: true,
    });
    assert.equal("malicious" in sanitized, false);
  });

  it("rejects invalid deviceType and non-finite dimensions", () => {
    const sanitized = sanitizeDeviceInfo({
      deviceType: "smartwatch",
      screen: { width: NaN, height: 800 },
      viewport: { width: Infinity, height: 500 },
    });
    assert.equal(sanitized.deviceType, undefined);
    assert.equal(sanitized.screen, undefined);
    assert.equal(sanitized.viewport, undefined);
  });
});

describe("parseDeviceSummary & formatDeviceInfo", () => {
  it("parses legacy preflightDevice payloads without enriched fields", () => {
    const legacy: DeviceInfo = {
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
      platform: "iPhone",
      screen: { width: 390, height: 844 },
      timezone: "Asia/Kolkata",
    };
    const summary = parseDeviceSummary(legacy);
    assert.ok(summary);
    assert.equal(summary.deviceType, "mobile");
    assert.equal(summary.osLabel, "iOS 17.5");
    assert.equal(summary.browserLabel, "Safari 17.5");
    assert.equal(summary.screenLabel, "390×844");
    assert.equal(summary.timezone, "Asia/Kolkata");
    assert.equal(summary.screenShareUnsupported, false);

    const formatted = formatDeviceInfo(legacy);
    assert.ok(formatted?.includes("Safari 17.5"));
    assert.ok(formatted?.includes("iOS 17.5"));
    assert.ok(formatted?.includes("390×844"));
  });

  it("surfaces screenShareUnsupported and in-app browser warnings from enriched payloads", () => {
    const enriched: DeviceInfo = {
      deviceType: "mobile",
      os: "Android",
      osVersion: "14",
      browser: "Chrome",
      browserVersion: "126.0",
      isInAppBrowser: true,
      viewport: { width: 412, height: 915, dpr: 2.6 },
      capabilities: { getDisplayMedia: false, mediaRecorder: true },
    };
    const summary = parseDeviceSummary(enriched);
    assert.ok(summary);
    assert.equal(summary.isInAppBrowser, true);
    assert.equal(summary.screenShareUnsupported, true);
    assert.equal(summary.viewportLabel, "412×915");
  });

  it("returns null for empty or missing device info", () => {
    assert.equal(parseDeviceSummary(null), null);
    assert.equal(parseDeviceSummary({}), null);
    assert.equal(formatDeviceInfo(undefined), null);
  });
});
