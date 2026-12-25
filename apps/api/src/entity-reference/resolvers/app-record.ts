import { APP_DEFINITIONS } from "@margaya/apps";
import { getAppRecordType, isTypeInApps } from "../../app-record/registry";
import { isWorkspaceGuest } from "../../project/visibility";
import { memberPermissionCheck } from "../../search/search-workspace";
import { enabledWorkspaceApps } from "../../workspace-app/gate";
import type { EntityResolver, EntitySummary } from "../types";

// Favourites and recent visits of app records. The entity id is
// "<record type>:<record id>". While the app is off, or the caller lacks the
// record's read permission, the record reads as hidden (flagged like a
// trashed entity), so the stored reference stays and comes back once the
// app or the permission does. A record that no longer exists is left out,
// which removes its references.

export function parseAppRecordEntityId(
  entityId: string,
): { recordType: string; recordId: string } | null {
  const colon = entityId.indexOf(":");
  if (colon <= 0 || colon === entityId.length - 1) return null;
  return {
    recordType: entityId.slice(0, colon),
    recordId: entityId.slice(colon + 1),
  };
}

export const resolveAppRecords: EntityResolver = async (
  { workspaceId, userId },
  ids,
) => {
  const byType = new Map<string, string[]>();
  for (const id of ids) {
    const parsed = parseAppRecordEntityId(id);
    if (!parsed || !getAppRecordType(parsed.recordType)) continue;
    const list = byType.get(parsed.recordType) ?? [];
    list.push(parsed.recordId);
    byType.set(parsed.recordType, list);
  }
  const result = new Map<string, EntitySummary>();
  if (byType.size === 0) return result;

  const [enabled, can, guest] = await Promise.all([
    enabledWorkspaceApps(workspaceId),
    memberPermissionCheck(userId, workspaceId),
    // App records are workspace-level: never for guests, project or not.
    isWorkspaceGuest(userId, workspaceId),
  ]);
  for (const [recordType, recordIds] of byType) {
    const definition = getAppRecordType(recordType);
    if (!definition) continue;
    const hidden =
      guest ||
      !isTypeInApps(definition, enabled) ||
      !can?.(definition.permissions.read);
    const loaded = [
      ...(await definition.load(workspaceId, recordIds)).values(),
    ];
    // The project check runs in the reference system (`projectId` below,
    // which hides restricted projects); `canView` adds the type's own rules.
    const allowed = definition.canView
      ? await definition.canView(
          {
            userId,
            workspaceId,
            hiddenProjectIds: new Set(),
          },
          loaded.map((summary) => summary.id),
        )
      : null;
    for (const summary of loaded) {
      const cannotView = allowed !== null && !allowed.has(summary.id);
      const entityId = `${recordType}:${summary.id}`;
      result.set(entityId, {
        type: "app_record",
        id: entityId,
        // Some records are called by their number alone (a handling unit).
        name:
          summary.number && summary.number !== summary.title
            ? `${summary.number} ${summary.title}`
            : summary.title,
        key: summary.number,
        icon: definition.icon ?? APP_DEFINITIONS[definition.appKey].icon,
        projectId: summary.projectId ?? null,
        projectName: null,
        isArchived: Boolean(summary.archived),
        feature: null,
        details: {
          recordType,
          recordId: summary.id,
          appKey: definition.appKey,
          path: summary.path,
          status: summary.status,
        },
        ...(hidden || cannotView ? { trashed: true as const } : {}),
      });
    }
  }
  return result;
};
