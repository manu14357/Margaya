import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  createServiceJob,
  newJobProject,
  prepareJobTask,
} from "../service-job/service";
import type { PostingContext } from "../utils/posting";
import type { ReturnLineRow, ReturnRow } from "./core";

// The repair job of a return line.

export type RepairProject = {
  projectId: string;
  prepared: Awaited<ReturnType<typeof prepareJobTask>>;
};

/**
 * Where repair jobs go: the project named, else the Service settings'. 404
 * for one the caller can't see. Runs before the posting, which then never
 * waits for a second connection.
 */
export async function loadRepairProject(input: {
  workspaceId: string;
  userId: string;
  projectId: string | undefined;
  hiddenProjectIds: readonly string[];
}): Promise<RepairProject> {
  const projectId = await newJobProject(db, input.workspaceId, input.projectId);
  if (input.hiddenProjectIds.includes(projectId)) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  return {
    projectId,
    prepared: await prepareJobTask(db, { projectId, userId: input.userId }),
  };
}

export function makeRepairJob(
  context: PostingContext,
  input: {
    row: ReturnRow;
    line: ReturnLineRow;
    userId: string;
    repair: RepairProject | null;
    acknowledgedWarnings?: string[];
  },
) {
  const { row, line, repair } = input;
  if (!repair) throw new Error("A repair job needs its project");
  return createServiceJob(context, {
    workspaceId: row.workspaceId,
    userId: input.userId,
    title: [line.description, line.serialNumber].filter(Boolean).join(" · "),
    description: line.reason,
    customerId: row.customerId,
    contactId: row.contactId,
    unitId: line.unitId,
    returnId: row.id,
    projectId: repair.projectId,
    prepared: repair.prepared,
    customerReference: row.reference,
    acknowledgedWarnings: input.acknowledgedWarnings,
  });
}
