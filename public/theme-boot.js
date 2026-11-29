// Sets the light or dark theme, and the palette of greys, before the page draws, so it never flashes the wrong one.
// Light is the look Talqava starts in. A look the owner chose (light, dark, or matching the computer) is kept;
// "system" follows the computer's appearance, and keeps following it.
// The palette (Talqava, Slate, Paper or Graphite, see palettes.css) is a separate choice that applies to both.
(() => {
  // Each palette's page ground in light and dark: the colour of the window strip and the browser's toolbar.
  const GROUNDS = {
    talqava: { light: "#F7F9F8", dark: "#0A0A0A" },
    slate: { light: "#F3F5F9", dark: "#131519" },
    paper: { light: "#F3F1EC", dark: "#161513" },
    graphite: { light: "#FFFFFF", dark: "#000000" },
  };
  let choice = "light";
  let palette = "talqava";
  try {
    choice = localStorage.getItem("talqava.theme") || "light";
    const saved = localStorage.getItem("talqava.palette") || "";
    palette = GROUNDS[saved] ? saved : "talqava";
  } catch {}
  const system = matchMedia("(prefers-color-scheme: light)");
  const apply = () => {
    const theme = choice === "system" ? (system.matches ? "light" : "dark") : choice;
    const ground = GROUNDS[palette][theme === "light" ? "light" : "dark"];
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.palette = palette;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", ground);
    // In the Mac app, the window is told too ("dark #161513"), so the strip at its top matches the page.
    try {
      window.webkit?.messageHandlers?.talqavaTheme?.postMessage(`${theme} ${ground}`);
    } catch {}
  };
  apply();
  system.addEventListener("change", () => choice === "system" && (apply(), window.dispatchEvent(new Event("talqava-theme"))));
  window.talqavaTheme = {
    get choice() {
      return choice;
    },
    get palette() {
      return palette;
    },
    set(next) {
      choice = ["light", "dark", "system"].includes(next) ? next : "light";
      try {
        localStorage.setItem("talqava.theme", choice);
      } catch {}
      apply();
      window.dispatchEvent(new Event("talqava-theme"));
    },
    setPalette(next) {
      palette = GROUNDS[next] ? next : "talqava";
      try {
        localStorage.setItem("talqava.palette", palette);
      } catch {}
      apply();
      window.dispatchEvent(new Event("talqava-theme"));
    },
  };
})();
