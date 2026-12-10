import type { AppKey } from "@margaya/apps";
import type db from "../database";
import type { z } from "../openapi";

// What each app plugs into the switch: its settings schema, idempotent setup
// that runs when it is switched on, and extra reasons it can't be switched
// off. Apps register from their own feature module, which the API imports
// at startup, so the switch needs no edit per app.

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type AppSwitchContext = {
  tx: Transaction;
  workspaceId: string;
  userId: string;
};

type AppHooks = {
  settings?: z.ZodType<Record<string, unknown>>;
  /** Runs inside the switch-on transaction. Must be idempotent and never overwrite. */
  onEnable?: (context: AppSwitchContext) => Promise<void>;
  /** Returns a reason to refuse the switch-off, or null. */
  disableGuard?: (context: AppSwitchContext) => Promise<string | null>;
};

const hooks = new Map<AppKey, AppHooks>();

function entry(appKey: AppKey): AppHooks {
  let value = hooks.get(appKey);
  if (!value) {
    value = {};
    hooks.set(appKey, value);
  }
  return value;
}

/**
 * The app's settings schema. Every field needs a default, so an app works
 * before anyone visits its settings page (`schema.parse({})` must succeed).
 * Settings are readable by every member: never put secrets in them.
 */
export function registerAppSettings(
  appKey: AppKey,
  schema: z.ZodType<Record<string, unknown>>,
) {
  entry(appKey).settings = schema;
}

export function registerAppEnableHook(
  appKey: AppKey,
  onEnable: NonNullable<AppHooks["onEnable"]>,
) {
  entry(appKey).onEnable = onEnable;
}

export function registerAppDisableGuard(
  appKey: AppKey,
  disableGuard: NonNullable<AppHooks["disableGuard"]>,
) {
  entry(appKey).disableGuard = disableGuard;
}

export function appHooks(appKey: AppKey): AppHooks {
  return hooks.get(appKey) ?? {};
}

/** Test helper: forget every registration. */
export function resetAppHooks() {
  hooks.clear();
}
