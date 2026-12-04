// Applies the saved theme to <html> before the first paint, so a dark or
// high-contrast choice does not flash light while the app loads. It reads the
// theme store's persisted copy (src/store/user-preferences.ts), which the
// server preference sync also writes, and mirrors themeClasses() in
// src/components/providers/theme-provider; theme-init.test.ts keeps the two
// in step. It also applies the floor layout (data-density, see
// src/lib/density.ts): the device switch (src/store/device-density.ts) wins
// over the account's choice. It is a file rather than an inline script because the page
// content policy (script-src 'self') blocks inline scripts.
(() => {
  let theme = "light";
  let floor = false;
  try {
    const saved = JSON.parse(
      localStorage.getItem("user-preferences") || "null",
    );
    if (saved?.state && typeof saved.state.theme === "string") {
      theme = saved.state.theme;
    }
    floor = saved?.state?.density === "floor";
  } catch {}
  try {
    const device = JSON.parse(localStorage.getItem("device-density") || "null");
    if (device?.state?.floor === true) floor = true;
  } catch {}

  let prefersDark = false;
  try {
    prefersDark = matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {}

  const dark =
    theme === "dark" ||
    theme === "dark-contrast" ||
    (theme === "system" && prefersDark);
  const root = document.documentElement;
  root.classList.remove("light", "dark");
  root.classList.add(dark ? "dark" : "light");
  root.classList.toggle(
    "contrast",
    theme === "light-contrast" || theme === "dark-contrast",
  );
  if (floor) root.dataset.density = "floor";
  else delete root.dataset.density;
})();
