import { eq } from "drizzle-orm";
import { recordAudit } from "../audit-log/record";
import db from "../database";
import { workspaceSecuritySettingTable } from "../database/schema";
import { announceSecurityChanged } from "./events";

// The idle lock: after this many minutes without a key press, click, touch or
// scroll, every tab of the workspace covers itself and asks for the person's
// password or a passkey (apps/web/src/components/workspace-security/idle-lock.tsx).
// It is a screen lock for shared desks, not a sign-out: the session stays.

export const IDLE_LOCK_CHOICES = [5, 10, 15, 30, 60, 120, 240, 480] as const;

export type WorkspaceSecurity = {
  idleLockMinutes: number | null;
  updatedAt: string | null;
};

export async function loadWorkspaceSecurity(
  workspaceId: string,
): Promise<WorkspaceSecurity> {
  const [row] = await db
    .select({
      idleLockMinutes: workspaceSecuritySettingTable.idleLockMinutes,
      updatedAt: workspaceSecuritySettingTable.updatedAt,
    })
    .from(workspaceSecuritySettingTable)
    .where(eq(workspaceSecuritySettingTable.workspaceId, workspaceId))
    .limit(1);
  return {
    idleLockMinutes: row?.idleLockMinutes ?? null,
    updatedAt: row?.updatedAt?.toISOString() ?? null,
  };
}

export async function saveWorkspaceSecurity(input: {
  workspaceId: string;
  userId: string;
  idleLockMinutes: number | null;
}): Promise<WorkspaceSecurity> {
  const before = await loadWorkspaceSecurity(input.workspaceId);
  await db
    .insert(workspaceSecuritySettingTable)
    .values({
      workspaceId: input.workspaceId,
      idleLockMinutes: input.idleLockMinutes,
      updatedBy: input.userId,
    })
    .onConflictDoUpdate({
      target: workspaceSecuritySettingTable.workspaceId,
      set: {
        idleLockMinutes: input.idleLockMinutes,
        updatedBy: input.userId,
        updatedAt: new Date(),
      },
    });
  if (before.idleLockMinutes !== input.idleLockMinutes) {
    await recordAudit({
      workspaceId: input.workspaceId,
      action: "workspace.idle_lock_changed",
      target: { type: "workspace", id: input.workspaceId },
      metadata: {
        from: before.idleLockMinutes,
        to: input.idleLockMinutes,
      },
    });
    await announceSecurityChanged(input.workspaceId);
  }
  return loadWorkspaceSecurity(input.workspaceId);
}
