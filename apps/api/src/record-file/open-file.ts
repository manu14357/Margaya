import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import { fileInForce } from "../controlled-document/body";
import { CONTROLLED_DOCUMENT_RECORD_TYPE } from "../controlled-document/types";
import { floorItemModel } from "../production-floor/models";
import { deviceOpensFilesOf } from "../shared-device/scope";
import { stepFileInWork } from "../work-instruction/lifecycle";
import { WORK_INSTRUCTION_RECORD_TYPE } from "../work-instruction/types";
import { storedFileFilter } from "./access";
import {
  canReadFile,
  loadRecordFile,
  memberRole,
  modelKeysOf,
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

/**
 * Who may open a floor model on a device, and how: only to look at it. The
 * file's own bytes are offered for the formats a browser draws itself.
 */
export type FloorModelUse = "view" | "bytes";

const BROWSER_MODELS = new Set(["stl", "obj", "ply", "3mf", "glb", "gltf"]);

function floorUseAllows(use: FloorModelUse | undefined, row: RecordFileRow) {
  if (use === "view") return true;
  if (use !== "bytes") return false;
  const extension = row.fileName.split(".").pop()?.toLowerCase() ?? "";
  // With a web model the viewer needs no source; CAD formats stay on the desk.
  return BROWSER_MODELS.has(extension) && !modelKeysOf(row).webKey;
}

/**
 * One file by its id alone, for a caller who may open it, else 404.
 * `floorModel` lets a shared device look at the model of a part on the floor
 * (see floorItemModel); callers that copy, read or download a file leave it
 * out.
 */
export async function openableFile(
  c: Context,
  workspaceId: string,
  fileId: string,
  options: { floorModel?: FloorModelUse } = {},
) {
  const row = await loadRecordFile(workspaceId, fileId);
  // A device holds no item:read; it sees the model of the part an order on
  // the floor makes, and nothing else of the item.
  const floorModel =
    row && floorUseAllows(options.floorModel, row)
      ? await floorItemModel(c, row)
      : false;
  if (!row || !(floorModel || (await openOnDevice(c, row)))) {
    throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
  }
  try {
    if (!floorModel) {
      await assertRecordAccess(c, {
        workspaceId,
        recordType: row.recordType,
        recordId: row.recordId,
        need: "read",
      });
    }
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
