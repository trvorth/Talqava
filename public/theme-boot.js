// Sets the light or dark theme before the page draws, so it never flashes the wrong one.
// Light is the look Talqava starts in. A look the owner chose (light, dark, or matching the computer) is kept;
// "system" follows the computer's appearance, and keeps following it.
(() => {
  let choice = "light";
  try {
    choice = localStorage.getItem("talqava.theme") || "light";
  } catch {}
  const system = matchMedia("(prefers-color-scheme: light)");
  const apply = () => {
    const theme = choice === "system" ? (system.matches ? "light" : "dark") : choice;
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#F7F9F8" : "#0A0A0A");
    // In the Mac app, the window is told too, so the strip at its top matches the page.
    try {
      window.webkit?.messageHandlers?.talqavaTheme?.postMessage(theme);
    } catch {}
  };
  apply();
  system.addEventListener("change", () => choice === "system" && (apply(), window.dispatchEvent(new Event("talqava-theme"))));
  window.talqavaTheme = {
    get choice() {
      return choice;
    },
    set(next) {
      choice = ["light", "dark", "system"].includes(next) ? next : "light";
      try {
        localStorage.setItem("talqava.theme", choice);
      } catch {}
      apply();
      window.dispatchEvent(new Event("talqava-theme"));
    },
  };
})();
