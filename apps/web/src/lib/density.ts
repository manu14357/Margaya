// Layout density. "floor" is the touch-dense floor layout for gloved hands
// and shared shop-floor devices: larger type, 48 px targets, hover-only
// controls shown and large task quick actions. It changes tokens and
// variants (data-density on <html>, see styles/floor.css), never screens.
//
// Two switches decide it: the account preference (synced to the server, so
// it follows the person) and a device switch kept only in this browser, so a
// shared tablet stays in the floor layout whoever signs in on it.

export const DENSITIES = ["standard", "floor"] as const;
export type Density = (typeof DENSITIES)[number];

export const DEFAULT_DENSITY: Density = "standard";

export function isDensity(value: unknown): value is Density {
  return DENSITIES.some((density) => density === value);
}

/** The density in effect: the device switch wins over the account's choice. */
export function resolveDensity(
  account: unknown,
  deviceFloor: unknown,
): Density {
  if (deviceFloor === true) return "floor";
  return isDensity(account) ? account : DEFAULT_DENSITY;
}

/** The attribute value on <html>, or null for the standard layout. */
export function densityAttribute(density: Density): string | null {
  return density === "floor" ? "floor" : null;
}

/** Puts the density on <html>; the standard layout carries no attribute. */
export function applyDensity(
  density: Density,
  root = document.documentElement,
) {
  const value = densityAttribute(density);
  if (value) root.dataset.density = value;
  else delete root.dataset.density;
}
