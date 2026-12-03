/**
 * Studio cursor overlay + camera zoom keyframe recorder for Playwright help videos.
 *
 * Captures at supersampled 2560x1440 (16:9) so zooming up to ~1.4x in FFmpeg
 * produces razor-sharp native 1920x1080 30fps output without breaking fixed Radix overlays.
 */

export const CAPTURE_WIDTH = 2560;
export const CAPTURE_HEIGHT = 1440;

export async function injectStudioCursor(page) {
  await page.addInitScript(() => {
    const install = () => {
      if (document.getElementById("__sm_studio_cursor")) return;

      const style = document.createElement("style");
      style.id = "__sm_studio_cursor_style";
      style.textContent = `
        #__sm_studio_cursor {
          position: fixed;
          top: 0;
          left: 0;
          width: 34px;
          height: 34px;
          pointer-events: none;
          z-index: 2147483647;
          transform: translate3d(-120px, -120px, 0);
          filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.45));
          will-change: transform;
        }
        #__sm_studio_cursor.clicking svg {
          transform: scale(0.86);
        }
        #__sm_studio_cursor svg {
          transition: transform 90ms ease-out;
          transform-origin: 4px 4px;
        }
        .__sm_click_ripple {
          position: fixed;
          width: 48px;
          height: 48px;
          margin-left: -24px;
          margin-top: -24px;
          border-radius: 9999px;
          border: 3px solid rgba(245, 158, 11, 0.95);
          background: rgba(245, 158, 11, 0.22);
          pointer-events: none;
          z-index: 2147483646;
          animation: __smRipple 480ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes __smRipple {
          0% { transform: scale(0.35); opacity: 0.95; }
          100% { transform: scale(1.75); opacity: 0; }
        }
        #__sm_focus_ring {
          position: fixed;
          pointer-events: none;
          z-index: 2147483645;
          border-radius: 12px;
          border: 2.5px solid rgba(245, 158, 11, 0.9);
          box-shadow: 0 0 0 6px rgba(245, 158, 11, 0.16);
          opacity: 0;
          transition: opacity 220ms ease, left 220ms ease, top 220ms ease, width 220ms ease, height 220ms ease;
        }
      `;
      document.head.appendChild(style);

      const cursor = document.createElement("div");
      cursor.id = "__sm_studio_cursor";
      cursor.innerHTML = `
        <svg width="34" height="34" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M4.5 3.5L22.5 13.8L14.2 15.8L10.3 23.5L4.5 3.5Z" fill="#111827" stroke="#FFFFFF" stroke-width="2.2" stroke-linejoin="round"/>
        </svg>
      `;
      document.body.appendChild(cursor);

      const ring = document.createElement("div");
      ring.id = "__sm_focus_ring";
      document.body.appendChild(ring);

      window.__smSetCursor = (x, y) => {
        cursor.style.transform = `translate3d(${x - 4}px, ${y - 3}px, 0)`;
      };
      window.__smPulseClick = (x, y) => {
        cursor.classList.add("clicking");
        setTimeout(() => cursor.classList.remove("clicking"), 120);
        const ripple = document.createElement("div");
        ripple.className = "__sm_click_ripple";
        ripple.style.left = `${x}px`;
        ripple.style.top = `${y}px`;
        document.body.appendChild(ripple);
        setTimeout(() => ripple.remove(), 520);
      };
      window.__smHighlightRect = (rect) => {
        if (!rect) {
          ring.style.opacity = "0";
          return;
        }
        ring.style.left = `${rect.x - 6}px`;
        ring.style.top = `${rect.y - 6}px`;
        ring.style.width = `${rect.width + 12}px`;
        ring.style.height = `${rect.height + 12}px`;
        ring.style.opacity = "1";
      };
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", install, { once: true });
    } else {
      install();
    }
    const mo = new MutationObserver(() => {
      if (document.body && !document.getElementById("__sm_studio_cursor")) install();
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  });
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export class StudioDirector {
  constructor(page, contextCreatedMs) {
    this.page = page;
    this.contextCreatedMs = contextCreatedMs;
    this.recordingStartMs = Date.now();
    this.trimStartSec = 0;
    this.cursorX = CAPTURE_WIDTH * 0.5;
    this.cursorY = CAPTURE_HEIGHT * 0.45;
    this.keyframes = [
      { tSec: 0, zoom: 1.0, cx: CAPTURE_WIDTH / 2, cy: CAPTURE_HEIGHT / 2, easeSec: 0 },
    ];
    this.steps = [];
  }

  markActionStart() {
    this.recordingStartMs = Date.now();
    this.trimStartSec = Math.max(0, (this.recordingStartMs - this.contextCreatedMs) / 1000);
    this.keyframes = [
      { tSec: 0, zoom: 1.0, cx: CAPTURE_WIDTH / 2, cy: CAPTURE_HEIGHT / 2, easeSec: 0 },
    ];
  }

  nowSec() {
    return Math.max(0, (Date.now() - this.recordingStartMs) / 1000);
  }

  async setCursor(x, y) {
    this.cursorX = x;
    this.cursorY = y;
    await this.page.mouse.move(x, y);
    await this.page
      .evaluate(([cx, cy]) => window.__smSetCursor?.(cx, cy), [x, y])
      .catch(() => {});
  }

  async moveToPoint(targetX, targetY, { durationMs = 480 } = {}) {
    const startX = this.cursorX;
    const startY = this.cursorY;
    const steps = Math.max(12, Math.round(durationMs / 16));
    const ctrlX = (startX + targetX) / 2 + (targetY - startY) * 0.08;
    const ctrlY = (startY + targetY) / 2 - (targetX - startX) * 0.06;

    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      const inv = 1 - ease;
      const x = inv * inv * startX + 2 * inv * ease * ctrlX + ease * ease * targetX;
      const y = inv * inv * startY + 2 * inv * ease * ctrlY + ease * ease * targetY;
      await this.setCursor(x, y);
      await this.page.waitForTimeout(Math.max(10, Math.round(durationMs / steps)));
    }
  }

  async resolveBox(locator) {
    try {
      const target = typeof locator === "string" ? this.page.locator(locator).first() : locator.first();
      await target.waitFor({ state: "visible", timeout: 4500 });
      await target.scrollIntoViewIfNeeded().catch(() => {});
      const box = await target.boundingBox();
      if (!box || box.width <= 0 || box.height <= 0) return null;
      return { target, box };
    } catch {
      return null;
    }
  }

  async highlight(locator) {
    const resolved = await this.resolveBox(locator);
    if (!resolved) return null;
    await this.page
      .evaluate((rect) => window.__smHighlightRect?.(rect), resolved.box)
      .catch(() => {});
    return resolved;
  }

  async clearHighlight() {
    await this.page.evaluate(() => window.__smHighlightRect?.(null)).catch(() => {});
  }

  async moveTo(locator, opts = {}) {
    const resolved = await this.resolveBox(locator);
    if (!resolved) return null;
    const tx = resolved.box.x + resolved.box.width / 2;
    const ty = resolved.box.y + resolved.box.height / 2;
    await this.moveToPoint(tx, ty, opts);
    return resolved;
  }

  async click(locator, opts = {}) {
    const resolved = await this.moveTo(locator, opts);
    if (!resolved) return false;
    const tx = resolved.box.x + resolved.box.width / 2;
    const ty = resolved.box.y + resolved.box.height / 2;
    await this.page
      .evaluate(([cx, cy]) => window.__smPulseClick?.(cx, cy), [tx, ty])
      .catch(() => {});
    await this.page.mouse.click(tx, ty);
    await this.page.waitForTimeout(opts.afterMs ?? 320);
    return true;
  }

  async zoomTo(locator, { scale = 1.32, easeSec = 0.55 } = {}) {
    const resolved = await this.resolveBox(locator);
    if (!resolved) return false;
    const safeScale = clamp(scale, 1.0, 1.6);
    const halfW = CAPTURE_WIDTH / (2 * safeScale);
    const halfH = CAPTURE_HEIGHT / (2 * safeScale);
    const cx = clamp(resolved.box.x + resolved.box.width / 2, halfW, CAPTURE_WIDTH - halfW);
    const cy = clamp(resolved.box.y + resolved.box.height / 2, halfH, CAPTURE_HEIGHT - halfH);
    this.keyframes.push({
      tSec: this.nowSec(),
      zoom: safeScale,
      cx,
      cy,
      easeSec,
    });
    await this.highlight(resolved.target);
    return true;
  }

  async zoomToPoint(x, y, { scale = 1.28, easeSec = 0.55 } = {}) {
    const safeScale = clamp(scale, 1.0, 1.6);
    const halfW = CAPTURE_WIDTH / (2 * safeScale);
    const halfH = CAPTURE_HEIGHT / (2 * safeScale);
    const cx = clamp(x, halfW, CAPTURE_WIDTH - halfW);
    const cy = clamp(y, halfH, CAPTURE_HEIGHT - halfH);
    this.keyframes.push({
      tSec: this.nowSec(),
      zoom: safeScale,
      cx,
      cy,
      easeSec,
    });
  }

  async resetZoom({ easeSec = 0.55 } = {}) {
    await this.clearHighlight();
    this.keyframes.push({
      tSec: this.nowSec(),
      zoom: 1.0,
      cx: CAPTURE_WIDTH / 2,
      cy: CAPTURE_HEIGHT / 2,
      easeSec,
    });
  }

  async step(stepMeta, actionFn) {
    const startSec = this.nowSec();
    await actionFn(this);
    const elapsedSec = this.nowSec() - startSec;
    const targetDurSec = Math.max(stepMeta.durationSec ?? 3.0, 2.2) + 0.5;
    if (elapsedSec < targetDurSec) {
      await this.page.waitForTimeout(Math.round((targetDurSec - elapsedSec) * 1000));
    }
    const endSec = this.nowSec();
    this.steps.push({
      id: stepMeta.id,
      title: stepMeta.title,
      narration: stepMeta.narration,
      audioPath: stepMeta.audioPath ?? null,
      startSec: Math.round(startSec * 100) / 100,
      endSec: Math.round(endSec * 100) / 100,
    });
  }

  exportTimeline() {
    const totalDurationSec = Math.max(
      this.nowSec(),
      this.steps.length ? this.steps[this.steps.length - 1].endSec : 0,
    );
    return {
      trimStartSec: this.trimStartSec,
      totalDurationSec: Math.round(totalDurationSec * 100) / 100,
      keyframes: this.keyframes,
      steps: this.steps,
    };
  }
}
