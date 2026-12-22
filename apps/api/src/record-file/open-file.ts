import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import { fileInForce } from "../controlled-document/body";
import { CONTROLLED_DOCUMENT_RECORD_TYPE } from "../controlled-document/types";
import { deviceOpensFilesOf } from "../shared-device/scope";
import { stepFileInWork } from "../work-instruction/lifecycle";
import { WORK_INSTRUCTION_RECORD_TYPE } from "../work-instruction/types";
import { storedFileFilter } from "./access";
import {
  canReadFile,
  loadRecordFile,
  memberRole,
  RECORD_FILE_NOT_FOUND,
  type RecordFileRow,
} from "./service";

// Opening one file by its id alone: its bytes, its web model and what the
// geometry service made of it all ask here.

/**
 * The path names no record, so a shared device's path check can't tell the
 * floor's files from a stock document's: that is decided here.
 */
async function openOnDevice(c: Context, row: RecordFileRow) {
  if (!c.get("apiKey")?.sharedDevice) return true;
  if (row.recordType === WORK_INSTRUCTION_RECORD_TYPE) {
    return stepFileInWork(row.recordId, row.id);
  }
  // The floor's documents: the text in force, no draft and no other file.
  if (row.recordType === CONTROLLED_DOCUMENT_RECORD_TYPE) {
    return fileInForce(row.recordId, row.id);
  }
  return deviceOpensFilesOf(row.recordType);
}

/** One file by its id alone, for a caller who may open it, else 404. */
export async function openableFile(
  c: Context,
  workspaceId: string,
  fileId: string,
) {
  const row = await loadRecordFile(workspaceId, fileId);
  if (!row || !(await openOnDevice(c, row))) {
    throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
  }
  try {
    await assertRecordAccess(c, {
      workspaceId,
      recordType: row.recordType,
      recordId: row.recordId,
      need: "read",
    });
  } catch (error) {
    // A caller without access learns nothing about the file.
    // A switched-off app still answers APP_DISABLED (its own response).
    if (error instanceof HTTPException && error.status === 403 && !error.res) {
      throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
    }
    throw error;
  }
  if (
    !canReadFile(row, await memberRole(c.get("userId"), workspaceId)) ||
    !(await storedFileFilter(c, [row.recordType]))(row)
  ) {
    throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
  }
  return row;
}
