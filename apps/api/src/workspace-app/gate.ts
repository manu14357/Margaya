import { type AppKey, isAppKey } from "@margaya/apps";
import { and, eq, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { workspaceAppTable } from "../database/schema";

// The app gate. Every route of an app runs `requireWorkspaceApp(key)`, so
// while the app is off its routes answer 403 for the web, MCP and API keys
// alike. Off never deletes: rows, numbers and links stay, and switching the
// app back on restores them. The gate fails closed: an app with no row, or a
// request whose workspace cannot be told, is refused.

export const APP_DISABLED_CODE = "APP_DISABLED";

/** The English name used in API messages (the web shows its own copy). */
const APP_NAMES: Record<AppKey, string> = {
  quality: "Quality",
  maintenance: "Maintenance",
  costing: "Costing",
  items: "Items",
  inventory: "Inventory",
  purchasing: "Purchasing",
  lots: "Lots",
  production: "Production",
  sales: "Sales",
  service: "Service",
  scheduling: "Scheduling",
  people: "People",
  planning: "Planning",
  training: "Training",
};

export function appName(appKey: AppKey): string {
  return APP_NAMES[appKey];
}

export function appDisabledMessage(appKey: AppKey): string {
  return `The ${APP_NAMES[appKey]} app is turned off for this workspace.`;
}

/**
 * The 403 an off app answers with: a JSON body carrying the stable code, so
 * clients can tell it from a missing permission and show the app-off page.
 */
export function appDisabledError(appKey: AppKey): HTTPException {
  const message = appDisabledMessage(appKey);
  return new HTTPException(403, {
    message,
    res: new Response(
      JSON.stringify({ code: APP_DISABLED_CODE, appKey, message }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    ),
  });
}

/** Whether the app is on for the workspace. No row means never switched on. */
export async function isWorkspaceAppEnabled(
  workspaceId: string,
  appKey: AppKey,
): Promise<boolean> {
  const [row] = await db
    .select({ enabled: workspaceAppTable.enabled })
    .from(workspaceAppTable)
    .where(
      and(
        eq(workspaceAppTable.workspaceId, workspaceId),
        eq(workspaceAppTable.appKey, appKey),
      ),
    )
    .limit(1);
  return row?.enabled === true;
}

/**
 * Controller-side gate for code that reaches an app record indirectly (by
 * record id, from a task, from a scheduled job). Call it after loading the
 * record, with the record's own workspace.
 */
export async function assertWorkspaceAppEnabled(
  workspaceId: string,
  appKey: AppKey,
): Promise<void> {
  if (!(await isWorkspaceAppEnabled(workspaceId, appKey))) {
    throw appDisabledError(appKey);
  }
}

/** The apps switched on for the workspace. */
export async function enabledWorkspaceApps(
  workspaceId: string,
): Promise<string[]> {
  const rows = await db
    .select({ appKey: workspaceAppTable.appKey })
    .from(workspaceAppTable)
    .where(
      and(
        eq(workspaceAppTable.workspaceId, workspaceId),
        eq(workspaceAppTable.enabled, true),
      ),
    );
  return rows.map((row) => row.appKey);
}

/**
 * SQL condition for lists that cross apps (search, references, analytics):
 * keeps rows whose workspace has the app on. Pass the row's workspace id
 * column.
 */
export function workspaceAppEnabledCondition(
  appKey: AppKey,
  workspaceIdColumn: AnyPgColumn | SQL,
): SQL {
  return sql`exists (select 1 from ${workspaceAppTable} where ${workspaceAppTable.workspaceId} = ${workspaceIdColumn} and ${workspaceAppTable.appKey} = ${appKey} and ${workspaceAppTable.enabled} = true)`;
}

/**
 * Route middleware answering 403 (code APP_DISABLED) while the app is off.
 * Place it after `workspaceAccess` and `requireWorkspacePermission`, so
 * non-members and members without the permission keep their usual errors
 * and learn nothing about the switch. It reads the raw request, because
 * route middleware runs before the validators: the workspace an earlier
 * access middleware resolved (`c.get("workspaceId")`) wins, then the
 * `workspaceId` path param.
 */
export function requireWorkspaceApp(appKey: AppKey) {
  // Fails at startup, not per request, when a route names an unknown app.
  if (!isAppKey(appKey)) throw new Error(`Unknown app: ${String(appKey)}`);

  return async (c: Context, next: Next) => {
    const workspaceId =
      (c.get("workspaceId") as string | undefined) ||
      c.req.param("workspaceId") ||
      null;
    if (!workspaceId) {
      throw new HTTPException(500, {
        message: "workspaceId not set for the app gate",
      });
    }
    await assertWorkspaceAppEnabled(workspaceId, appKey);
    return next();
  };
}
