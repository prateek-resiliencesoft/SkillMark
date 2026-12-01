import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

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

test("Animated theme toggler runs View Transition circle wipe with ease-in", () => {
  const content = fs.readFileSync("src/components/ui/animated-theme-toggler.tsx", "utf8");
  assert.match(content, /startViewTransition/);
  assert.match(content, /view-transition-new\(root\)/);
  assert.match(content, /cubic-bezier\(0\.42,\s*0,\s*1,\s*1\)/);
  assert.match(content, /clipPath/);
  assert.match(content, /applyDocumentTheme/);
  assert.match(content, /fill:\s*["']forwards["']/);
  assert.match(content, /getThemeTransitionClipPaths/);
});

test("Theme VT CSS disables default crossfade, freezes color fades, blurs old theme", () => {
  const css = fs.readFileSync("src/app/globals.css", "utf8");
  assert.match(css, /data-theme-vt/);
  assert.match(css, /::view-transition-old\(root\)/);
  assert.match(css, /::view-transition-new\(root\)/);
  assert.match(css, /animation:\s*none/);
  assert.match(css, /blur\(3px\)/);
  assert.match(css, /transition:\s*none\s*!important/);
  assert.match(css, /--theme-vt-clip-from/);
});

test("Header and Sidebar integrate theme switcher button and transition hook", () => {
  const headerContent = fs.readFileSync("src/components/layout/header.tsx", "utf8");
  assert.match(headerContent, /ThemeSwitcherButton/);

  const sidebarContent = fs.readFileSync("src/components/layout/sidebar.tsx", "utf8");
  assert.match(sidebarContent, /useThemeTransition/);
  assert.match(sidebarContent, /setThemeWithTransition\(opt\.value,\s*\{\s*x:\s*e\.clientX/);
});
