import { APP_DEFINITIONS, APP_KEYS, type AppKey } from "./index.js";

/**
 * What a workspace is for. The type picks the starting apps, the home screen
 * and which words the workspace shows; it never limits what may be switched
 * on later, and permissions still decide what is allowed. Workspaces made
 * before the type existed are "both".
 */
export const WORKSPACE_KINDS = ["projects", "manufacturing", "both"] as const;
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number];
export const DEFAULT_WORKSPACE_KIND: WorkspaceKind = "both";

export function isWorkspaceKind(value: unknown): value is WorkspaceKind {
  return (
    typeof value === "string" &&
    (WORKSPACE_KINDS as readonly string[]).includes(value)
  );
}

/** A stored value made safe to read: anything unknown counts as "both". */
export function workspaceKindOf(value: unknown): WorkspaceKind {
  return isWorkspaceKind(value) ? value : DEFAULT_WORKSPACE_KIND;
}

/** Whether the workspace shows plant apps, words and the plant dashboard. */
export function showsManufacturing(kind: unknown): boolean {
  return workspaceKindOf(kind) !== "projects";
}

/**
 * The rail and Customize group apps by what a plant does. "work" apps sit
 * with the work tools (Costing also prices project time); every other group
 * is a manufacturing group.
 */
export const APP_GROUPS = [
  "work",
  "make",
  "stock",
  "buy",
  "sell",
  "quality",
  "maintenance",
  "people",
] as const;
export type AppGroup = (typeof APP_GROUPS)[number];

export const APP_GROUP_OF: Record<AppKey, AppGroup> = {
  costing: "work",
  items: "make",
  production: "make",
  scheduling: "make",
  inventory: "stock",
  lots: "stock",
  purchasing: "buy",
  sales: "sell",
  service: "sell",
  quality: "quality",
  maintenance: "maintenance",
  people: "people",
  planning: "make",
  training: "people",
};

/**
 * Apps that belong to the plant: off and unnamed in a projects workspace.
 * Written out, in registry order, because this module is re-exported from
 * index.ts and must not read the registry while it loads; a test keeps it
 * equal to the groups above.
 */
export const MANUFACTURING_APP_KEYS = [
  "quality",
  "maintenance",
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
] as const satisfies readonly AppKey[];

export function isManufacturingApp(key: AppKey): boolean {
  return APP_GROUP_OF[key] !== "work";
}

/**
 * The apps a new workspace of this type starts with, in an order where each
 * app's requirements come first. Projects start with none; manufacturing
 * and both start with every app this build ships.
 */
export function appsForKind(kind: WorkspaceKind): AppKey[] {
  if (kind === "projects") return [];
  return APP_KEYS.filter((key) => APP_DEFINITIONS[key].available);
}

export type KindSwitchPlan = {
  /** Apps to switch on, requirements first. */
  turnOn: AppKey[];
  /** Apps to switch off, dependents first. Their data stays. */
  turnOff: AppKey[];
};

/**
 * What switching the type does to the apps. Going to projects switches the
 * plant apps off; coming from projects switches the type's apps on. Between
 * manufacturing and both the apps stay as they are: the person already
 * chose them, and only the home screen changes. Nothing is ever deleted.
 */
export function planKindSwitch(
  from: WorkspaceKind,
  to: WorkspaceKind,
  enabled: Iterable<AppKey>,
): KindSwitchPlan {
  const on = new Set(enabled);
  if (from === to) return { turnOn: [], turnOff: [] };
  if (to === "projects") {
    return {
      turnOn: [],
      turnOff: MANUFACTURING_APP_KEYS.filter((key) => on.has(key)).reverse(),
    };
  }
  if (from === "projects") {
    return {
      turnOn: appsForKind(to).filter((key) => !on.has(key)),
      turnOff: [],
    };
  }
  return { turnOn: [], turnOff: [] };
}
