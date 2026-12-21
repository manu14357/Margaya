import {
  APP_DEFINITIONS,
  type AppDefinition,
  type AppKey,
  STANDARD_UNITS,
  type UnitSystem,
} from "@margaya/apps";
import {
  Barcode,
  CalendarRange,
  Coins,
  Factory,
  GraduationCap,
  Handshake,
  Headset,
  ListChecks,
  type LucideIcon,
  Package,
  ShieldCheck,
  ShoppingCart,
  Users,
  Warehouse,
  Wrench,
} from "lucide-react";

// Web side of the app registry (`@margaya/apps`): static i18n keys, icons
// and the navigation rule. The keys are written out here, not read from the
// registry, so the i18n report sees every one of them; a test checks they
// match the registry.

export const APP_NAME_KEYS: Record<AppKey, string> = {
  quality: "apps:quality.name",
  maintenance: "apps:maintenance.name",
  costing: "apps:costing.name",
  items: "apps:items.name",
  inventory: "apps:inventory.name",
  purchasing: "apps:purchasing.name",
  lots: "apps:lots.name",
  production: "apps:production.name",
  sales: "apps:sales.name",
  service: "apps:service.name",
  scheduling: "apps:scheduling.name",
  people: "apps:people.name",
  planning: "apps:planning.name",
  training: "apps:training.name",
};

export const APP_DESCRIPTION_KEYS: Record<AppKey, string> = {
  quality: "apps:quality.description",
  maintenance: "apps:maintenance.description",
  costing: "apps:costing.description",
  items: "apps:items.description",
  inventory: "apps:inventory.description",
  purchasing: "apps:purchasing.description",
  lots: "apps:lots.description",
  production: "apps:production.description",
  sales: "apps:sales.description",
  service: "apps:service.description",
  scheduling: "apps:scheduling.description",
  people: "apps:people.description",
  planning: "apps:planning.description",
  training: "apps:training.description",
};

/** What the off-app preview lists under "What you get". */
export const APP_PREVIEW_KEYS: Partial<Record<AppKey, readonly string[]>> = {
  quality: [
    "apps:quality.preview.issues",
    "apps:quality.preview.actions",
    "apps:quality.preview.gauges",
  ],
  maintenance: [
    "apps:maintenance.preview.workCenters",
    "apps:maintenance.preview.orders",
    "apps:maintenance.preview.preventive",
  ],
  costing: [
    "apps:costing.preview.rates",
    "apps:costing.preview.budget",
    "apps:costing.preview.expenses",
  ],
  items: [
    "items:preview.master",
    "items:preview.revisions",
    "items:preview.tasks",
  ],
  inventory: [
    "apps:inventory.preview.stock",
    "apps:inventory.preview.movements",
    "apps:inventory.preview.counts",
  ],
  purchasing: [
    "apps:purchasing.preview.orders",
    "apps:purchasing.preview.receiving",
    "apps:purchasing.preview.quotes",
  ],
  lots: [
    "apps:lots.preview.capture",
    "apps:lots.preview.trace",
    "apps:lots.preview.recall",
  ],
  production: [
    "apps:production.preview.orders",
    "apps:production.preview.floor",
    "apps:production.preview.costs",
  ],
  scheduling: [
    "apps:scheduling.preview.timeline",
    "apps:scheduling.preview.capacity",
    "apps:scheduling.preview.why",
  ],
  sales: [
    "apps:sales.preview.quotes",
    "apps:sales.preview.orders",
    "apps:sales.preview.pages",
  ],
  service: [
    "apps:service.preview.jobs",
    "apps:service.preview.dispatch",
    "apps:service.preview.units",
  ],
  people: [
    "apps:people.preview.skills",
    "apps:people.preview.shifts",
    "apps:people.preview.weeks",
  ],
};

export const APP_ICONS: Record<AppKey, LucideIcon> = {
  quality: ShieldCheck,
  maintenance: Wrench,
  costing: Coins,
  items: Package,
  inventory: Warehouse,
  purchasing: ShoppingCart,
  lots: Barcode,
  production: Factory,
  sales: Handshake,
  service: Headset,
  scheduling: CalendarRange,
  people: Users,
  planning: ListChecks,
  training: GraduationCap,
};

