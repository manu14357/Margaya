import {
  APP_DEFINITIONS,
  type AppKey,
  appsForKind,
  isAppKey,
  isWorkspaceKind,
  planKindSwitch,
  WORKSPACE_KINDS,
  type WorkspaceKind,
  workspaceKindOf,
} from "@margaya/apps";
import { APIError } from "better-auth/api";
import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { workspaceAppTable, workspaceTable } from "../database/schema";
import { publishEvent } from "../events";
import { appHooks, type Transaction } from "../workspace-app/registry";

// The workspace type: what the workspace is for. It picks the apps a new
// workspace starts with and what the web shows (the plant dashboard, the
// plant words); it never limits what can be switched on later, and
// permissions still decide what is allowed. Switching the type turns apps on
// or off through the same hooks and guards as Customize → Modules, and
// never deletes a record.

export const INVALID_WORKSPACE_KIND = `The workspace type must be one of: ${WORKSPACE_KINDS.join(", ")}.`;
export const KIND_CHANGE_ELSEWHERE =
  "Change the workspace type in Settings → General, which also switches its apps (PUT /api/workspace/{workspaceId}/kind).";

// The type a create request named, by slug (unique, and present in both
// Better Auth hooks), so the after-create hook knows whether the person
// chose a type. Same process, same request; entries live a minute at most.
const requestedKinds = new Map<string, { kind: WorkspaceKind; at: number }>();
const REQUESTED_KIND_TTL_MS = 60_000;

/**
 * Better Auth's organization create: an absent type is "both" (the column's
 * default) and switches no app, as before types existed; anything else must
 * be a known type, and is remembered for the starting apps.
 */
export function assertKindOnCreate(value: unknown, slug?: unknown): void {
  if (value === undefined || value === null) return;
  if (!isWorkspaceKind(value)) {
    throw new APIError("BAD_REQUEST", { message: INVALID_WORKSPACE_KIND });
  }
  if (typeof slug !== "string") return;
  const now = Date.now();
  for (const [key, entry] of requestedKinds) {
    if (now - entry.at > REQUESTED_KIND_TTL_MS) requestedKinds.delete(key);
  }
  requestedKinds.set(slug, { kind: value, at: now });
}

/** The type the create request named for this slug, once. */
export function takeRequestedKind(slug: unknown): WorkspaceKind | null {
  if (typeof slug !== "string") return null;
  const entry = requestedKinds.get(slug);
  requestedKinds.delete(slug);
  return entry ? entry.kind : null;
}

/**
 * Better Auth's organization update. The type only changes through the
 * switch, which also turns the apps on or off, so an update may repeat the
 * current type but not change it.
 */
export async function assertKindOnUpdate(
  workspaceId: string | null | undefined,
  value: unknown,
): Promise<void> {
  if (value === undefined) return;
  if (!isWorkspaceKind(value)) {
    throw new APIError("BAD_REQUEST", { message: INVALID_WORKSPACE_KIND });
  }
  if (!workspaceId) return;
  if ((await getWorkspaceKind(workspaceId)) !== value) {
    throw new APIError("BAD_REQUEST", { message: KIND_CHANGE_ELSEWHERE });
  }
}

export async function getWorkspaceKind(
  workspaceId: string,
): Promise<WorkspaceKind> {
  const [row] = await db
    .select({ kind: workspaceTable.kind })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Workspace not found" });
  return workspaceKindOf(row.kind);
}

