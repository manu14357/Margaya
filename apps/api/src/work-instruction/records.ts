import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { workInstructionTable } from "../database/schema";
import { PRODUCTION_APP_KEY } from "../production/types";
import { escapeLikePattern } from "../search/like-pattern";
import { statusSql } from "./instructions";
import { stepFileInUse } from "./lifecycle";
import { buildInstructionPdf } from "./pdf";
import { runPhotoInUse, runSummaries } from "./runs";
import {
  INSTRUCTION_RUN_RECORD_TYPE,
  WORK_INSTRUCTION_RECORD_TYPE,
} from "./types";

// Work instructions for the shared services: history, files, task links,
// search, the scan lookup and PDFs. Files and fields change only while the
// instruction isn't archived; a file a step shows can't be deleted.

const columns = {
  id: workInstructionTable.id,
  number: workInstructionTable.number,
  name: workInstructionTable.name,
  status: statusSql,
  createdAt: workInstructionTable.createdAt,
};

const select = (workspaceId: string, where: SQL | undefined) =>
  db
    .select(columns)
    .from(workInstructionTable)
    .where(and(eq(workInstructionTable.workspaceId, workspaceId), where));

const summary = (
  row: Awaited<ReturnType<typeof select>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title: row.name,
  status: row.status,
  path: `production/instructions/${row.id}`,
  archived: row.status === "archived",
  createdAt: row.createdAt,
});

registerAppRecordType({
  type: WORK_INSTRUCTION_RECORD_TYPE,
  appKey: PRODUCTION_APP_KEY,
  icon: "book-open-check",
  permissions: {
    read: { work_instruction: ["read"] },
    update: { work_instruction: ["manage"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await select(
      workspaceId,
      inArray(workInstructionTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await select(
      workspaceId,
      sql`lower(${workInstructionTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await select(
      workspaceId,
      or(
        ilike(workInstructionTable.number, pattern),
        ilike(workInstructionTable.name, pattern),
      ),
    )
      .orderBy(
        desc(sql`lower(${workInstructionTable.number}) = lower(${text})`),
        desc(workInstructionTable.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summary);
  },
  canEdit: async (viewer, recordId) => {
    const [row] = await select(
      viewer.workspaceId,
      eq(workInstructionTable.id, recordId),
    );
    return Boolean(row) && row?.status !== "archived";
  },
  fileInUse: stepFileInUse,
  pdfDocuments: [
    { key: "instruction", build: buildInstructionPdf("published") },
    {
      key: "draft",
      permission: { work_instruction: ["manage"] },
      build: buildInstructionPdf("draft"),
    },
  ],
});

// A run is a record only for its photos. It follows the project of its task,
// takes photos while it is open, and is found through its instruction, task
// or operation, not by search.
registerAppRecordType({
  type: INSTRUCTION_RUN_RECORD_TYPE,
  appKey: PRODUCTION_APP_KEY,
  icon: "book-open-check",
  permissions: {
    read: { work_instruction: ["read"] },
    update: { work_instruction: ["run"] },
  },
  load: async (workspaceId, ids) => {
    const runs = await runSummaries(workspaceId, ids);
    return new Map(
      runs.map((run) => [
        run.id,
        {
          id: run.id,
          number: run.instructionNumber,
          title: run.instructionName,
          status: run.finishedAt ? "finished" : "open",
          path: `production/floor/runs/${run.id}`,
          archived: run.finishedAt !== null,
          createdAt: run.startedAt,
          projectId: run.projectId,
        },
      ]),
    );
  },
  canEdit: async (viewer, recordId) => {
    const [run] = await runSummaries(viewer.workspaceId, [recordId]);
    return run?.finishedAt === null;
  },
  fileInUse: runPhotoInUse,
});
