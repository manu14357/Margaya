import { addDecimal } from "@margaya/apps";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  recordAttachmentTable,
  userTable,
  type WorkInstructionMedia,
  type WorkInstructionStepModel,
  workInstructionStepTable,
  workInstructionTable,
  workInstructionVersionTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import {
  canReadFile,
  type RecordFileRow,
  selectRecordFiles,
  toRecordFile,
} from "../record-file/service";
import type { Transaction } from "../utils/posting";
import {
  INSTRUCTION_NOT_FOUND,
  MAX_STEPS,
  VERSION_NOT_FOUND,
  WORK_INSTRUCTION_RECORD_TYPE,
} from "./types";

// Reading versions and their steps. A published or archived version never
// changes, so every write goes through `lockDraft`.

export type InstructionRow = typeof workInstructionTable.$inferSelect;
export type VersionRow = typeof workInstructionVersionTable.$inferSelect;
export type StepRow = typeof workInstructionStepTable.$inferSelect;

/** Who looks at a file: files can be limited to some roles. */
export type FileReader = { role: string | null; apiBaseUrl: string };

export async function loadInstruction(
  executor: Executor,
  workspaceId: string,
  instructionId: string,
  options: { lock?: boolean } = {},
): Promise<InstructionRow> {
  const query = executor
    .select()
    .from(workInstructionTable)
    .where(
      and(
        eq(workInstructionTable.id, instructionId),
        eq(workInstructionTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  const [row] = await (options.lock ? query.for("update") : query);
  if (!row) throw new HTTPException(404, { message: INSTRUCTION_NOT_FOUND });
  return row;
}

export async function loadVersion(
  executor: Executor,
  instruction: Pick<InstructionRow, "id">,
  versionId: string,
): Promise<VersionRow> {
  const [row] = await executor
    .select()
    .from(workInstructionVersionTable)
    .where(
      and(
        eq(workInstructionVersionTable.id, versionId),
        eq(workInstructionVersionTable.instructionId, instruction.id),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: VERSION_NOT_FOUND });
  return row;
}

export const NOT_A_DRAFT =
  "This version is published and can't change. Make a new version to edit it.";
export const ARCHIVED = "This work instruction is archived. Restore it first.";

/**
 * The instruction, locked, and its draft version. Every change to a draft
 * starts here, so an edit and a publish never cross.
 */
export async function lockDraft(
  tx: Transaction,
  workspaceId: string,
  instructionId: string,
  versionId: string,
) {
  const instruction = await loadInstruction(tx, workspaceId, instructionId, {
    lock: true,
  });
  if (instruction.archivedAt) {
    throw new HTTPException(409, { message: ARCHIVED });
  }
  const version = await loadVersion(tx, instruction, versionId);
  if (version.status !== "draft") {
    throw new HTTPException(409, { message: NOT_A_DRAFT });
  }
  return { instruction, version };
}

/**
 * How many steps a version has. Nested on purpose: at the top level of a
 * selection from one table, Drizzle leaves the table off a column's name,
 * and the count would compare a step with itself.
 */
export const stepCount = sql<number>`${sql`(select count(*)::int from ${workInstructionStepTable} where ${workInstructionStepTable.versionId} = ${workInstructionVersionTable.id})`}`;

export async function listVersions(executor: Executor, instructionId: string) {
  return executor
    .select({
      id: workInstructionVersionTable.id,
      version: workInstructionVersionTable.version,
      status: workInstructionVersionTable.status,
      note: workInstructionVersionTable.note,
      stepCount,
      publishedAt: workInstructionVersionTable.publishedAt,
      publishedBy: userTable.name,
      createdAt: workInstructionVersionTable.createdAt,
      updatedAt: workInstructionVersionTable.updatedAt,
    })
    .from(workInstructionVersionTable)
    .leftJoin(
      userTable,
      eq(userTable.id, workInstructionVersionTable.publishedBy),
    )
    .where(eq(workInstructionVersionTable.instructionId, instructionId))
    .orderBy(desc(workInstructionVersionTable.version));
}

export function loadSteps(
  executor: Executor,
  versionId: string,
): Promise<StepRow[]> {
  return executor
    .select()
    .from(workInstructionStepTable)
    .where(eq(workInstructionStepTable.versionId, versionId))
    .orderBy(
      asc(workInstructionStepTable.position),
      asc(workInstructionStepTable.id),
    )
    .limit(MAX_STEPS);
}

/** "2.500000" reads as "2.5". */
export const plainDecimal = (value: string | null) =>
  value === null ? null : addDecimal(value, "0");

export function stepCheckOf(step: StepRow) {
  return {
    checkKind: step.checkKind,
    checkLabel: step.checkLabel,
    min: plainDecimal(step.min),
    max: plainDecimal(step.max),
    unit: step.unit,
    options: step.options,
  };
}

async function fileRows(
  executor: Executor,
  ref: { workspaceId: string; recordType: string; recordId: string },
  fileIds: readonly string[],
) {
  if (fileIds.length === 0) return new Map<string, RecordFileRow>();
  const rows = (await selectRecordFiles(executor).where(
    and(
      inArray(recordAttachmentTable.id, [...new Set(fileIds)]),
      eq(recordAttachmentTable.workspaceId, ref.workspaceId),
      eq(recordAttachmentTable.recordType, ref.recordType),
      eq(recordAttachmentTable.recordId, ref.recordId),
    ),
  )) as RecordFileRow[];
  return new Map(rows.map((row) => [row.id, row]));
}

/** The files of a record as the reader may open them, by id. */
export async function readableFiles(
  executor: Executor,
  ref: { workspaceId: string; recordType: string; recordId: string },
  fileIds: readonly string[],
  reader: FileReader,
) {
  const rows = await fileRows(executor, ref, fileIds);
  return new Map(
    [...rows].flatMap(([id, row]) =>
      canReadFile(row, reader.role)
        ? [[id, toRecordFile(row, reader.apiBaseUrl, false)] as const]
        : [],
    ),
  );
}

/** Steps with their files. A file the reader may not open is left out. */
export async function stepViews(
  executor: Executor,
  instruction: Pick<InstructionRow, "id" | "workspaceId">,
  steps: readonly StepRow[],
  reader: FileReader,
) {
  const files = await readableFiles(
    executor,
    {
      workspaceId: instruction.workspaceId,
      recordType: WORK_INSTRUCTION_RECORD_TYPE,
      recordId: instruction.id,
    },
    steps.flatMap(stepFileIds),
    reader,
  );
  const modelOf = ({ model }: StepRow) => {
    const file = model && files.get(model.fileId);
    if (!model || !file) return null;
    const { fileId: _file, stillFileId, ...view } = model;
    return {
      file,
      still: (stillFileId && files.get(stillFileId)) || null,
      ...view,
    };
  };
  return steps.map((step) => ({
    id: step.id,
    position: step.position,
    title: step.title,
    content: step.content,
    videoUrl: step.videoUrl,
    media: step.media.flatMap((media) => {
      const file = files.get(media.fileId);
      return file
        ? [{ kind: media.kind, caption: media.caption ?? null, file }]
        : [];
    }),
    ...stepCheckOf(step),
    required: step.required,
    model: modelOf(step),
  }));
}

/** The files steps name, locked so that none is deleted under them. */
export async function lockStepFiles(
  tx: Transaction,
  instruction: Pick<InstructionRow, "id" | "workspaceId">,
  fileIds: readonly string[],
): Promise<Map<string, { mimeType: string }>> {
  if (fileIds.length === 0) return new Map();
  const rows = await tx
    .select({
      id: recordAttachmentTable.id,
      mimeType: recordAttachmentTable.mimeType,
    })
    .from(recordAttachmentTable)
    .where(
      and(
        inArray(recordAttachmentTable.id, [...new Set(fileIds)]),
        eq(recordAttachmentTable.workspaceId, instruction.workspaceId),
        eq(recordAttachmentTable.recordType, WORK_INSTRUCTION_RECORD_TYPE),
        eq(recordAttachmentTable.recordId, instruction.id),
      ),
    )
    .orderBy(asc(recordAttachmentTable.id))
    .for("share");
  return new Map(rows.map(({ id, mimeType }) => [id, { mimeType }]));
}

/** Every file a step shows: its media, its model and the model's picture. */
export const stepFileIds = (step: Pick<StepRow, "media" | "model">) => [
  ...step.media.map((media) => media.fileId),
  ...(step.model
    ? [step.model.fileId, step.model.stillFileId ?? ""].filter(Boolean)
    : []),
];

/** Copies steps onto another version, giving its files new ids if asked. */
export async function copySteps(
  tx: Transaction,
  from: readonly StepRow[],
  toVersionId: string,
  fileIds?: ReadonlyMap<string, string>,
) {
  if (from.length === 0) return;
  const media = (list: readonly WorkInstructionMedia[]) =>
    fileIds
      ? list.flatMap((entry) => {
          const fileId = fileIds.get(entry.fileId);
          return fileId ? [{ ...entry, fileId }] : [];
        })
      : [...list];
  // A view whose model didn't come along goes; a lost picture only.
  const modelCopy = (model: WorkInstructionStepModel | null) => {
    if (!model || !fileIds) return model;
    const fileId = fileIds.get(model.fileId);
    if (!fileId) return null;
    const still = model.stillFileId && fileIds.get(model.stillFileId);
    return { ...model, fileId, stillFileId: still || null };
  };
  await tx.insert(workInstructionStepTable).values(
    from.map(
      (
        { id: _id, createdAt: _created, updatedAt: _updated, ...step },
        index,
      ) => ({
        ...step,
        versionId: toVersionId,
        position: index,
        media: media(step.media),
        model: modelCopy(step.model),
      }),
    ),
  );
}