const lockApps = (tx: Transaction, workspaceId: string) =>
  // The same lock as Customize → Modules, so a switch and a single app
  // change never pass their checks at the same time.
  tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`workspace_app:${workspaceId}`}))`,
  );

async function enabledApps(
  tx: Transaction | typeof db,
  workspaceId: string,
): Promise<AppKey[]> {
  const rows = await tx
    .select({ appKey: workspaceAppTable.appKey })
    .from(workspaceAppTable)
    .where(
      and(
        eq(workspaceAppTable.workspaceId, workspaceId),
        eq(workspaceAppTable.enabled, true),
      ),
    );
  return rows.map((row) => row.appKey).filter(isAppKey);
}

async function switchOn(
  tx: Transaction,
  input: { workspaceId: string; userId: string; appKey: AppKey; now: Date },
) {
  const { workspaceId, userId, appKey, now } = input;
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
  await appHooks(appKey).onEnable?.({ tx, workspaceId, userId });
}

/** An app the switch leaves on: its own guard's reason, or the kept app it serves. */
type KeptApp =
  | { key: AppKey; reason: string }
  | { key: AppKey; neededBy: AppKey };

export type KindSwitchPreview = {
  from: WorkspaceKind;
  to: WorkspaceKind;
  /** Apps that will be switched on. */
  turnOn: AppKey[];
  /** Apps that will be switched off (hidden); their records stay. */
  turnOff: AppKey[];
  /** Apps that would go off but must stay on, with the reason. */
  kept: KeptApp[];
};

/**
 * The switch's plan with each app's own guard asked: an app that can't be
 * turned off (Lots while tracked stock is on hand) stays on, and so do the
 * apps it needs.
 */
async function resolvePlan(
  tx: Transaction,
  workspaceId: string,
  userId: string,
  to: WorkspaceKind,
): Promise<KindSwitchPreview> {
  const from = workspaceKindOf(
    (
      await tx
        .select({ kind: workspaceTable.kind })
        .from(workspaceTable)
        .where(eq(workspaceTable.id, workspaceId))
        .limit(1)
    )[0]?.kind,
  );
  const enabled = await enabledApps(tx, workspaceId);
  const plan = planKindSwitch(from, to, enabled);
  const kept: KeptApp[] = [];
  const keep = new Set<AppKey>();
  for (const key of plan.turnOff) {
    const reason = await appHooks(key).disableGuard?.({
      tx,
      workspaceId,
      userId,
    });
    if (reason) {
      kept.push({ key, reason });
      keep.add(key);
    }
  }
  // What a kept app requires stays on with it, and says which app needs it.
  let grew = true;
  while (grew) {
    grew = false;
    for (const key of [...keep]) {
      for (const required of APP_DEFINITIONS[key].requires) {
        if (!keep.has(required) && plan.turnOff.includes(required)) {
          keep.add(required);
          kept.push({ key: required, neededBy: key });
          grew = true;
        }
      }
    }
  }
  return {
    from,
    to,
    turnOn: plan.turnOn,
    turnOff: plan.turnOff.filter((key) => !keep.has(key)),
    kept,
  };
}

/** What switching to `to` would do, changing nothing. */
export async function previewKindSwitch(input: {
  workspaceId: string;
  userId: string;
  to: WorkspaceKind;
}): Promise<KindSwitchPreview> {
  // The guards read inside a transaction; this one writes nothing.
  return db.transaction((tx) =>
    resolvePlan(tx, input.workspaceId, input.userId, input.to),
  );
}

/**
 * Switches the type and its apps in one transaction, then announces each
 * app change (audit, realtime) and the workspace update. Switching to the
 * current type changes nothing and announces nothing.
 */
export async function switchWorkspaceKind(input: {
  workspaceId: string;
  userId: string;
  to: WorkspaceKind;
}): Promise<KindSwitchPreview & { kind: WorkspaceKind }> {
  const { workspaceId, userId, to } = input;
  const result = await db.transaction(async (tx) => {
    await lockApps(tx, workspaceId);
    const [row] = await tx
      .select({ id: workspaceTable.id })
      .from(workspaceTable)
      .where(eq(workspaceTable.id, workspaceId))
      .for("update")
      .limit(1);
    if (!row) throw new HTTPException(404, { message: "Workspace not found" });
    const plan = await resolvePlan(tx, workspaceId, userId, to);
    if (plan.from === to) return plan;
    const now = new Date();
    for (const appKey of plan.turnOn) {
      await switchOn(tx, { workspaceId, userId, appKey, now });
    }
    if (plan.turnOff.length > 0) {
      await tx
        .update(workspaceAppTable)
        .set({ enabled: false, disabledAt: now, disabledBy: userId })
        .where(
          and(
            eq(workspaceAppTable.workspaceId, workspaceId),
            inArray(workspaceAppTable.appKey, plan.turnOff),
          ),
        );
    }
    await tx
      .update(workspaceTable)
      .set({ kind: to })
      .where(eq(workspaceTable.id, workspaceId));
    return plan;
  });

  if (result.from !== to) {
    for (const appKey of result.turnOn) {
      await publishEvent("workspace.app_enabled", {
        workspaceId,
        appKey,
        userId,
      });
    }
    for (const appKey of result.turnOff) {
      await publishEvent("workspace.app_disabled", {
        workspaceId,
        appKey,
        userId,
      });
    }
    // Every member's tabs refetch the workspace, its apps, rail and home.
    await publishEvent("workspace.kind_changed", {
      workspaceId,
      userId,
      kind: to,
    });
    await publishEvent("workspace.updated", {
      workspaceId,
      userId,
      changes: ["kind"],
    });
  }
  return { ...result, kind: to };
}

/**
 * A new workspace's starting apps, right after Better Auth made it. Runs
 * the apps' own setup hooks; best effort, like the role seeding beside it:
 * a failure leaves the apps off, to be switched on in Customize.
 */
export async function applyStartingApps(input: {
  workspaceId: string;
  userId: string;
  /** The type the request named; null (none named) switches no app. */
  kind: WorkspaceKind | null;
}): Promise<AppKey[]> {
  const { workspaceId, userId } = input;
  if (!input.kind) return [];
  const apps = appsForKind(input.kind);
  if (apps.length === 0) return [];
  await db.transaction(async (tx) => {
    await lockApps(tx, workspaceId);
    const now = new Date();
    for (const appKey of apps) {
      await switchOn(tx, { workspaceId, userId, appKey, now });
    }
  });
  for (const appKey of apps) {
    await publishEvent("workspace.app_enabled", {
      workspaceId,
      appKey,
      userId,
    });
  }
  return apps;
}
