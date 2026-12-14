/** Light/dark theme handling. */

import { settings } from "./settings";

const media = window.matchMedia("(prefers-color-scheme: dark)");

// Variables adopted from Home Assistant when embedded through ingress
const INHERITED = [
  "--primary-color",
  "--rgb-primary-color",
  "--accent-color",
  "--rgb-accent-color",
  "--primary-text-color",
  "--rgb-primary-text-color",
  "--secondary-text-color",
  "--rgb-secondary-text-color",
  "--text-primary-color",
  "--disabled-text-color",
  "--divider-color",
  "--primary-background-color",
  "--secondary-background-color",
  "--card-background-color",
  "--rgb-card-background-color",
  "--sidebar-background-color",
  "--app-header-background-color",
  "--app-header-text-color",
  "--error-color",
  "--warning-color",
  "--success-color",
  "--code-editor-background-color",
];

/**
 * Behind ingress the page shares an origin with Home Assistant, which allows
 * reading the active theme of the surrounding frontend.
 */
function parentTheme(): { dark: boolean; values: Record<string, string> } | null {
  try {
    if (window.parent === window) return null;
    const root = window.parent.document.documentElement;
    const style = window.parent.getComputedStyle(root);
    const background = style.getPropertyValue("--primary-background-color").trim();
    if (!background) return null;
    const values: Record<string, string> = {};
    for (const name of INHERITED) {
      const value = style.getPropertyValue(name).trim();
      if (value) values[name] = value;
    }
    // Decide light or dark from the luminance of the text color
    const probe = window.parent.document.createElement("span");
    probe.style.color = "var(--primary-text-color)";
    root.append(probe);
    const [red, green, blue] = (window.parent.getComputedStyle(probe).color.match(/\d+/g) ?? [])
      .map(Number);
    probe.remove();
    return { dark: (red + green + blue) / 3 > 128, values };
  } catch {
    // Cross-origin parent: not accessible
    return null;
  }
}

export function applyTheme(): void {
  const root = document.documentElement;
  const choice = settings.value.theme;
  for (const name of INHERITED) root.style.removeProperty(name);
  let dark = choice === "dark" || (choice === "auto" && media.matches);
  if (choice === "auto") {
    const inherited = parentTheme();
    if (inherited) {
      dark = inherited.dark;
      for (const [name, value] of Object.entries(inherited.values)) {
        root.style.setProperty(name, value);
      }
    }
  }
  root.dataset.theme = dark ? "dark" : "light";
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#1c1c1c" : "#ffffff");
}

export function initTheme(): void {
  applyTheme();
  media.addEventListener("change", applyTheme);
  settings.subscribe(applyTheme);
  // Home Assistant may switch its theme while the panel stays open
  window.addEventListener("focus", applyTheme);
}