export const STANDARD_UNIT_NAME_KEYS: Record<string, string> = {
  EA: "apps:units.standard.each",
  PR: "apps:units.standard.pair",
  DZ: "apps:units.standard.dozen",
  SET: "apps:units.standard.set",
  BOX: "apps:units.standard.box",
  ROLL: "apps:units.standard.roll",
  mm: "apps:units.standard.millimetre",
  cm: "apps:units.standard.centimetre",
  m: "apps:units.standard.metre",
  km: "apps:units.standard.kilometre",
  in: "apps:units.standard.inch",
  ft: "apps:units.standard.foot",
  yd: "apps:units.standard.yard",
  g: "apps:units.standard.gram",
  kg: "apps:units.standard.kilogram",
  t: "apps:units.standard.tonne",
  oz: "apps:units.standard.ounce",
  lb: "apps:units.standard.pound",
  mL: "apps:units.standard.millilitre",
  L: "apps:units.standard.litre",
  m3: "apps:units.standard.cubicMetre",
  gal: "apps:units.standard.gallon",
  ft3: "apps:units.standard.cubicFoot",
  m2: "apps:units.standard.squareMetre",
  ft2: "apps:units.standard.squareFoot",
  s: "apps:units.standard.second",
  min: "apps:units.standard.minute",
  h: "apps:units.standard.hour",
  d: "apps:units.standard.day",
};

/**
 * The name to show for a unit: the translated standard name while a seeded
 * unit keeps its English name, otherwise the name the workspace gave it.
 */
export function unitDisplayName(
  unit: { name: string; standardCode: string | null },
  t: (key: string) => string,
): string {
  if (!unit.standardCode) return unit.name;
  const standard = STANDARD_UNITS.find(
    (item) => item.code === unit.standardCode,
  );
  const key = STANDARD_UNIT_NAME_KEYS[unit.standardCode];
  return standard && key && standard.name === unit.name ? t(key) : unit.name;
}

const SYSTEM_BY_CODE = new Map(
  STANDARD_UNITS.map((unit) => [unit.code, unit.system]),
);

/** Which standard system is on: one of the two, or "mixed" after hand edits. */
export function activeUnitSystem(
  units: readonly { standardCode: string | null; active: boolean }[],
): UnitSystem | "mixed" {
  let metric = false;
  let imperial = false;
  for (const unit of units) {
    if (!unit.standardCode || !unit.active) continue;
    const system = SYSTEM_BY_CODE.get(unit.standardCode);
    if (system === "metric") metric = true;
    if (system === "imperial") imperial = true;
  }
  if (metric && !imperial) return "metric";
  if (imperial && !metric) return "imperial";
  return "mixed";
}

type Statements = Record<string, readonly string[]>;

export function holdsPermission(
  statements: Statements | undefined,
  permission: AppDefinition["readPermission"],
): boolean {
  if (!permission) return true;
  return Boolean(
    statements?.[permission.resource]?.includes(permission.action),
  );
}

/** Whether the person has any page to open in the app. */
export function mayOpenApp(
  app: AppDefinition,
  statements: Statements | undefined,
): boolean {
  return (
    holdsPermission(statements, app.readPermission) ||
    Boolean(
      app.alsoShownFor?.some((other) => holdsPermission(statements, other)),
    )
  );
}

/**
 * The apps the sidebar lists: shipped, switched on, and with a page the
 * person may open, in registry order.
 */
export function navigableApps(
  enabled: readonly AppKey[],
  statements: Statements | undefined,
): AppDefinition[] {
  return enabled
    .map((key) => APP_DEFINITIONS[key])
    .filter((app) => app.available && mayOpenApp(app, statements))
    .sort(
      (a, b) =>
        Object.keys(APP_DEFINITIONS).indexOf(a.key) -
        Object.keys(APP_DEFINITIONS).indexOf(b.key),
    );
}

/** The 403 an off app answers with (API code APP_DISABLED). */
export function isAppDisabledError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { status, message } = error as { status?: unknown; message?: unknown };
  return (
    status === 403 &&
    typeof message === "string" &&
    message.includes('"APP_DISABLED"')
  );
}
