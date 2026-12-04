import { and, count, eq, gt, inArray, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAudit } from "../audit-log/record";
import db from "../database";
import {
  projectTable,
  sharedDeviceSessionTable,
  sharedDeviceSettingsTable,
  sharedDeviceTable,
} from "../database/schema";
import { endSharedDeviceSessions } from "./session";
import { type SharedDeviceSettings, sharedDeviceSettings } from "./settings";
import { hashSecret, newSetupCode } from "./tokens";

// Workspace admins' side: the policy, enrolling, editing and revoking
// devices. Routes check the session and workspace:manage_settings first.

/** How long a setup link works. */
export const SETUP_LINK_MS = 15 * 60_000;

type DeviceRow = typeof sharedDeviceTable.$inferSelect;

function present(row: DeviceRow, activeSessions: number) {
  return {
    id: row.id,
    name: row.name,
    location: row.location,
    projectIds: row.projectIds?.length ? row.projectIds : null,
    enrolled: Boolean(row.secretHash),
    setupExpiresAt:
      row.setupCodeHash &&
      row.setupExpiresAt &&
      row.setupExpiresAt.getTime() > Date.now()
        ? row.setupExpiresAt
        : null,
    activeSessions,
    createdAt: row.createdAt,
    enrolledAt: row.enrolledAt,
    lastUsedAt: row.lastUsedAt,
  };
}

async function activeSessionCounts(deviceIds: string[]) {
  if (deviceIds.length === 0) return new Map<string, number>();
  const rows = await db
    .select({
      deviceId: sharedDeviceSessionTable.deviceId,
      sessions: count(),
    })
    .from(sharedDeviceSessionTable)
    .where(
      and(
        inArray(sharedDeviceSessionTable.deviceId, deviceIds),
        gt(sharedDeviceSessionTable.expiresAt, new Date()),
      ),
    )
    .groupBy(sharedDeviceSessionTable.deviceId);
  return new Map(rows.map((row) => [row.deviceId, Number(row.sessions)]));
}

export async function listDevices(workspaceId: string) {
  const [settings, rows] = await Promise.all([
    sharedDeviceSettings(workspaceId),
    db
      .select()
      .from(sharedDeviceTable)
      .where(eq(sharedDeviceTable.workspaceId, workspaceId))
      .orderBy(sharedDeviceTable.createdAt),
  ]);
  const sessions = await activeSessionCounts(rows.map((row) => row.id));
  return {
    settings,
    devices: rows.map((row) => present(row, sessions.get(row.id) ?? 0)),
  };
}

export async function updateSettings(
  workspaceId: string,
  next: SharedDeviceSettings,
) {
  const before = await sharedDeviceSettings(workspaceId);
  await db
    .insert(sharedDeviceSettingsTable)
    .values({ workspaceId, ...next })
    .onConflictDoUpdate({
      target: sharedDeviceSettingsTable.workspaceId,
      set: next,
    });
  // Off means off: everyone unlocked on the workspace's devices is locked.
  if (before.enabled && !next.enabled) {
    await endSharedDeviceSessions({ workspaceId });
  }
  await recordAudit({
    workspaceId,
    action: "shared_device.settings_changed",
    target: { type: "workspace", id: workspaceId },
    metadata: { before, after: next },
  });
  return next;
}

/** Keeps the ids of live projects of the workspace; refuses any other. */
async function checkProjects(
  workspaceId: string,
  projectIds: string[] | null | undefined,
): Promise<string[] | null> {
  const ids = [...new Set(projectIds ?? [])];
  if (ids.length === 0) return null;
  const rows = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        inArray(projectTable.id, ids),
        isNull(projectTable.deletedAt),
      ),
    );
  if (rows.length !== ids.length) {
    throw new HTTPException(400, {
      message: "projectIds: every project must be in this workspace",
    });
  }
  return ids;
}

function newSetupLink() {
  const setupCode = newSetupCode();
  return {
    setupCode,
    setupCodeHash: hashSecret(setupCode),
    setupExpiresAt: new Date(Date.now() + SETUP_LINK_MS),
  };
}

