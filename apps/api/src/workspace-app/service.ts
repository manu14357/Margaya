import {
  APP_DEFINITIONS,
  APP_KEYS,
  type AppKey,
  enabledDependents,
  isAppKey,
  missingRequirements,
} from "@margaya/apps";
import { and, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { workspaceAppTable } from "../database/schema";
import { publishEvent } from "../events";
import { requestIssueMessage } from "../utils/request-issue";
import { appName } from "./gate";
import { appHooks, type Transaction } from "./registry";

type AppRow = typeof workspaceAppTable.$inferSelect;

type Refusal = {
  code: "APP_REQUIRES" | "APP_REQUIRED_BY" | "APP_IN_USE";
  message: string;
  apps: AppKey[];
};

function refuse(refusal: Refusal): never {
  throw new HTTPException(409, {
    message: refusal.message,
    res: new Response(JSON.stringify(refusal), {
      status: 409,
      headers: { "Content-Type": "application/json" },
    }),
  });
}

async function readRows(
  executor: Transaction | typeof db,
  workspaceId: string,
): Promise<AppRow[]> {
  return executor
    .select()
    .from(workspaceAppTable)
    .where(eq(workspaceAppTable.workspaceId, workspaceId));
}

function enabledKeys(rows: AppRow[]): AppKey[] {
  return rows
    .filter((row) => row.enabled)
    .map((row) => row.appKey)
    .filter(isAppKey);
}

/** Every app this build knows, with the workspace's switch for each. */
export async function listWorkspaceApps(workspaceId: string) {
  const rows = await readRows(db, workspaceId);
  const byKey = new Map(rows.map((row) => [row.appKey, row]));
  const apps = APP_KEYS.map((key) => {
    const definition = APP_DEFINITIONS[key];
    const row = byKey.get(key);
    return {
      key,
      enabled: row?.enabled === true,
      available: definition.available,
      requires: [...definition.requires],
      phase: definition.phase,
      enabledAt: row?.enabledAt ?? null,
      disabledAt: row?.disabledAt ?? null,
    };
  })
    // An app this build does not ship stays listed only while it is on, so
    // an admin can still switch it off.
    .filter((app) => app.available || app.enabled);
  return { apps, enabled: enabledKeys(rows) };
}

function describe(keys: AppKey[]): string {
  return keys.map(appName).join(", ");
}

/**
 * Switches an app on or off. One advisory lock per workspace serialises
 * switches, so "turn Items off" and "turn Inventory on" can't both pass
 * their dependency checks. Switching to the current state changes nothing
 * and publishes nothing.
 */
export async function setWorkspaceApp(input: {
  workspaceId: string;
  appKey: AppKey;
  enabled: boolean;
  userId: string;
}) {
  const { workspaceId, appKey, enabled, userId } = input;
  const definition = APP_DEFINITIONS[appKey];

  const changed = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`workspace_app:${workspaceId}`}))`,
    );
    const rows = await readRows(tx, workspaceId);
    const current = rows.find((row) => row.appKey === appKey);
    const on = enabledKeys(rows);
    if ((current?.enabled === true) === enabled) return false;

    const context = { tx, workspaceId, userId };
    const now = new Date();

    if (enabled) {
      if (!definition.available) {
        throw new HTTPException(400, {
          message: "This app is not available in this version of Margaya.",
        });
      }
      const missing = missingRequirements(appKey, on);
      if (missing.length > 0) {
        refuse({
          code: "APP_REQUIRES",
          message: `Switch on ${describe(missing)} first.`,
          apps: missing,
        });
      }
      await tx
        .insert(workspaceAppTable)
        .values({
          workspaceId,
          appKey,
          enabled: true,
          enabledAt: now,
          enabledBy: userId,
        })
        .onConflictDoUpdate({
          target: [workspaceAppTable.workspaceId, workspaceAppTable.appKey],
          set: {
            enabled: true,
            enabledAt: now,
            enabledBy: userId,
            disabledAt: null,
            disabledBy: null,
          },
        });
      await appHooks(appKey).onEnable?.(context);
      return true;
    }

    const dependents = enabledDependents(appKey, on);
    if (dependents.length > 0) {
      refuse({
        code: "APP_REQUIRED_BY",
        message: `Switch off ${describe(dependents)} first.`,
        apps: dependents,
      });
    }
    const blocked = await appHooks(appKey).disableGuard?.(context);
    if (blocked) refuse({ code: "APP_IN_USE", message: blocked, apps: [] });

    await tx
      .update(workspaceAppTable)
      .set({ enabled: false, disabledAt: now, disabledBy: userId })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, workspaceId),
          eq(workspaceAppTable.appKey, appKey),
        ),
      );
    return true;
  });

  if (changed) {
    await publishEvent(
      enabled ? "workspace.app_enabled" : "workspace.app_disabled",
      { workspaceId, appKey, userId },
    );
  }
  return listWorkspaceApps(workspaceId);
}

function settingsSchemaOf(appKey: AppKey) {
  return appHooks(appKey).settings ?? null;
}

/** Stored settings over the schema's defaults; `{}` for apps with none. */
export async function getAppSettings(workspaceId: string, appKey: AppKey) {
  const [row] = await db
    .select({
      enabled: workspaceAppTable.enabled,
      settings: workspaceAppTable.settings,
    })
    .from(workspaceAppTable)
    .where(
      and(
        eq(workspaceAppTable.workspaceId, workspaceId),
        eq(workspaceAppTable.appKey, appKey),
      ),
    )
    .limit(1);
  const schema = settingsSchemaOf(appKey);
  const stored = row?.settings ?? {};
  // Stored settings that no longer pass (an app tightened its schema) fall
  // back to the defaults rather than break the app.
  const parsed = schema?.safeParse(stored);
  const settings = schema
    ? parsed?.success
      ? parsed.data
      : schema.parse({})
    : {};
  return { key: appKey, enabled: row?.enabled === true, settings };
}

/**
 * Merges `patch` into the stored settings and checks the result against the
 * app's schema. Works whether or not the app is on, so an admin can set it
 * up before switching it on.
 */
export async function updateAppSettings(input: {
  workspaceId: string;
  appKey: AppKey;
  patch: Record<string, unknown>;
  userId: string;
}) {
  const { workspaceId, appKey, patch, userId } = input;
  const schema = settingsSchemaOf(appKey);
  if (!schema) {
    throw new HTTPException(400, { message: "This app has no settings." });
  }
  const current = await getAppSettings(workspaceId, appKey);
  const result = schema.safeParse({ ...current.settings, ...patch });
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new HTTPException(400, {
      message: issue
        ? `settings.${issue.path.join(".") || "value"}: ${requestIssueMessage(issue)}`
        : "Invalid settings",
    });
  }
  await db
    .insert(workspaceAppTable)
    .values({ workspaceId, appKey, settings: result.data })
    .onConflictDoUpdate({
      target: [workspaceAppTable.workspaceId, workspaceAppTable.appKey],
      set: { settings: result.data },
    });
  await publishEvent("workspace.app_settings_updated", {
    workspaceId,
    appKey,
    userId,
    changes: Object.keys(patch),
  });
  return getAppSettings(workspaceId, appKey);
}
