import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { projectTable } from "../database/schema";
import { hiddenFromUserAndKey, isWorkspaceGuest } from "../project/visibility";
import {
  hasWorkspacePermission,
  projectsCappedForUser,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { appDisabledError, isWorkspaceAppEnabled } from "../workspace-app/gate";
import {
  type AppRecordSummary,
  type AppRecordType,
  getAppRecordType,
  isTypeInApps,
  type RecordViewer,
  visibleSummaries,
} from "./registry";

export const RECORD_NOT_FOUND =
  "Record not found, or not in a workspace you can reach";
const UNKNOWN_TYPE = "Unknown record type";

/** 403 APP_DISABLED while every app the type belongs to is off. */
export async function assertRecordTypeOn(
  workspaceId: string,
  definition: Pick<AppRecordType, "appKey" | "otherAppKeys">,
): Promise<void> {
  for (const key of [definition.appKey, ...(definition.otherAppKeys ?? [])]) {
    if (await isWorkspaceAppEnabled(workspaceId, key)) return;
  }
  throw appDisabledError(definition.appKey);
}

export type RecordAccess = {
  definition: AppRecordType;
  summary: AppRecordSummary;
  viewer: RecordViewer;
};

/** `cappedProjectIds` for a person, one lookup per permission set. */
export function cappedProjectsOf(
  userId: string,
  workspaceId: string,
): NonNullable<RecordViewer["cappedProjectIds"]> {
  const known = new Map<string, Promise<ReadonlySet<string>>>();
  return (permissions) => {
    const key = JSON.stringify(permissions);
    let capped = known.get(key);
    if (!capped) {
      capped = projectsCappedForUser(userId, workspaceId, [permissions]).then(
        (ids) => new Set(ids),
      );
      known.set(key, capped);
    }
    return capped;
  };
}

/**
 * The viewer for record visibility: the caller plus every project hidden
 * from them or outside the request's project-limited API key.
 */
export async function recordViewer(
  userId: string,
  workspaceId: string,
): Promise<RecordViewer> {
  return {
    userId,
    workspaceId,
    hiddenProjectIds: new Set(await hiddenFromUserAndKey(userId, workspaceId)),
    cappedProjectIds: cappedProjectsOf(userId, workspaceId),
  };
}

/**
 * The viewer for a document kept with the record, which everyone who can open
 * the record can open: no role, so no role-restricted file, and no restricted
 * project but the record's own.
 */
export async function storedCopyViewer(
  workspaceId: string,
  ownProjectId: string | null,
): Promise<RecordViewer> {
  const restricted = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        eq(projectTable.visibility, "restricted"),
      ),
    );
  return {
    userId: "",
    workspaceId,
    hiddenProjectIds: new Set(
      restricted.map((row) => row.id).filter((id) => id !== ownProjectId),
    ),
  };
}

/**
 * The gate every cross-app record route runs after `workspaceAccess`: the
 * record type is known, the caller holds its read or update permission, the
 * app is on (403 APP_DISABLED), and the record exists in the workspace and
 * is visible to the caller (404 otherwise, the same answer as missing, so a
 * hidden record's existence does not show). Guests never reach app records:
 * they are workspace-level, outside every project, and answer 404 too.
 */
export async function assertRecordAccess(
  c: Context,
  input: {
    workspaceId: string;
    recordType: string;
    recordId: string;
    need: "read" | "update";
  },
): Promise<RecordAccess> {
  const definition = getAppRecordType(input.recordType);
  if (!definition) throw new HTTPException(404, { message: UNKNOWN_TYPE });
  if (await isWorkspaceGuest(c.get("userId"), input.workspaceId)) {
    throw new HTTPException(404, { message: RECORD_NOT_FOUND });
  }
  if (!(await hasWorkspacePermission(c, definition.permissions[input.need]))) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
  await assertRecordTypeOn(input.workspaceId, definition);
  const loaded = (
    await definition.load(input.workspaceId, [input.recordId])
  ).get(input.recordId);
  if (!loaded) throw new HTTPException(404, { message: RECORD_NOT_FOUND });
  const viewer = await recordViewer(c.get("userId"), input.workspaceId);
  const [summary] = await visibleSummaries(definition, viewer, [loaded]);
  if (!summary) throw new HTTPException(404, { message: RECORD_NOT_FOUND });
  return { definition, summary, viewer };
}

/**
 * The record types the caller may read in the request's workspace with their
 * app on; empty for guests. For lists that cross apps (search, scan).
 */
export async function readableRecordTypes(
  c: Context,
  workspaceId: string,
  enabledApps: readonly string[],
  definitions: readonly AppRecordType[],
): Promise<AppRecordType[]> {
  if (definitions.length === 0) return [];
  if (await isWorkspaceGuest(c.get("userId"), workspaceId)) return [];
  const can = await workspacePermissionChecker(c);
  // A shared device holds stock rights for the floor Scan page alone, which
  // has its own routes; stock documents and counts stay out of its search.
  // It reads controlled documents for the floor's panel alone, likewise,
  // and inspection plans only to record the readings of an operation's lot.
  const onDevice = Boolean(c.get("apiKey")?.sharedDevice);
  return definitions.filter(
    (definition) =>
      !(
        onDevice &&
        (definition.appKey === "inventory" ||
          definition.appKey === "quality" ||
          definition.type === "controlled_document")
      ) &&
      isTypeInApps(definition, enabledApps) &&
      can(definition.permissions.read),
  );
}
