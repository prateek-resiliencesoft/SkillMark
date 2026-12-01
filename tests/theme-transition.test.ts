import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("Theme transition uses circle wipe toggler without Light/Dark Mode text overlay", () => {
  const content = fs.readFileSync("src/components/ui/theme-transition.tsx", "utf8");
  assert.match(content, /AnimatedThemeToggler/);
  assert.match(content, /runThemeCircleTransition/);
  assert.match(content, /ThemeTransitionProvider/);
  assert.match(content, /ThemeSwitcherButton/);
  assert.match(content, /setThemeWithTransition/);

  // Old flipping "Light Mode" / "Dark Mode" overlay must stay gone
  assert.doesNotMatch(content, /FlippingWordSwap/);
  assert.doesNotMatch(content, /backdrop-blur/);
  assert.doesNotMatch(content, /animate-spin/);
});

test("Animated theme toggler runs View Transition circle wipe", () => {
  const content = fs.readFileSync("src/components/ui/animated-theme-toggler.tsx", "utf8");
  assert.match(content, /startViewTransition/);
  assert.match(content, /view-transition-new\(root\)/);
  assert.match(content, /ease-in/);
  assert.match(content, /clipPath/);
  assert.match(content, /applyDocumentTheme/);
  assert.match(content, /fill:\s*["']none["']/);
});

test("Theme VT CSS blurs old theme and keeps new theme sharp", () => {
  const css = fs.readFileSync("src/app/globals.css", "utf8");
  assert.match(css, /data-theme-vt/);
  assert.match(css, /view-transition-old\(root\)/);
  assert.match(css, /view-transition-new\(root\)/);
  assert.match(css, /blur\(6px\)/);
});

test("Header and Sidebar integrate theme switcher button and transition hook", () => {
  const headerContent = fs.readFileSync("src/components/layout/header.tsx", "utf8");
  assert.match(headerContent, /ThemeSwitcherButton/);

  const sidebarContent = fs.readFileSync("src/components/layout/sidebar.tsx", "utf8");
  assert.match(sidebarContent, /useThemeTransition/);
  assert.match(sidebarContent, /setThemeWithTransition\(opt\.value,\s*\{\s*x:\s*e\.clientX/);
});
