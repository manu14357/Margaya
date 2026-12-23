/**
 * The registry of optional workspace apps (Quality, Maintenance, Costing,
 * Items, ...). An app is off by default; a workspace switches it on in
 * Customize sidebar → Modules. Off means hidden and refused (403), never deleted.
 * Shared by the API (gate, permissions) and the web (navigation).
 */
export const APP_KEYS = [
  "quality",
  "maintenance",
  "costing",
  "items",
  "inventory",
  "purchasing",
  "lots",
  "production",
  "sales",
  "service",
  "scheduling",
  "people",
  "planning",
  "training",
] as const;

export type AppKey = (typeof APP_KEYS)[number];

export type AppDefinition = {
  key: AppKey;
  /** Apps that must be on before this one can be switched on. */
  requires: readonly AppKey[];
  /** Roadmap phase the app first ships in. */
  phase: number;
  /** Whether the app is built yet; unbuilt apps are hidden from Customize sidebar. */
  available: boolean;
  /** Static i18n keys (namespace `apps`) for the name and one-line description. */
  nameKey: string;
  descriptionKey: string;
  /** Icon name from the web icon set. */
  icon: string;
  /** Path segment under /dashboard/workspace/$workspaceId/ for the app's home. */
  path: string;
  /**
   * The permission that shows the app in navigation (with the app on). The
   * app's routes enforce their own permissions; this only hides the link
   * from people who could not open it.
   */
  readPermission?: { resource: string; action: string };
  /**
   * Permissions that also show the app without `readPermission`, because the
   * app has a page for them: a person who only counts stock opens Inventory
   * on its Counts tab. They grant nothing else.
   */
  alsoShownFor?: readonly { resource: string; action: string }[];
};

export const APP_DEFINITIONS: Record<AppKey, AppDefinition> = {
  quality: {
    key: "quality",
    requires: [],
    phase: 1,
    available: true,
    nameKey: "apps:quality.name",
    descriptionKey: "apps:quality.description",
    icon: "shield-check",
    path: "quality",
    readPermission: { resource: "quality_issue", action: "read" },
  },
  maintenance: {
    key: "maintenance",
    requires: [],
    phase: 1,
    available: true,
    nameKey: "apps:maintenance.name",
    descriptionKey: "apps:maintenance.description",
    icon: "wrench",
    path: "maintenance",
    readPermission: { resource: "maintenance", action: "read" },
  },
  costing: {
    key: "costing",
    requires: [],
    phase: 1,
    available: true,
    nameKey: "apps:costing.name",
    descriptionKey: "apps:costing.description",
    icon: "coins",
    path: "costing",
    readPermission: { resource: "cost", action: "read" },
  },
  items: {
    key: "items",
    requires: [],
    phase: 2,
    available: true,
    nameKey: "apps:items.name",
    descriptionKey: "apps:items.description",
    icon: "package",
    path: "items",
    readPermission: { resource: "item", action: "read" },
  },
  inventory: {
    key: "inventory",
    requires: ["items"],
    phase: 3,
    available: true,
    nameKey: "apps:inventory.name",
    descriptionKey: "apps:inventory.description",
    icon: "warehouse",
    path: "inventory",
    readPermission: { resource: "stock", action: "read" },
    alsoShownFor: [
      { resource: "stock", action: "count" },
      { resource: "stock", action: "move" },
    ],
  },
  purchasing: {
    key: "purchasing",
    requires: ["items"],
    phase: 3,
    available: true,
    nameKey: "apps:purchasing.name",
    descriptionKey: "apps:purchasing.description",
    icon: "shopping-cart",
    path: "purchasing",
    readPermission: { resource: "purchase_order", action: "read" },
  },
  lots: {
    key: "lots",
    requires: ["inventory"],
    phase: 4,
    available: true,
    nameKey: "apps:lots.name",
    descriptionKey: "apps:lots.description",
    icon: "barcode",
    path: "lots",
    readPermission: { resource: "lot", action: "read" },
  },
  production: {
    key: "production",
    requires: ["items"],
    phase: 4,
    available: true,
    nameKey: "apps:production.name",
    descriptionKey: "apps:production.description",
    icon: "factory",
    path: "production",
    readPermission: { resource: "work_order", action: "read" },
  },
  sales: {
    key: "sales",
    requires: ["items"],
    phase: 5,
    available: true,
    nameKey: "apps:sales.name",
    descriptionKey: "apps:sales.description",
    icon: "handshake",
    path: "sales",
    readPermission: { resource: "sales_order", action: "read" },
  },
  service: {
    key: "service",
    requires: [],
    phase: 5,
    available: true,
    nameKey: "apps:service.name",
    descriptionKey: "apps:service.description",
    icon: "headset",
    path: "service",
    readPermission: { resource: "service_job", action: "read" },
  },
  scheduling: {
    key: "scheduling",
    requires: ["production"],
    phase: 5,
    available: true,
    nameKey: "apps:scheduling.name",
    descriptionKey: "apps:scheduling.description",
    icon: "calendar-range",
    path: "scheduling",
    readPermission: { resource: "schedule", action: "read" },
  },
  people: {
    key: "people",
    requires: [],
    phase: 5,
    available: true,
    nameKey: "apps:people.name",
    descriptionKey: "apps:people.description",
    icon: "users",
    path: "people",
    readPermission: { resource: "people", action: "read" },
  },
  planning: {
    key: "planning",
    requires: ["items"],
    phase: 8,
    available: true,
    nameKey: "apps:planning.name",
    descriptionKey: "apps:planning.description",
    icon: "list-checks",
    path: "planning",
    readPermission: { resource: "planning", action: "read" },
  },
  training: {
    key: "training",
    requires: [],
    phase: 8,
    available: true,
    nameKey: "apps:training.name",
    descriptionKey: "apps:training.description",
    icon: "graduation-cap",
    path: "training",
    readPermission: { resource: "training", action: "read" },
  },
};

export function isAppKey(value: unknown): value is AppKey {
  return (
    typeof value === "string" && (APP_KEYS as readonly string[]).includes(value)
  );
}

export function getAppDefinition(key: AppKey): AppDefinition {
  return APP_DEFINITIONS[key];
}

/** Apps that can be switched on in this build, in registry order. */
export function availableApps(): AppDefinition[] {
  return APP_KEYS.map((key) => APP_DEFINITIONS[key]).filter(
    (app) => app.available,
  );
}

/** Apps `key` requires that are not in `enabled`: what to switch on first. */
export function missingRequirements(
  key: AppKey,
  enabled: Iterable<AppKey>,
): AppKey[] {
  const on = new Set(enabled);
  return APP_DEFINITIONS[key].requires.filter((required) => !on.has(required));
}

/** Enabled apps that require `key`: what to switch off first. */
export function enabledDependents(
  key: AppKey,
  enabled: Iterable<AppKey>,
): AppKey[] {
  const on = new Set(enabled);
  return APP_KEYS.filter(
    (other) =>
      other !== key &&
      on.has(other) &&
      APP_DEFINITIONS[other].requires.includes(key),
  );
}

export * from "./kinds.js";
export * from "./notices.js";
export * from "./precision.js";
export * from "./units.js";
