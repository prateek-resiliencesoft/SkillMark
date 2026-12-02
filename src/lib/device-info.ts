/**
 * Candidate device & browser telemetry for Round 1 and Round 2 sessions.
 * Pure, dependency-free, and backward-compatible with legacy `preflightDevice`
 * payloads that only stored `{ userAgent, language, platform, vendor, timezone, screen }`.
 */

export type DeviceType = "mobile" | "tablet" | "desktop";

export type DeviceProctoringMode = "FULL_SCREEN_SHARE" | "MOBILE_BROWSER_PROCTOR";

export interface DeviceCapabilities {
  getDisplayMedia?: boolean;
  mediaRecorder?: boolean;
  audioWorklet?: boolean;
}

export interface DeviceInfo {
  userAgent?: string;
  language?: string;
  platform?: string;
  vendor?: string;
  timezone?: string;
  screen?: { width: number; height: number };
  deviceType?: DeviceType;
  os?: string;
  osVersion?: string;
  browser?: string;
  browserVersion?: string;
  isInAppBrowser?: boolean;
  viewport?: { width: number; height: number; dpr?: number };
  touchPoints?: number;
  capabilities?: DeviceCapabilities;
  proctoringMode?: DeviceProctoringMode;
}

export interface ParsedUserAgent {
  deviceType: DeviceType;
  os: string | null;
  osVersion: string | null;
  browser: string | null;
  browserVersion: string | null;
  isInAppBrowser: boolean;
}

export interface DeviceSummary {
  deviceType: DeviceType;
  osLabel: string | null;
  browserLabel: string | null;
  screenLabel: string | null;
  viewportLabel: string | null;
  timezone: string | null;
  isInAppBrowser: boolean;
  screenShareUnsupported: boolean;
  proctoringMode: DeviceProctoringMode | null;
  rawUserAgent: string | null;
}

const VALID_DEVICE_TYPES = new Set<string>(["mobile", "tablet", "desktop"]);
const VALID_PROCTORING_MODES = new Set<string>(["FULL_SCREEN_SHARE", "MOBILE_BROWSER_PROCTOR"]);

function shortVersion(raw: string | undefined, maxParts = 2): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/_/g, ".").trim();
  const parts = cleaned.split(".").filter(Boolean);
  if (!parts.length) return null;
  if (maxParts >= 3 && parts.length >= 3 && parts[2] !== "0") {
    return parts.slice(0, 3).join(".");
  }
  return parts.slice(0, Math.min(maxParts, parts.length)).join(".");
}

export function parseUserAgent(
  userAgent: string,
  opts: { maxTouchPoints?: number; platform?: string } = {},
): ParsedUserAgent {
  const ua = userAgent || "";
  const touch = opts.maxTouchPoints ?? 0;

  const isInAppBrowser =
    /\b(FBAN|FBAV|Instagram|Line\/|MicroMessenger|LinkedInApp|WhatsApp|Snapchat|Twitter|TikTok)\b/i.test(ua) ||
    /;\s*wv\)/i.test(ua);

  // Device type & OS detection
  let deviceType: DeviceType = "desktop";
  let os: string | null = null;
  let osVersion: string | null = null;

  const isIPadOS = /iPad/i.test(ua) || (/Macintosh/i.test(ua) && touch > 1);
  const isIPhone = /iPhone|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);

  if (isIPadOS) {
    deviceType = "tablet";
    os = "iPadOS";
    const m = ua.match(/OS (\d+[_\d]*)/i);
    osVersion = shortVersion(m?.[1], 3);
  } else if (isIPhone) {
    deviceType = "mobile";
    os = "iOS";
    const m = ua.match(/OS (\d+[_\d]*)/i);
    osVersion = shortVersion(m?.[1], 3);
  } else if (isAndroid) {
    deviceType = /Mobile/i.test(ua) ? "mobile" : "tablet";
    os = "Android";
    const m = ua.match(/Android\s+([\d.]+)/i);
    osVersion = shortVersion(m?.[1], 3);
  } else if (/Windows/i.test(ua)) {
    os = "Windows";
    const m = ua.match(/Windows NT\s+([\d.]+)/i);
    osVersion = m?.[1] === "10.0" ? "10/11" : shortVersion(m?.[1], 2);
  } else if (/CrOS/i.test(ua)) {
    os = "ChromeOS";
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    os = "macOS";
    const m = ua.match(/Mac OS X\s+(\d+[_\d]*)/i);
    osVersion = shortVersion(m?.[1], 3);
  } else if (/Linux/i.test(ua)) {
    os = "Linux";
  } else if (opts.platform) {
    os = opts.platform;
  }

  if (/webOS|BlackBerry|Opera Mini|IEMobile/i.test(ua)) {
    deviceType = "mobile";
  }

  // Browser detection (ordered from most specific to generic)
  let browser: string | null = null;
  let browserVersion: string | null = null;

  const matchBrowser = (name: string, re: RegExp): boolean => {
    const m = ua.match(re);
    if (!m) return false;
    browser = name;
    browserVersion = shortVersion(m[1]);
    return true;
  };

  if (
    !matchBrowser("Edge", /Edg(?:A|iOS)?\/([\d.]+)/) &&
    !matchBrowser("Samsung Internet", /SamsungBrowser\/([\d.]+)/) &&
    !matchBrowser("Opera", /(?:OPR|Opera)\/([\d.]+)/) &&
    !matchBrowser("Chrome", /(?:CriOS|Chrome)\/([\d.]+)/) &&
    !matchBrowser("Firefox", /(?:FxiOS|Firefox)\/([\d.]+)/)
  ) {
    if (/Safari\//i.test(ua) && !/Chrome|CriOS/i.test(ua)) {
      browser = "Safari";
      const v = ua.match(/Version\/([\d.]+)/);
      browserVersion = shortVersion(v?.[1]);
    } else if (isInAppBrowser) {
      browser = "In-App Browser";
    } else if (ua) {
      browser = "Browser";
    }
  }

  return { deviceType, os, osVersion, browser, browserVersion, isInAppBrowser };
}

