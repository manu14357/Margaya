import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess, type RecordAccess } from "../app-record/access";
import { recordPdfDocuments } from "../app-record/registry";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { memberRole } from "./service";

/**
 * Stored PDFs (kind "pdf", rendered by the server, such as a change
 * request's summary kept at release) print what their documents print, which
 * can need more than the record's read permission (the change request
 * summary prints bills of materials: item_method:read). Only callers holding
 * every extra permission of the record type's PDF documents may list, open
 * or change one; everyone else never sees it. Other files pass.
 */
export async function storedFileFilter(
  c: Context,
  recordTypes: Iterable<string>,
): Promise<(file: { kind: string; recordType: string }) => boolean> {
  const allowed = new Map<string, boolean>();
  for (const type of new Set(recordTypes)) {
    let ok = true;
    for (const document of recordPdfDocuments(type)) {
      if (
        document.permission &&
        !(await hasWorkspacePermission(c, document.permission))
      ) {
        ok = false;
        break;
      }
    }
    allowed.set(type, ok);
  }
  return (file) => file.kind !== "pdf" || allowed.get(file.recordType) === true;
}

export const RECORD_LOCKED =
  "The record can't be changed in its current state (for example, it is released)";

export type RecordWriteAccess = RecordAccess & {
  /** The caller may change the record's files and fields. */
  editable: boolean;
  /** The caller's workspace role name, for file restriction groups. */
  role: string | null;
};

/**
 * The record gate for files and fields: `assertRecordAccess` (type,
 * permission, app switch, visibility; 403/404), then the record type's own
 * `canEdit`. With need "update" a record that refuses edits answers 409;
 * with need "read" the answer says whether the caller could edit.
 */
export async function assertRecordWriteAccess(
  c: Context,
  input: {
    workspaceId: string;
    recordType: string;
    recordId: string;
    need: "read" | "update";
  },
): Promise<RecordWriteAccess> {
  const access = await assertRecordAccess(c, input);
  const mayUpdate =
    input.need === "update" ||
    (await hasWorkspacePermission(c, access.definition.permissions.update));
  const editable =
    mayUpdate &&
    (access.definition.canEdit
      ? await access.definition.canEdit(access.viewer, input.recordId)
      : true);
  if (input.need === "update" && !editable) {
    throw new HTTPException(409, { message: RECORD_LOCKED });
  }
  return {
    ...access,
    editable,
    role: await memberRole(c.get("userId"), input.workspaceId),
  };
}
