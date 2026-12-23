import type { Context } from "hono";
import { recordViewer } from "../app-record/access";
import { getAppRecordType, visibleSummaries } from "../app-record/registry";
import type { LabelKind } from "../database/schema";
import { workspacePermissionChecker } from "../utils/require-workspace-permission";
import { labelSource } from "./label-data";
import type { PrintJobRow } from "./service";

/**
 * Keeps the print jobs whose record the caller may know of. A job names its
 * record (an order's number, an operation's name), so one of a type they may
 * not read, or from a project they can't see, is left out, as the record
 * itself would be. A record that
 * is gone no longer says which project it was in: its job stays for whoever
 * printed it and for people no project is closed to.
 */
export function printJobFilter(c: Context, workspaceId: string) {
  const userId = c.get("userId") as string;
  const checker = workspacePermissionChecker(c);
  const viewer = recordViewer(userId, workspaceId);
  return async (jobs: readonly PrintJobRow[]): Promise<PrintJobRow[]> => {
    const idsByKind = new Map<LabelKind, Set<string>>();
    for (const job of jobs) {
      const ids = idsByKind.get(job.labelKind) ?? new Set<string>();
      idsByKind.set(job.labelKind, ids.add(job.recordId));
    }
    const can = await checker;
    const hidden = new Set<string>();
    const gone = new Set<string>();
    for (const [kind, ids] of idsByKind) {
      const source = labelSource(kind);
      const type = source?.recordType;
      const definition = type ? getAppRecordType(type) : undefined;
      const read = definition?.permissions.read ?? source?.permission;
      if (read && !can(read)) {
        for (const id of ids) hidden.add(`${kind}:${id}`);
        continue;
      }
      // Assets are in no app and no project.
      if (!definition) continue;
      const reader = await viewer;
      const found = await definition.load(workspaceId, [...ids]);
      const shown = new Set(
        (await visibleSummaries(definition, reader, found.values())).map(
          (summary) => summary.id,
        ),
      );
      const capped = await reader.cappedProjectIds?.(
        definition.permissions.read,
      );
      const seesAll = reader.hiddenProjectIds.size === 0 && !capped?.size;
      for (const id of ids) {
        if (shown.has(id)) continue;
        if (found.has(id)) hidden.add(`${kind}:${id}`);
        else if (!seesAll) gone.add(`${kind}:${id}`);
      }
    }
    return jobs.filter((job) => {
      const key = `${job.labelKind}:${job.recordId}`;
      return !hidden.has(key) && (!gone.has(key) || job.createdBy === userId);
    });
  };
}