export function collectDeviceInfo(): DeviceInfo | undefined {
  if (typeof navigator === "undefined") return undefined;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const ua = nav.userAgent || "";
  const platform = nav.userAgentData?.platform || nav.platform || undefined;
  const touchPoints = typeof nav.maxTouchPoints === "number" ? nav.maxTouchPoints : undefined;
  const parsed = parseUserAgent(ua, { maxTouchPoints: touchPoints, platform });

  const capabilities: DeviceCapabilities = {
    getDisplayMedia: typeof nav.mediaDevices?.getDisplayMedia === "function",
    mediaRecorder: typeof MediaRecorder !== "undefined",
    audioWorklet:
      typeof AudioContext !== "undefined" ||
      typeof (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext !== "undefined",
  };

  return {
    userAgent: ua || undefined,
    language: nav.language || undefined,
    platform,
    vendor: nav.vendor || undefined,
    timezone: typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined,
    screen:
      typeof screen !== "undefined" && Number.isFinite(screen.width) && Number.isFinite(screen.height)
        ? { width: Math.round(screen.width), height: Math.round(screen.height) }
        : undefined,
    viewport:
      typeof window !== "undefined" && Number.isFinite(window.innerWidth) && Number.isFinite(window.innerHeight)
        ? {
            width: Math.round(window.innerWidth),
            height: Math.round(window.innerHeight),
            dpr:
              typeof window.devicePixelRatio === "number" && Number.isFinite(window.devicePixelRatio)
                ? Math.round(window.devicePixelRatio * 100) / 100
                : undefined,
          }
        : undefined,
    touchPoints,
    deviceType: parsed.deviceType,
    os: parsed.os ?? undefined,
    osVersion: parsed.osVersion ?? undefined,
    browser: parsed.browser ?? undefined,
    browserVersion: parsed.browserVersion ?? undefined,
    isInAppBrowser: parsed.isInAppBrowser,
    capabilities,
  };
}

export function sanitizeDeviceInfo(input: Record<string, unknown>): DeviceInfo {
  const out: DeviceInfo = {};
  const str = (key: string, max: number): string | undefined => {
    const v = input[key];
    return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
  };

  const userAgent = str("userAgent", 400);
  if (userAgent) out.userAgent = userAgent;
  const language = str("language", 40);
  if (language) out.language = language;
  const platform = str("platform", 80);
  if (platform) out.platform = platform;
  const vendor = str("vendor", 80);
  if (vendor) out.vendor = vendor;
  const timezone = str("timezone", 80);
  if (timezone) out.timezone = timezone;

  if (typeof input.deviceType === "string" && VALID_DEVICE_TYPES.has(input.deviceType)) {
    out.deviceType = input.deviceType as DeviceType;
  }
  if (typeof input.proctoringMode === "string" && VALID_PROCTORING_MODES.has(input.proctoringMode)) {
    out.proctoringMode = input.proctoringMode as DeviceProctoringMode;
  }
  const os = str("os", 40);
  if (os) out.os = os;
  const osVersion = str("osVersion", 30);
  if (osVersion) out.osVersion = osVersion;
  const browser = str("browser", 40);
  if (browser) out.browser = browser;
  const browserVersion = str("browserVersion", 30);
  if (browserVersion) out.browserVersion = browserVersion;
  if (typeof input.isInAppBrowser === "boolean") {
    out.isInAppBrowser = input.isInAppBrowser;
  }
  if (typeof input.touchPoints === "number" && Number.isFinite(input.touchPoints) && input.touchPoints >= 0) {
    out.touchPoints = Math.min(32, Math.round(input.touchPoints));
  }

  const scr = input.screen as { width?: unknown; height?: unknown } | undefined;
  if (scr && typeof scr === "object") {
    const width = Number(scr.width);
    const height = Number(scr.height);
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      out.screen = { width: Math.round(width), height: Math.round(height) };
    }
  }

  const vp = input.viewport as { width?: unknown; height?: unknown; dpr?: unknown } | undefined;
  if (vp && typeof vp === "object") {
    const width = Number(vp.width);
    const height = Number(vp.height);
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      const dpr = Number(vp.dpr);
      out.viewport = {
        width: Math.round(width),
        height: Math.round(height),
        ...(Number.isFinite(dpr) && dpr > 0 && dpr <= 10 ? { dpr: Math.round(dpr * 100) / 100 } : {}),
      };
    }
  }

  const caps = input.capabilities as Record<string, unknown> | undefined;
  if (caps && typeof caps === "object" && !Array.isArray(caps)) {
    const cleanCaps: DeviceCapabilities = {};
    if (typeof caps.getDisplayMedia === "boolean") cleanCaps.getDisplayMedia = caps.getDisplayMedia;
    if (typeof caps.mediaRecorder === "boolean") cleanCaps.mediaRecorder = caps.mediaRecorder;
    if (typeof caps.audioWorklet === "boolean") cleanCaps.audioWorklet = caps.audioWorklet;
    if (Object.keys(cleanCaps).length > 0) out.capabilities = cleanCaps;
  }

  return out;
}

