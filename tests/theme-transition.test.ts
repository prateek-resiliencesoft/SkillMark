import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  applyDocumentTheme,
  runThemeCircleTransition,
} from "../src/components/ui/animated-theme-toggler";

test("Theme transition uses MagicUI circle wipe without Light/Dark Mode text overlay", () => {
  const content = fs.readFileSync("src/components/ui/theme-transition.tsx", "utf8");
  assert.match(content, /AnimatedThemeToggler/);
  assert.match(content, /runThemeCircleTransition/);
  assert.match(content, /ThemeTransitionProvider/);
  assert.match(content, /ThemeSwitcherButton/);
  assert.match(content, /setThemeWithTransition/);
  assert.match(content, /resolvedTheme === "dark" \? "dark" : "light"/);
  assert.match(content, /onThemeChange=\{setTheme\}/);

  assert.doesNotMatch(content, /FlippingWordSwap/);
  assert.doesNotMatch(content, /backdrop-blur/);
  assert.doesNotMatch(content, /animate-spin/);
  assert.doesNotMatch(content, /FlippingWordSwap|font-heading text-4xl/);
});

test("Animated theme toggler runs View Transition blur-to-sharp circle wipe with smooth ease-in", () => {
  const content = fs.readFileSync("src/components/ui/animated-theme-toggler.tsx", "utf8");
  assert.match(content, /startViewTransition\?\.bind\(document\)/);
  assert.match(content, /view-transition-old\(root\)/);
  assert.match(content, /view-transition-new\(root\)/);
  assert.match(content, /cubic-bezier\(0\.32,\s*0\.05,\s*0\.85,\s*0\.75\)/);
  assert.match(content, /blur\(0px\)/);
  assert.match(content, /OLD_THEME_BLUR_PX = "2px"/);
  assert.match(content, /circle\(0% at/);
  assert.match(content, /clipPath/);
  assert.match(content, /applyDocumentTheme/);
});

test("Theme VT CSS matches MagicUI, applies low blur to old theme, keeps new sharp, and freezes uneven fades", () => {
  const css = fs.readFileSync("src/app/globals.css", "utf8");
  assert.match(css, /::view-transition-old\(root\),\s*\n::view-transition-new\(root\)/);
  assert.match(css, /animation:\s*none/);
  assert.match(css, /mix-blend-mode:\s*normal/);
  assert.match(css, /data-theme-vt="active"/);
  assert.match(css, /blur\(2px\)/);
  assert.match(css, /filter:\s*none/);
  assert.match(css, /transition:\s*none\s*!important/);
  assert.doesNotMatch(css, /background-color 0\.6s ease-in-out/);
});

test("ThemeProvider disables CSS transitions on theme change", () => {
  const providers = fs.readFileSync("src/components/providers.tsx", "utf8");
  assert.match(providers, /disableTransitionOnChange/);
});

test("Header and Sidebar integrate theme switcher button and transition hook uniformly", () => {
  const headerContent = fs.readFileSync("src/components/layout/header.tsx", "utf8");
  assert.match(headerContent, /ThemeSwitcherButton/);

  const sidebarContent = fs.readFileSync("src/components/layout/sidebar.tsx", "utf8");
  assert.match(sidebarContent, /useThemeTransition/);
  assert.match(sidebarContent, /setThemeWithTransition\(opt\.value,\s*\{\s*x:\s*e\.clientX/);
  assert.match(sidebarContent, /transition-\[width\] duration-200/);

  const adminShellContent = fs.readFileSync("src/components/admin/admin-shell.tsx", "utf8");
  assert.match(adminShellContent, /transition-\[width\] duration-200/);
});

test("runThemeCircleTransition blurs old theme smoothly and expands sharp new theme with document as receiver", async () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  const classes = new Set<string>(["light"]);
  const animateCalls: Array<{ keyframes: unknown; options: Record<string, unknown> }> = [];
  const dataset: Record<string, string> = {};
  const cssProps = new Map<string, string>();
  let resolveFinished!: () => void;
  const finishedPromise = new Promise<void>((r) => {
    resolveFinished = r;
  });

  const mockRoot = {
    dataset,
    style: {
      colorScheme: "",
      setProperty: (k: string, v: string) => cssProps.set(k, v),
      removeProperty: (k: string) => cssProps.delete(k),
    },
    classList: {
      add: (...items: string[]) => items.forEach((i) => classes.add(i)),
      remove: (...items: string[]) => items.forEach((i) => classes.delete(i)),
      contains: (item: string) => classes.has(item),
      toggle: (item: string, force?: boolean) => {
        const shouldAdd = force !== undefined ? force : !classes.has(item);
        if (shouldAdd) classes.add(item);
        else classes.delete(item);
        return shouldAdd;
      },
    },
    animate: (keyframes: unknown, options: Record<string, unknown>) => {
      animateCalls.push({ keyframes, options });
      return { finished: Promise.resolve() };
    },
  };

  const mockDoc = {
    documentElement: mockRoot,
    startViewTransition(this: unknown, cb: () => void) {
      if (this !== mockDoc) {
        throw new TypeError("Illegal invocation");
      }
      cb();
      return {
        ready: Promise.resolve(),
        finished: finishedPromise,
      };
    },
  };

  const mockWin = {
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({ color: "rgb(0, 0, 0)" }),
    setTimeout,
    clearTimeout,
  };

  (globalThis as unknown as { window: unknown }).window = mockWin;
  (globalThis as unknown as { document: unknown }).document = mockDoc;

  try {
    let finishedCalled = false;
    runThemeCircleTransition({
      x: 1200,
      y: 28,
      durationMs: 520,
      applyTheme: () => applyDocumentTheme("dark"),
      onFinish: () => {
        finishedCalled = true;
      },
    });

    assert.equal(classes.has("dark"), true);
    assert.equal(classes.has("light"), false);
    assert.equal(mockRoot.style.colorScheme, "dark");
    assert.equal(dataset.themeVt, "active");

    await Promise.resolve();
    assert.equal(animateCalls.length, 2);

    const oldBlurCall = animateCalls.find((c) => c.options.pseudoElement === "::view-transition-old(root)");
    assert.ok(oldBlurCall);
    assert.deepEqual(oldBlurCall.keyframes, [
      { filter: "blur(0px)" },
      { filter: "blur(2px)" },
    ]);

    const newWipeCall = animateCalls.find((c) => c.options.pseudoElement === "::view-transition-new(root)");
    assert.ok(newWipeCall);
    const frames = newWipeCall.keyframes as Array<{ clipPath: string }>;
    assert.match(frames[0]!.clipPath, /^circle\(0% at /);
    assert.match(frames[1]!.clipPath, /^circle\([\d.]+% at /);
    assert.deepEqual(newWipeCall.options, {
      duration: 520,
      easing: "cubic-bezier(0.32, 0.05, 0.85, 0.75)",
      fill: "forwards",
      pseudoElement: "::view-transition-new(root)",
    });

    resolveFinished();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(dataset.themeVt, undefined);
    assert.equal(finishedCalled, true);
  } finally {
    (globalThis as unknown as { window: unknown }).window = origWindow;
    (globalThis as unknown as { document: unknown }).document = origDocument;
  }
});