function auditTarget(row: DeviceRow) {
  return { type: "shared_device", id: row.id, label: row.name };
}

export async function enrollDevice(
  workspaceId: string,
  createdBy: string,
  input: {
    name: string;
    location?: string | null;
    projectIds?: string[] | null;
  },
) {
  const projectIds = await checkProjects(workspaceId, input.projectIds);
  const link = newSetupLink();
  const [row] = await db
    .insert(sharedDeviceTable)
    .values({
      workspaceId,
      name: input.name,
      location: input.location || null,
      projectIds,
      setupCodeHash: link.setupCodeHash,
      setupExpiresAt: link.setupExpiresAt,
      createdBy,
    })
    .returning();
  if (!row)
    throw new HTTPException(500, { message: "Couldn't add the device" });
  await recordAudit({
    workspaceId,
    action: "shared_device.enrolled",
    target: auditTarget(row),
    metadata: { location: row.location, projectIds },
  });
  return {
    device: present(row, 0),
    setupCode: link.setupCode,
    setupExpiresAt: link.setupExpiresAt,
  };
}

async function findDevice(id: string) {
  const [row] = await db
    .select()
    .from(sharedDeviceTable)
    .where(eq(sharedDeviceTable.id, id))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Device not found" });
  return row;
}

export async function updateDevice(
  id: string,
  input: {
    name?: string;
    location?: string | null;
    projectIds?: string[] | null;
  },
) {
  const before = await findDevice(id);
  const projectIds =
    input.projectIds === undefined
      ? undefined
      : await checkProjects(before.workspaceId, input.projectIds);
  const [row] = await db
    .update(sharedDeviceTable)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.location !== undefined
        ? { location: input.location || null }
        : {}),
      ...(projectIds !== undefined ? { projectIds } : {}),
    })
    .where(eq(sharedDeviceTable.id, id))
    .returning();
  if (!row) throw new HTTPException(404, { message: "Device not found" });
  // A new project limit signs out whoever is unlocked, so no open screen or
  // project socket outlives it.
  if (
    projectIds !== undefined &&
    JSON.stringify(before.projectIds ?? null) !==
      JSON.stringify(row.projectIds ?? null)
  ) {
    await endSharedDeviceSessions({ deviceId: row.id });
  }
  await recordAudit({
    workspaceId: row.workspaceId,
    action: "shared_device.updated",
    target: auditTarget(row),
    metadata: {
      ...(input.name !== undefined ? { name: [before.name, row.name] } : {}),
      ...(input.location !== undefined
        ? { location: [before.location, row.location] }
        : {}),
      ...(projectIds !== undefined
        ? { projectIds: [before.projectIds, row.projectIds] }
        : {}),
    },
  });
  const sessions = await activeSessionCounts([row.id]);
  return present(row, sessions.get(row.id) ?? 0);
}

/**
 * A new setup link for a device, to set it up again (a wiped browser, a new
 * tablet). The current credential works until the link is used.
 */
export async function createSetupLink(id: string) {
  const link = newSetupLink();
  const [row] = await db
    .update(sharedDeviceTable)
    .set({
      setupCodeHash: link.setupCodeHash,
      setupExpiresAt: link.setupExpiresAt,
    })
    .where(eq(sharedDeviceTable.id, id))
    .returning();
  if (!row) throw new HTTPException(404, { message: "Device not found" });
  await recordAudit({
    workspaceId: row.workspaceId,
    action: "shared_device.relinked",
    target: auditTarget(row),
  });
  const sessions = await activeSessionCounts([row.id]);
  return {
    device: present(row, sessions.get(row.id) ?? 0),
    setupCode: link.setupCode,
    setupExpiresAt: link.setupExpiresAt,
  };
}

/** Revokes a device: everyone on it is locked, and its credential is gone. */
export async function revokeDevice(id: string) {
  const row = await findDevice(id);
  await endSharedDeviceSessions({ deviceId: id });
  await db.delete(sharedDeviceTable).where(eq(sharedDeviceTable.id, id));
  await recordAudit({
    workspaceId: row.workspaceId,
    action: "shared_device.revoked",
    target: auditTarget(row),
  });
  return { id };
}