export function parseDeviceSummary(device: DeviceInfo | null | undefined): DeviceSummary | null {
  if (!device || typeof device !== "object") return null;
  const hasAnyField =
    !!device.userAgent ||
    !!device.platform ||
    !!device.os ||
    !!device.browser ||
    !!device.deviceType ||
    !!device.screen?.width ||
    !!device.viewport?.width ||
    !!device.timezone;
  if (!hasAnyField) return null;

  const parsed = device.userAgent
    ? parseUserAgent(device.userAgent, {
        maxTouchPoints: device.touchPoints,
        platform: device.platform,
      })
    : null;

  const deviceType: DeviceType = device.deviceType ?? parsed?.deviceType ?? "desktop";
  const os = device.os ?? parsed?.os ?? device.platform ?? null;
  const osVersion = device.osVersion ?? parsed?.osVersion ?? null;
  const browser = device.browser ?? parsed?.browser ?? null;
  const browserVersion = device.browserVersion ?? parsed?.browserVersion ?? null;

  const osLabel = os ? (osVersion ? `${os} ${osVersion}` : os) : null;
  const browserLabel = browser ? (browserVersion ? `${browser} ${browserVersion}` : browser) : null;
  const screenLabel =
    device.screen?.width && device.screen?.height
      ? `${device.screen.width}×${device.screen.height}`
      : null;
  const viewportLabel =
    device.viewport?.width && device.viewport?.height
      ? `${device.viewport.width}×${device.viewport.height}`
      : null;

  const screenShareUnsupported = device.capabilities?.getDisplayMedia === false;
  const proctoringMode: DeviceProctoringMode | null =
    device.proctoringMode ??
    (screenShareUnsupported ? "MOBILE_BROWSER_PROCTOR" : null);

  return {
    deviceType,
    osLabel,
    browserLabel,
    screenLabel,
    viewportLabel,
    timezone: device.timezone ?? null,
    isInAppBrowser: device.isInAppBrowser ?? parsed?.isInAppBrowser ?? false,
    screenShareUnsupported,
    proctoringMode,
    rawUserAgent: device.userAgent ?? null,
  };
}

export function formatDeviceInfo(device: DeviceInfo | null | undefined): string | null {
  const s = parseDeviceSummary(device);
  if (!s) return null;
  const parts: string[] = [];
  if (s.browserLabel) parts.push(s.browserLabel);
  if (s.osLabel) parts.push(s.osLabel);
  if (s.screenLabel) parts.push(s.screenLabel);
  if (s.timezone) parts.push(s.timezone);
  return parts.length ? parts.join(" · ") : null;
}
